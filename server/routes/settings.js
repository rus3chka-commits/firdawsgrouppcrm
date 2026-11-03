// Настройки CRM, которые меняют РОП и админ (правила распределения, SLA)
const express = require('express');
const { db } = require('../db');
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

module.exports = router;
