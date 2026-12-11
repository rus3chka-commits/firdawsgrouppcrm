// Входящие webhook от провайдеров. Каждый проверяет подпись или секрет провайдера.
const express = require('express');
const config = require('../config');
const { getTelephony } = require('../providers/telephony');
const meta = require('../providers/meta');
const whatsapp = require('../providers/whatsapp');
const instagram = require('../providers/instagram');
const calls = require('../services/calls');
const recordings = require('../services/recordings');
const { db } = require('../db');
const messaging = require('../services/messaging');
const crm = require('../services/crm');

const router = express.Router();

// Телефония (Zadarma присылает GET с zd_echo при подключении и POST с событиями АТС)
async function telephony(req, res) {
  const provider = getTelephony();
  const parsed = provider.parseWebhook(req);
  if (parsed.reply) return res.status(parsed.reply.status).type(parsed.reply.type).send(parsed.reply.body);
  if (parsed.invalid) return res.status(403).json({ error: 'Неверная подпись' });
  const routing = await calls.processEvents(parsed.events, { dedupPrefix: provider.name });
  provider.webhookResponse(res, routing);
}
// АТС загружает файл записи: POST /api/webhooks/telephony/recording?call_id=<id звонка в АТС>
// Тело — сам аудиофайл (Content-Type: audio/wav, audio/mpeg и т. п.), ключ — как у событий (X-Api-Key или ?key=)
router.post('/telephony/recording', express.raw({ type: () => true, limit: config.recordings.maxMb + 'mb' }), async (req, res) => {
  const provider = getTelephony();
  if (typeof provider.checkKey !== 'function' || !provider.checkKey(req)) return res.status(403).json({ error: 'Неверный ключ' });
  const callId = String(req.query.call_id || req.query.callid || req.query.uniqueid || req.get('X-Call-Id') || '').trim();
  if (!callId) return res.status(400).json({ error: 'Не указан call_id' });
  if (!Buffer.isBuffer(req.body) || !req.body.length) {
    return res.status(400).json({ error: 'Нет файла: отправьте аудио телом запроса с заголовком Content-Type: audio/…' });
  }
  const call = await db('calls').where({ provider_call_id: callId }).first();
  // Звонка ещё нет — АТС может повторить загрузку после события end
  if (!call) return res.status(404).json({ error: 'Звонок с таким call_id не найден. Сначала отправьте событие end.' });
  await recordings.saveBuffer(call.id, req.body, { contentType: req.get('Content-Type'), name: req.query.name || req.query.file });
  res.json({ ok: true, call_id: call.id });
});

router.get('/telephony', telephony);
router.post('/telephony', telephony);

// ---------- Meta: подтверждение адреса webhook ----------
function challenge(token) {
  return (req, res) => {
    const c = meta.verifyChallenge(req.query, token());
    if (c === null) return res.status(403).send('Неверный verify token');
    res.type('text/plain').send(c);
  };
}

// Подпись Meta обязательна: без неё запрос отклоняется
function requireMetaSignature(req, res, next) {
  if (!meta.verifySignature(req)) return res.status(403).json({ error: 'Неверная подпись X-Hub-Signature-256' });
  next();
}

// ---------- WhatsApp Cloud API ----------
router.get('/whatsapp', challenge(() => config.whatsapp.verifyToken));
router.post('/whatsapp', requireMetaSignature, async (req, res) => {
  const { messages, statuses } = whatsapp.parseWebhook(req.body);
  for (const m of messages) {
    await messaging.receive({
      channel: 'whatsapp', externalConvId: m.waId, externalMsgId: m.externalId, who: { phone: '+' + m.waId },
      name: m.name, text: m.text, attachments: m.attachments, sourceDetails: m.referral, at: m.at
    });
  }
  for (const s of statuses) await messaging.updateStatus(s.externalId, s.status);
  res.sendStatus(200);
});

// ---------- Instagram Messaging API ----------
router.get('/instagram', challenge(() => config.instagram.verifyToken));
router.post('/instagram', requireMetaSignature, async (req, res) => {
  const { messages } = instagram.parseWebhook(req.body);
  for (const m of messages) {
    if (m.echo) {
      await messaging.receiveEcho({ channel: 'instagram', externalConvId: m.igsid, externalMsgId: m.externalId, text: m.text, attachments: m.attachments });
      continue;
    }
    // Имя и username запрашиваем только для нового клиента
    const known = await crm.findClientByInstagram(m.igsid);
    const profile = known ? null : await instagram.getProfile(m.igsid);
    await messaging.receive({
      channel: 'instagram', externalConvId: m.igsid, externalMsgId: m.externalId,
      who: { instagramId: m.igsid, instagramUsername: profile && profile.username },
      name: profile && (profile.name || (profile.username && '@' + profile.username)), text: m.text, attachments: m.attachments,
      sourceDetails: m.referral, at: m.at
    });
  }
  res.sendStatus(200);
});

module.exports = router;
