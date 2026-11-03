const express = require('express');
const { db, insert } = require('../db');
const { requireAuth, seesAll } = require('../lib/auth');
const { publish } = require('../lib/bus');
const { HttpError, str, now, intOrNull } = require('../lib/util');
const { assertClient } = require('../services/access');
const { addEvent } = require('../services/timeline');

const router = express.Router();
router.use(requireAuth);

function validDate(v) {
  const d = new Date(v);
  if (!v || isNaN(d)) throw new HttpError(400, 'Укажите дату и время задачи');
  return d.toISOString();
}

async function loadTask(user, id) {
  const t = await db('tasks').where({ id }).first();
  if (!t) throw new HttpError(404, 'Задача не найдена');
  if (!seesAll(user) && t.user_id !== user.id) throw new HttpError(403, 'Это задача другого сотрудника');
  return t;
}

async function withClientNames(tasks) {
  const ids = [...new Set(tasks.map((t) => t.client_id).filter(Boolean))];
  const clients = ids.length ? await db('clients').whereIn('id', ids).select('id', 'name') : [];
  const phones = ids.length ? await db('client_phones').whereIn('client_id', ids).orderBy('id').select('client_id', 'phone') : [];
  const name = Object.fromEntries(clients.map((c) => [c.id, c.name]));
  const phone = {};
  for (const p of phones) if (!phone[p.client_id]) phone[p.client_id] = p.phone;
  return tasks.map((t) => ({ ...t, client_name: name[t.client_id] || null, client_phone: phone[t.client_id] || null }));
}

// Мои задачи; РОП и админ могут смотреть задачи любого (?user=id) или всех (?user=all).
// Счётчики «сегодня» и «просрочено» считаются по границам дня, которые присылает браузер.
router.get('/', async (req, res) => {
  const q = db('tasks').orderBy('due_at');
  if (seesAll(req.user) && req.query.user === 'all') { /* все */ }
  else if (seesAll(req.user) && intOrNull(req.query.user)) q.where({ user_id: intOrNull(req.query.user) });
  else q.where({ user_id: req.user.id });
  if (req.query.done === '1') q.whereNotNull('done_at').limit(200);
  else q.whereNull('done_at');
  const tasks = await withClientNames(await q);

  const t = now();
  const dayEnd = req.query.day_end || new Date(new Date().setHours(24, 0, 0, 0)).toISOString();
  const open = tasks.filter((x) => !x.done_at);
  res.json({
    tasks,
    counts: { overdue: open.filter((x) => x.due_at <= t).length, today: open.filter((x) => x.due_at > t && x.due_at < dayEnd).length }
  });
});

router.post('/', async (req, res) => {
  const b = req.body || {};
  const title = str(b.title, 300);
  if (!title) throw new HttpError(400, 'Напишите, что нужно сделать');
  const clientId = intOrNull(b.client_id);
  if (clientId) await assertClient(req.user, clientId);
  // Менеджер ставит задачи себе, РОП и админ — кому угодно
  const userId = seesAll(req.user) && intOrNull(b.user_id) ? intOrNull(b.user_id) : req.user.id;
  const row = {
    client_id: clientId, deal_id: intOrNull(b.deal_id), user_id: userId, title, due_at: validDate(b.due_at),
    created_by: req.user.id, created_at: now()
  };
  row.id = await insert('tasks', row);
  if (clientId) await addEvent({ clientId, dealId: row.deal_id, type: 'task', userId: req.user.id, payload: { action: 'created', title, due_at: row.due_at } });
  publish('task.changed', { task: row });
  res.status(201).json({ task: row });
});

router.patch('/:id', async (req, res) => {
  const task = await loadTask(req.user, Number(req.params.id));
  const b = req.body || {};
  const patch = {};
  if (b.title !== undefined) patch.title = str(b.title, 300) || task.title;
  if (b.due_at !== undefined) { patch.due_at = validDate(b.due_at); patch.notified_at = null; }
  if (b.done !== undefined) patch.done_at = b.done ? now() : null;
  await db('tasks').where({ id: task.id }).update(patch);
  const fresh = await db('tasks').where({ id: task.id }).first();
  if (task.client_id && b.done && !task.done_at) {
    await addEvent({ clientId: task.client_id, dealId: task.deal_id, type: 'task', userId: req.user.id, payload: { action: 'done', title: task.title } });
  }
  publish('task.changed', { task: fresh });
  res.json({ task: fresh });
});

router.delete('/:id', async (req, res) => {
  const task = await loadTask(req.user, Number(req.params.id));
  await db('tasks').where({ id: task.id }).del();
  publish('task.changed', { task, removed: true });
  res.json({ ok: true });
});

module.exports = router;
