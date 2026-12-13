// Настройки CRM, которые меняют РОП и админ (правила распределения, SLA)
const express = require('express');
const config = require('../config');
const { db } = require('../db');
const { getTelephony } = require('../providers/telephony');
const calls = require('../services/calls');
const { requireRole } = require('../lib/auth');
const { getSetting, setSetting } = require('../lib/settings');
const { HttpError } = require('../lib/util');
const out = require('../services/webhooks-out');
const channelKeys = require('../services/channel-keys');

const router = express.Router();
const MODES = ['round_robin', 'least_loaded', 'sticky'];

// Правила и текущая картина: кто на линии, сколько у кого заявок в работе и непринятых
router.get('/distribution', requireRole('rop', 'admin'), async (req, res) => {
  const [distribution, users, open, pending, pool] = await Promise.all([
    getSetting('distribution'),
    db('users').where({ role: 'manager', active: true }).orderBy('name'),
    db('deals').join('stages', 'stages.id', 'deals.stage_id').whereNull('deals.closed_at').where('stages.kind', 'open')
      .whereNotNull('deals.owner_id').groupBy('deals.owner_id').select('deals.owner_id').count({ n: '*' }),
    db('deals').whereNull('accepted_at').whereNotNull('owner_id').whereNull('closed_at').groupBy('owner_id').select('owner_id').count({ n: '*' }),
    db('deals').whereNull('owner_id').whereNull('closed_at').count({ n: '*' }).first()
  ]);
  const by = (rows) => Object.fromEntries(rows.map((r) => [r.owner_id, Number(r.n)]));
  const o = by(open), p = by(pending);
  res.json({
    distribution,
    pool: Number(pool.n),
    managers: users.map((u) => ({ id: u.id, name: u.name, online: !!u.online, online_at: u.online_at, open_deals: o[u.id] || 0, pending: p[u.id] || 0 }))
  });
});

router.put('/distribution', requireRole('rop', 'admin'), async (req, res) => {
  const cur = await getSetting('distribution');
  const b = req.body || {};
  if (b.mode !== undefined && !MODES.includes(b.mode)) throw new HttpError(400, 'Неизвестное правило распределения');
  const sla = b.sla_minutes === undefined ? cur.sla_minutes : Number(b.sla_minutes);
  if (!Number.isInteger(sla) || sla < 1 || sla > 240) throw new HttpError(400, 'SLA — целое число минут от 1 до 240');
  const value = { ...cur, mode: b.mode || cur.mode, sla_minutes: sla };
  await setSetting('distribution', value);
  res.json({ distribution: value });
});

// ---------- план продаж на месяц ----------
function monthOf(v) {
  const m = String(v || '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) throw new HttpError(400, 'Месяц в формате ГГГГ-ММ');
  return m;
}
const planNum = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0; };

router.get('/plan', requireRole('rop', 'admin'), async (req, res) => {
  const month = monthOf(req.query.month);
  res.json({ plan: (await getSetting('sales_plan_' + month)) || { month, team: { count: 0, amount: 0 }, managers: {} } });
});

router.put('/plan', requireRole('rop', 'admin'), async (req, res) => {
  const month = monthOf(req.body.month);
  const managers = {};
  for (const [id, p] of Object.entries(req.body.managers || {})) {
    if (/^\d+$/.test(id)) managers[id] = { count: planNum(p && p.count), amount: planNum(p && p.amount) };
  }
  const team = { count: planNum(req.body.team && req.body.team.count), amount: planNum(req.body.team && req.body.team.amount) };
  const plan = { month, team, managers };
  await setSetting('sales_plan_' + month, plan);
  res.json({ plan });
});

// Сотрудники облачной АТС (Билайн): логины, чтобы вписать их сотрудникам CRM
router.get('/pbx-accounts', requireRole('admin'), async (req, res) => {
  const provider = getTelephony();
  if (typeof provider.listAccounts !== 'function') throw new HttpError(400, 'Эта телефония не отдаёт список сотрудников');
  let accounts;
  try { accounts = await provider.listAccounts(); } catch (e) { throw new HttpError(502, e.message); }
  const users = await db('users').where({ active: true }).select('id', 'name', 'sip');
  res.json({ accounts: accounts.map((a) => ({ ...a, user: users.find((u) => u.sip && [a.login, a.ext, a.telnum].includes(u.sip)) || null })) });
});

// ---------- каналы: статус, адреса webhook и ключи (ключи — в .env или введены здесь, наружу не отдаются) ----------
router.get('/channels', requireRole('admin'), async (req, res) => {
  const base = config.publicUrl + '/api';
  res.json({
    telephony: {
      provider: config.telephony.provider,
      configured: getTelephony().isConfigured(),
      company_phone: config.telephony.companyPhone,
      lines: await calls.getPhoneLines(),
      webhook: base + '/webhooks/telephony',
      recording_upload: base + '/webhooks/telephony/recording',
      callback: !!config.telephony.pbx.callbackUrl,
      recordings_download: config.recordings.download
    },
    whatsapp: {
      configured: !!(config.whatsapp.phoneNumberId && config.whatsapp.accessToken),
      signature: !!config.meta.appSecret, verify_token: !!config.whatsapp.verifyToken,
      calling: config.whatsapp.callingEnabled, webhook: base + '/webhooks/whatsapp'
    },
    instagram: {
      configured: !!(config.instagram.pageId && config.instagram.pageAccessToken),
      signature: !!config.meta.appSecret, verify_token: !!config.instagram.verifyToken, webhook: base + '/webhooks/instagram'
    },
    site: { configured: !!config.siteLeadsSecret, endpoint: base + '/leads/incoming' },
    keys: channelKeys.status()
  });
});

// Ввести или сменить ключи каналов из CRM. { values: { WHATSAPP_ACCESS_TOKEN: '…', META_APP_SECRET: null } }
// null — убрать значение из CRM (вернётся значение из .env). Применяется сразу, без перезапуска.
router.put('/channel-keys', requireRole('admin'), async (req, res) => {
  const keys = await channelKeys.save((req.body || {}).values, req.user);
  if (!config.isTest) console.log(`Ключи каналов изменены: ${Object.keys(req.body.values || {}).join(', ')} — ${req.user.name}`);
  res.json({ keys });
});

// Номера компании (SIM-карты), с которых звонят менеджеры
router.put('/phone-lines', requireRole('admin'), async (req, res) => {
  res.json({ lines: await calls.savePhoneLines(req.body.lines) });
});

// ---------- чат-бот (задел: логика бота не реализована) ----------
router.get('/bot', requireRole('admin'), async (req, res) => {
  res.json({
    bot: await getSetting('bot'),
    api_key_configured: !!config.botApiKey,
    api_base: config.publicUrl + '/api/bot',
    events: out.PUBLIC_EVENTS,
    subscriptions: await out.listSubscriptions()
  });
});

router.put('/bot', requireRole('admin'), async (req, res) => {
  const cur = await getSetting('bot');
  // Включить можно будет, когда бот будет подключён: иначе диалоги уйдут «в никуда»
  if (req.body.enabled) throw new HttpError(400, 'Чат-бот ещё не подключён — включить его пока нельзя');
  const value = { ...cur, enabled: false, service_url: String(req.body.service_url || '').slice(0, 500), notes: String(req.body.notes || '').slice(0, 2000) };
  await setSetting('bot', value);
  res.json({ bot: value });
});

router.post('/webhooks', requireRole('admin'), async (req, res) => res.status(201).json(await out.createSubscription(req.body || {})));
router.delete('/webhooks/:id', requireRole('admin'), async (req, res) => { await out.deleteSubscription(req.params.id); res.json({ ok: true }); });

module.exports = router;
