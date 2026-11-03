// Кто что видит. Проверяется на сервере в каждом запросе.
// Менеджер: свои заявки и общий пул (заявки без ответственного). РОП и админ: всё.
const { db } = require('../db');
const { seesAll } = require('../lib/auth');
const { HttpError } = require('../lib/util');

function scopeDeals(query, user, alias = 'deals') {
  if (seesAll(user)) return query;
  return query.where((q) => q.where(`${alias}.owner_id`, user.id).orWhereNull(`${alias}.owner_id`));
}

async function canSeeDeal(user, deal) {
  if (!deal) return false;
  return seesAll(user) || deal.owner_id === user.id || deal.owner_id == null;
}

// Клиент доступен, если он закреплён за менеджером или у него есть видимая менеджеру заявка
async function canSeeClient(user, clientId) {
  if (seesAll(user)) return true;
  const client = await db('clients').where({ id: clientId }).first('owner_id');
  if (!client) return false;
  if (client.owner_id === user.id) return true;
  const deal = await scopeDeals(db('deals').where({ client_id: clientId }), user).first('id');
  return !!deal;
}

async function assertClient(user, clientId) {
  const exists = await db('clients').where({ id: clientId }).first('id');
  if (!exists) throw new HttpError(404, 'Клиент не найден');
  if (!(await canSeeClient(user, clientId))) throw new HttpError(403, 'Это клиент другого менеджера');
}

async function assertDeal(user, dealId) {
  const deal = await db('deals').where({ id: dealId }).first();
  if (!deal) throw new HttpError(404, 'Заявка не найдена');
  if (!(await canSeeDeal(user, deal))) throw new HttpError(403, 'Это заявка другого менеджера');
  return deal;
}

module.exports = { scopeDeals, canSeeDeal, canSeeClient, assertClient, assertDeal };
