const express = require('express');
const { db, LOWER } = require('../db');
const { requireAuth, requireRole, seesAll } = require('../lib/auth');
const { publish } = require('../lib/bus');
const { HttpError, str } = require('../lib/util');
const { assertClient, scopeDeals } = require('../services/access');
const { addEvent, getTimeline } = require('../services/timeline');
const crm = require('../services/crm');

const router = express.Router();
router.use(requireAuth);

// Карточка клиента: данные, заявки, диалоги и общая лента событий
router.get('/:id', async (req, res) => {
  const id = Number(req.params.id);
  await assertClient(req.user, id);
  const client = await crm.getClient(id);
  // Менеджер видит только свои заявки клиента и заявки из пула
  if (!seesAll(req.user)) client.deals = client.deals.filter((d) => d.owner_id === req.user.id || d.owner_id == null);
  const [timeline, tasks] = await Promise.all([
    getTimeline(id),
    db('tasks').where({ client_id: id }).orderBy([{ column: 'done_at', order: 'desc' }, 'due_at']).limit(100)
  ]);
  res.json({ client, timeline, tasks });
});

router.patch('/:id', async (req, res) => {
  const id = Number(req.params.id);
  await assertClient(req.user, id);
  if (!seesAll(req.user)) {
    // Менеджер правит клиента, только если у него есть своя заявка по нему
    const own = await db('deals').where({ client_id: id, owner_id: req.user.id }).first('id');
    const c = await db('clients').where({ id }).first('owner_id');
    if (!own && c.owner_id !== req.user.id) throw new HttpError(403, 'Сначала возьмите заявку в работу');
  }
  res.json({ client: await crm.updateClient(id, req.body || {}, req.user) });
});

router.post('/:id/notes', async (req, res) => {
  const id = Number(req.params.id);
  await assertClient(req.user, id);
  const text = str(req.body.text, 4000);
  if (!text) throw new HttpError(400, 'Пустая заметка');
  const dealId = Number(req.body.deal_id) || null;
  const ev = await addEvent({ clientId: id, dealId, type: 'note', userId: req.user.id, payload: { text } });
  res.status(201).json({ event: ev });
});

// Удаление клиента — только админ (в интерфейсе с подтверждением)
router.delete('/:id', requireRole('admin'), async (req, res) => {
  const id = Number(req.params.id);
  const c = await db('clients').where({ id }).first('id');
  if (!c) throw new HttpError(404, 'Клиент не найден');
  const dealIds = await db('deals').where({ client_id: id }).pluck('id');
  await db.transaction(async (trx) => {
    await trx('tasks').whereIn('deal_id', dealIds).del();
    await trx('calls').where({ client_id: id }).update({ client_id: null, deal_id: null });
    await trx('clients').where({ id }).del();
  });
  for (const dealId of dealIds) publish('deal.removed', { dealId });
  res.json({ ok: true });
});

// Все известные теги — для подсказок и фильтров
router.get('/', async (req, res) => {
  if (req.query.tags !== undefined) {
    const tags = await db('client_tags').distinct('tag').orderBy('tag').pluck('tag');
    return res.json({ tags });
  }
  // Поиск клиентов (например, чтобы добавить заявку существующему)
  const s = str(req.query.q, 100).toLowerCase();
  const digits = s.replace(/\D/g, '');
  const q = db('clients').select('clients.id', 'clients.name', 'clients.city').orderBy('clients.updated_at', 'desc').limit(20);
  if (s) {
    q.where((w) => {
      w.whereRaw(`${LOWER}(clients.name) like ?`, ['%' + s + '%']);
      if (digits.length >= 3) w.orWhereExists(db('client_phones').whereRaw('client_phones.client_id = clients.id').where('phone', 'like', '%' + digits + '%'));
    });
  }
  if (!seesAll(req.user)) {
    q.where((w) => w.where('clients.owner_id', req.user.id)
      .orWhereExists(scopeDeals(db('deals').whereRaw('deals.client_id = clients.id'), req.user)));
  }
  res.json({ clients: await q });
});

module.exports = router;
