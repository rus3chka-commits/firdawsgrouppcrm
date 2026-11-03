const express = require('express');
const { db, LOWER } = require('../db');
const { requireAuth, seesAll } = require('../lib/auth');
const { toCsv } = require('../lib/csv');
const { HttpError, intOrNull, str } = require('../lib/util');
const { scopeDeals, assertDeal, assertClient } = require('../services/access');
const { notify } = require('../services/notify');
const crm = require('../services/crm');
const distribution = require('../services/distribution');

const router = express.Router();
router.use(requireAuth);

// Фильтры: stage (через запятую), owner (id или pool), source, from/to (ISO), brand,
// budget_min/budget_max, tag, q (имя, телефон, Instagram, марка, модель), status (open|closed|all)
function applyFilters(q, f, user) {
  scopeDeals(q, user, 'deals');
  if (f.stage) q.whereIn('deals.stage_id', String(f.stage).split(',').map(Number).filter(Boolean));
  if (f.owner === 'pool') q.whereNull('deals.owner_id');
  else if (intOrNull(f.owner)) q.where('deals.owner_id', intOrNull(f.owner));
  if (f.source) q.where('deals.source', String(f.source));
  if (f.from) q.where('deals.created_at', '>=', String(f.from));
  if (f.to) q.where('deals.created_at', '<', String(f.to));
  if (f.brand) q.whereRaw(`${LOWER}(deals.brand) like ?`, ['%' + String(f.brand).toLowerCase() + '%']);
  if (f.budget_min) q.where('deals.budget_usd', '>=', Number(f.budget_min));
  if (f.budget_max) q.where('deals.budget_usd', '<=', Number(f.budget_max));
  if (f.tag) q.whereExists(db('client_tags').whereRaw('client_tags.client_id = deals.client_id').where('tag', String(f.tag)));
  if (f.status === 'open') q.whereNull('deals.closed_at');
  if (f.status === 'closed') q.whereNotNull('deals.closed_at');
  if (f.q) {
    const s = str(f.q, 100).toLowerCase();
    const digits = s.replace(/\D/g, '');
    q.where((w) => {
      w.whereRaw(`${LOWER}(clients.name) like ?`, ['%' + s + '%'])
        .orWhereRaw(`${LOWER}(coalesce(clients.instagram_username, '')) like ?`, ['%' + s.replace(/^@/, '') + '%'])
        .orWhereRaw(`${LOWER}(coalesce(deals.fields, '')) like ?`, ['%' + s + '%']);
      if (digits.length >= 3) {
        w.orWhereExists(db('client_phones').whereRaw('client_phones.client_id = deals.client_id').where('phone', 'like', '%' + digits + '%'));
      }
      if (/^\d+$/.test(s)) w.orWhere('deals.id', Number(s));
    });
  }
  return q;
}

// Заявки с краткой информацией о клиенте для канбана и списка
async function listDeals(user, filters, limit = 2000) {
  const q = db('deals').join('clients', 'clients.id', 'deals.client_id')
    .select('deals.*', 'clients.name as client_name', 'clients.city as client_city', 'clients.instagram_username as client_instagram')
    .orderBy('deals.updated_at', 'desc').limit(limit);
  applyFilters(q, filters, user);
  const rows = await q;
  if (!rows.length) return [];
  const clientIds = [...new Set(rows.map((r) => r.client_id))];
  const dealIds = rows.map((r) => r.id);
  const [phones, tags, tasks, unread] = await Promise.all([
    db('client_phones').whereIn('client_id', clientIds).orderBy('id').select('client_id', 'phone'),
    db('client_tags').whereIn('client_id', clientIds).select('client_id', 'tag'),
    db('tasks').whereIn('deal_id', dealIds).whereNull('done_at').orderBy('due_at').select('deal_id', 'title', 'due_at'),
    db('conversations').whereIn('client_id', clientIds).where('unread', '>', 0).select('client_id', 'unread')
  ]);
  const group = (list, key, val) => list.reduce((m, r) => ((m[r[key]] = m[r[key]] || []).push(val(r)), m), {});
  const phonesBy = group(phones, 'client_id', (r) => r.phone);
  const tagsBy = group(tags, 'client_id', (r) => r.tag);
  const tasksBy = group(tasks, 'deal_id', (r) => ({ title: r.title, due_at: r.due_at }));
  const unreadBy = unread.reduce((m, r) => ((m[r.client_id] = (m[r.client_id] || 0) + r.unread), m), {});
  return rows.map((r) => ({
    ...crm.serializeDeal(r),
    client: {
      id: r.client_id, name: r.client_name, city: r.client_city, instagram_username: r.client_instagram,
      phones: phonesBy[r.client_id] || [], tags: tagsBy[r.client_id] || [], unread: unreadBy[r.client_id] || 0
    },
    next_task: (tasksBy[r.id] || [])[0] || null,
    open_tasks: (tasksBy[r.id] || []).length
  }));
}

router.get('/', async (req, res) => {
  res.json({ deals: await listDeals(req.user, req.query) });
});

router.get('/export.csv', async (req, res) => {
  const [deals, stages, fields, users] = await Promise.all([
    listDeals(req.user, req.query, 100000), crm.getStages({ all: true }), crm.getDealFields({ all: true }), db('users').select('id', 'name')
  ]);
  const stageName = Object.fromEntries(stages.map((s) => [s.id, s.name]));
  const userName = Object.fromEntries(users.map((u) => [u.id, u.name]));
  const utm = (d) => {
    const sd = d.source_details || {};
    return ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'].map((k) => (sd.utm && sd.utm[k]) || '').filter(Boolean).join(' / ');
  };
  const head = ['№', 'Клиент', 'Телефоны', 'Instagram', 'Город', 'Источник', 'Кампания / пост', 'UTM', 'Этап', 'Менеджер', 'Теги',
    ...fields.map((f) => f.label), 'Создана', 'Первый ответ', 'Продажа', 'Закрыта'];
  const rows = deals.map((d) => {
    const sd = d.source_details || {};
    return [d.id, d.client.name, d.client.phones.join(', '), d.client.instagram_username || '', d.client.city || '', d.source || '',
      sd.campaign || sd.post_url || sd.ad_title || '', utm(d), stageName[d.stage_id] || '', d.owner_id ? userName[d.owner_id] || '' : 'Общий пул',
      d.client.tags.join(', '), ...fields.map((f) => d.fields[f.key] ?? ''), d.created_at, d.first_response_at || '', d.sold_at || '', d.closed_at || ''];
  });
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="deals-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(toCsv([head, ...rows]));
});

router.get('/:id', async (req, res) => {
  const deal = await assertDeal(req.user, Number(req.params.id));
  res.json({ deal: crm.serializeDeal(deal) });
});

// Новый клиент вручную вместе с первой заявкой
router.post('/', async (req, res) => {
  const b = req.body || {};
  // РОП/админ: конкретный менеджер, пул (null) или auto — по правилам распределения
  const auto = seesAll(req.user) && b.owner_id === 'auto';
  const ownerId = seesAll(req.user) ? (b.owner_id === undefined || auto ? null : intOrNull(b.owner_id)) : req.user.id;
  let clientId = intOrNull(b.client_id);
  if (clientId) await assertClient(req.user, clientId);
  const dealId = await db.transaction(async (trx) => {
    if (!clientId) {
      clientId = await crm.createClient({
        name: b.name, phones: b.phones, city: b.city, source: b.source || 'manual', tags: b.tags, comment: b.comment,
        instagram_username: b.instagram_username, owner_id: ownerId
      }, { userId: req.user.id }, trx);
    }
    return crm.createDeal(clientId, { fields: b.fields, source: b.source || 'manual', owner_id: ownerId, accepted: true }, { userId: req.user.id }, trx);
  }).catch((err) => {
    if (err.clientId) res.set('X-Existing-Client', String(err.clientId));
    throw err;
  });
  if (auto) await distribution.distributeDeal(dealId);
  else await crm.dealChanged(dealId);
  res.status(201).json({ deal: await crm.getDeal(dealId), client_id: clientId });
});

router.patch('/:id', async (req, res) => {
  const id = Number(req.params.id);
  const deal = await assertDeal(req.user, id);
  const b = req.body || {};
  // Менеджер не может менять чужие заявки и заявки из пула, пока не взял их
  if (!seesAll(req.user) && deal.owner_id !== req.user.id) throw new HttpError(403, 'Сначала возьмите заявку в работу');
  if (b.fields) await crm.updateDealFields(id, b.fields, req.user);
  if (b.stage_id && Number(b.stage_id) !== deal.stage_id) await crm.setStage(id, Number(b.stage_id), req.user);
  if (b.owner_id !== undefined) {
    if (!seesAll(req.user)) throw new HttpError(403, 'Перераспределять заявки может только РОП или админ');
    const ownerId = b.owner_id === null || b.owner_id === 'pool' ? null : intOrNull(b.owner_id);
    if (ownerId) {
      const u = await db('users').where({ id: ownerId, active: true }).first();
      if (!u) throw new HttpError(400, 'Такого сотрудника нет');
    }
    if (ownerId !== deal.owner_id) {
      const prev = await crm.assignDeal(id, ownerId, { by: req.user.id, accepted: true, reason: str(b.reason, 200) || 'Перераспределил ' + req.user.name });
      await notifyNewOwner(id, ownerId, req.user);
      await crm.dealChanged(id, { previous_owner_id: prev });
      return res.json({ deal: await crm.getDeal(id) });
    }
  }
  await crm.dealChanged(id);
  res.json({ deal: await crm.getDeal(id) });
});

async function notifyNewOwner(dealId, ownerId, by) {
  if (!ownerId || ownerId === by.id) return;
  const d = await db('deals').join('clients', 'clients.id', 'deals.client_id').where('deals.id', dealId).first('clients.name', 'deals.client_id');
  await notify([ownerId], { type: 'deal.assigned', title: 'Вам передали заявку', body: `${d.name} · передал ${by.name}`, link: { clientId: d.client_id, dealId } });
}

// Менеджер берёт заявку из пула или подтверждает назначенную ему
router.post('/:id/take', async (req, res) => {
  const id = Number(req.params.id);
  const deal = await db('deals').where({ id }).first();
  if (!deal) throw new HttpError(404, 'Заявка не найдена');
  if (deal.owner_id && deal.owner_id !== req.user.id) throw new HttpError(409, 'Заявку уже взял другой менеджер');
  if (deal.owner_id === req.user.id) {
    if (!deal.accepted_at) {
      await db('deals').where({ id }).update({ accepted_at: new Date().toISOString(), sla_deadline: null });
    }
  } else {
    // Условие в WHERE защищает от гонки: двое нажали «Взять» одновременно
    const n = await db('deals').where({ id }).whereNull('owner_id').update({ owner_id: req.user.id });
    if (!n) throw new HttpError(409, 'Заявку уже взял другой менеджер');
    await crm.assignDeal(id, req.user.id, { by: req.user.id, accepted: true, reason: 'Взял из общего пула' });
  }
  await crm.dealChanged(id, { previous_owner_id: null });
  res.json({ deal: await crm.getDeal(id) });
});

module.exports = router;
module.exports.listDeals = listDeals;
