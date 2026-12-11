// Заявки с сайта: POST /api/leads/incoming
// Секрет SITE_LEADS_SECRET передаётся в заголовке X-Api-Key (или ?key= для конструкторов сайтов,
// которые не умеют ставить заголовки). Отправлять лучше с сервера сайта, а не из браузера.
const crypto = require('crypto');
const express = require('express');
const config = require('../config');
const { db, insert } = require('../db');
const { publish } = require('../lib/bus');
const { normalizePhone } = require('../lib/phone');
const { HttpError, str, now } = require('../lib/util');
const leads = require('../services/leads');
const { cleanFields } = require('../services/crm');

const router = express.Router();
const UTM = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];

function checkSecret(req) {
  const given = String(req.get('X-Api-Key') || req.query.key || '');
  const expected = config.siteLeadsSecret;
  if (!expected) throw new HttpError(503, 'Приём заявок с сайта не настроен (SITE_LEADS_SECRET)');
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new HttpError(401, 'Неверный ключ');
}

router.post('/incoming', async (req, res) => {
  checkSecret(req);
  const b = req.body || {};
  const phone = normalizePhone(b.phone);
  if (!phone) throw new HttpError(400, 'Нужен корректный номер телефона');
  const utmSrc = b.utm && typeof b.utm === 'object' ? b.utm : b;
  const utm = {};
  for (const k of UTM) if (utmSrc[k]) utm[k] = str(utmSrc[k], 200);
  const sourceDetails = {
    ...(Object.keys(utm).length ? { utm } : {}),
    ...(b.page || b.url ? { page: str(b.page || b.url, 500) } : {}),
    ...(b.referrer ? { referrer: str(b.referrer, 500) } : {}),
    ...(b.form ? { form: str(b.form, 100) } : {}),
    ...(b.campaign ? { campaign: str(b.campaign, 200) } : {})
  };
  // Любое поле карточки сделки передаётся по своему ключу (см. «Настройки → Поля сделки»);
  // неизвестные ключи отбрасывает cleanFields. model — синоним brand («Модель кресла»).
  const fields = {};
  for (const [k, v] of Object.entries(b)) if (v !== '' && v != null && typeof v !== 'object') fields[k] = v;
  if (!fields.brand && b.model) fields.brand = b.model;
  if (b.budget || b.budget_usd) fields.budget_usd = b.budget_usd || b.budget;

  const lead = await leads.intake({ channel: 'site', phone, name: b.name, city: b.city, sourceDetails, fields: await safeFields(fields) });

  // Текст из формы — сообщение в общей ленте (канал «сайт»)
  const text = str(b.message || b.comment, 4000);
  if (text) {
    const conv = await db('conversations').where({ channel: 'site', external_id: phone }).first();
    const convId = conv ? conv.id : await insert('conversations', { client_id: lead.clientId, channel: 'site', external_id: phone, mode: 'human', unread: 0 });
    const t = now();
    const id = await insert('messages', { conversation_id: convId, client_id: lead.clientId, channel: 'site', direction: 'in', author_type: 'client', text, created_at: t });
    await db('conversations').where({ id: convId }).update({ last_inbound_at: t, last_message_at: t, unread: db.raw('unread + 1') });
    publish('message.received', { message_id: id, conversation_id: convId, client_id: lead.clientId, deal_id: lead.dealId, channel: 'site', text, attachments: [], mode: 'human', is_new_lead: lead.isNewDeal });
  }
  res.status(lead.isNewDeal ? 201 : 200).json({ ok: true, client_id: lead.clientId, deal_id: lead.dealId, duplicate: !lead.isNewClient });
});

// Неверные значения полей (например, неизвестный тип кузова) не должны терять заявку
async function safeFields(fields) {
  const out = {};
  for (const [k, v] of Object.entries(fields)) {
    try { Object.assign(out, await cleanFields({ [k]: v })); } catch (e) { /* пропускаем поле */ }
  }
  return out;
}

module.exports = router;
