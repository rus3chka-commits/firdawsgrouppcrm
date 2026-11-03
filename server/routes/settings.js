// Настройки CRM, которые меняют РОП и админ (правила распределения, SLA)
const express = require('express');
const config = require('../config');
const { db } = require('../db');
const { getTelephony } = require('../providers/telephony');
const { requireRole } = require('../lib/auth');
const { getSetting, setSetting } = require('../lib/settings');
const { HttpError } = require('../lib/util');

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

// ---------- каналы (только просмотр: ключи лежат в .env) ----------
router.get('/channels', requireRole('admin'), async (req, res) => {
  const base = config.publicUrl + '/api';
  res.json({
    telephony: {
      provider: config.telephony.provider,
      configured: getTelephony().isConfigured(),
      company_phone: config.telephony.companyPhone,
      webhook: base + '/webhooks/telephony'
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
    site: { configured: !!config.siteLeadsSecret, endpoint: base + '/leads/incoming' }
  });
});

module.exports = router;
