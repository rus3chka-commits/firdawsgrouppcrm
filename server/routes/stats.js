// Отчёты: новые заявки, необработанные, просроченные задачи, конверсия, скорость ответа,
// звонки и продажи — по менеджерам и по источникам. Менеджер видит только свои цифры.
const express = require('express');
const { db } = require('../db');
const { requireAuth, seesAll } = require('../lib/auth');
const { getSetting } = require('../lib/settings');
const { now } = require('../lib/util');

const router = express.Router();
router.use(requireAuth);

function period(q) {
  const to = q.to ? new Date(q.to) : new Date();
  const from = q.from ? new Date(q.from) : new Date(to.getFullYear(), to.getMonth(), 1);
  return { from: from.toISOString(), to: to.toISOString() };
}

const median = (arr) => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};

router.get('/overview', async (req, res) => {
  const { from, to } = period(req.query);
  const mine = !seesAll(req.user);
  const scope = (q, col = 'owner_id') => (mine ? q.where(col, req.user.id) : q);
  const t = now();

  const [created, sold, open, tasks, calls, users, stages] = await Promise.all([
    scope(db('deals').whereBetween('created_at', [from, to])).select('id', 'owner_id', 'source', 'sold_at', 'first_response_at', 'created_at', 'budget_usd'),
    scope(db('deals').whereBetween('sold_at', [from, to])).select('id', 'owner_id', 'source', 'budget_usd'),
    scope(db('deals').join('stages', 'stages.id', 'deals.stage_id').whereNull('deals.closed_at'), 'deals.owner_id')
      .select('deals.id', 'deals.owner_id', 'deals.stage_id', 'deals.first_response_at', 'deals.accepted_at', 'stages.kind'),
    scope(db('tasks').whereNull('done_at').where('due_at', '<', t), 'user_id').select('id', 'user_id'),
    scope(db('calls').whereBetween('created_at', [from, to]), 'user_id').select('user_id', 'direction', 'status', 'duration'),
    db('users').where({ role: 'manager' }).orderBy('name'),
    db('stages').where({ active: true }).orderBy('position')
  ]);

  // Скорость первого ответа: от создания заявки до первого ответа клиенту
  const responseSec = (list) => median(list.filter((d) => d.first_response_at).map((d) => (new Date(d.first_response_at) - new Date(d.created_at)) / 1000));
  const unprocessed = open.filter((d) => d.kind === 'open' && (!d.first_response_at || !d.owner_id || !d.accepted_at));

  const managerRows = (mine ? users.filter((u) => u.id === req.user.id) : users).map((u) => {
    const c = created.filter((d) => d.owner_id === u.id);
    const s = sold.filter((d) => d.owner_id === u.id);
    const cl = calls.filter((x) => x.user_id === u.id);
    return {
      user_id: u.id, name: u.name, active: !!u.active, online: !!u.online,
      leads: c.length,
      sold: s.length,
      sales_amount: s.reduce((a, d) => a + (d.budget_usd || 0), 0),
      conversion: c.length ? c.filter((d) => d.sold_at).length / c.length : null,
      response_median_sec: responseSec(c),
      calls_total: cl.length,
      calls_out: cl.filter((x) => x.direction === 'out').length,
      calls_in: cl.filter((x) => x.direction === 'in').length,
      calls_missed: cl.filter((x) => x.direction === 'in' && x.status !== 'answered').length,
      talk_sec: cl.reduce((a, x) => a + (x.status === 'answered' ? x.duration : 0), 0),
      open_deals: open.filter((d) => d.owner_id === u.id && d.kind === 'open').length,
      overdue_tasks: tasks.filter((x) => x.user_id === u.id).length
    };
  }).filter((r) => r.active || r.leads || r.sold);

  const sources = {};
  for (const d of created) {
    const k = d.source || 'manual';
    sources[k] = sources[k] || { source: k, leads: 0, sold: 0 };
    sources[k].leads++;
    if (d.sold_at) sources[k].sold++;
  }
  const bySource = Object.values(sources).map((s) => ({ ...s, conversion: s.leads ? s.sold / s.leads : null })).sort((a, b) => b.leads - a.leads);

  // Месяц плана: явно из ?month=ГГГГ-ММ, иначе по концу периода (начало периода в UTC может попасть в прошлый месяц)
  const month = /^\d{4}-\d{2}$/.test(req.query.month || '') ? req.query.month : new Date(new Date(to).getTime() - 1).toISOString().slice(0, 7);
  const plan = await getSetting('sales_plan_' + month);

  res.json({
    period: { from, to },
    totals: {
      new_leads: created.length,
      unprocessed: unprocessed.length,
      pool: mine ? null : open.filter((d) => !d.owner_id).length,
      overdue_tasks: tasks.length,
      sold: sold.length,
      sales_amount: sold.reduce((a, d) => a + (d.budget_usd || 0), 0),
      conversion: created.length ? created.filter((d) => d.sold_at).length / created.length : null,
      response_median_sec: responseSec(created)
    },
    by_manager: managerRows,
    by_source: bySource,
    funnel: stages.map((s) => ({ stage_id: s.id, name: s.name, color: s.color, kind: s.kind, is_final: !!s.is_final, count: open.filter((d) => d.stage_id === s.id).length })),
    plan: plan ? { month, team: plan.team || null, managers: mine ? { [req.user.id]: (plan.managers || {})[req.user.id] } : plan.managers || {} } : { month, team: null, managers: {} }
  });
});

module.exports = router;
