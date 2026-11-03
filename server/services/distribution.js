// Распределение заявок из общего пула между менеджерами на линии.
// Правила (настраиваются РОПом): по очереди, по наименьшей загрузке, закрепление за знакомым менеджером.
// Если менеджер не принял заявку за SLA-минуты, она уходит следующему, а РОП получает уведомление.
const { db } = require('../db');
const { getSetting, setSetting } = require('../lib/settings');
const { now, addMinutes, parseJson } = require('../lib/util');
const { notify, rolesUserIds } = require('./notify');
const crm = require('./crm');

async function onlineManagers() {
  return db('users').where({ role: 'manager', active: true, online: true }).orderBy('id');
}

// Следующий по кругу после того, кому досталась прошлая заявка
async function nextRoundRobin(candidates) {
  const st = await getSetting('distribution_state');
  const last = st.last_user_id || 0;
  return candidates.find((u) => u.id > last) || candidates[0];
}

async function leastLoaded(candidates) {
  const rows = await db('deals')
    .join('stages', 'stages.id', 'deals.stage_id')
    .whereIn('deals.owner_id', candidates.map((u) => u.id))
    .whereNull('deals.closed_at')
    .where('stages.kind', 'open')
    .groupBy('deals.owner_id')
    .select('deals.owner_id')
    .count({ n: '*' });
  const load = Object.fromEntries(rows.map((r) => [r.owner_id, Number(r.n)]));
  const min = Math.min(...candidates.map((u) => load[u.id] || 0));
  const least = candidates.filter((u) => (load[u.id] || 0) === min);
  return least.length === 1 ? least[0] : nextRoundRobin(least);
}

// Выбор менеджера для заявки. exclude — кому уже предлагали.
async function pickManager(deal, { exclude = [] } = {}) {
  const settings = await getSetting('distribution');
  const candidates = (await onlineManagers()).filter((u) => !exclude.includes(u.id));
  if (!candidates.length) return null;
  if (settings.mode === 'sticky') {
    const client = await db('clients').where({ id: deal.client_id }).first('owner_id');
    const known = client && candidates.find((u) => u.id === client.owner_id);
    if (known) return known;
    // Знакомый менеджер не на линии или клиента ещё ни за кем нет — по очереди
  }
  if (settings.mode === 'least_loaded') return leastLoaded(candidates);
  return nextRoundRobin(candidates);
}

async function clientName(deal) {
  const c = await db('clients').where({ id: deal.client_id }).first('name');
  return c ? c.name : 'Клиент';
}

// Предложить заявку менеджеру: назначается, но ждёт подтверждения до sla_deadline
async function offer(deal, user, reason) {
  const settings = await getSetting('distribution');
  await crm.assignDeal(deal.id, user.id, { accepted: false, reason });
  await db('deals').where({ id: deal.id }).update({ sla_deadline: addMinutes(now(), settings.sla_minutes) });
  await setSetting('distribution_state', { last_user_id: user.id });
  await notify([user.id], {
    type: 'lead.offered',
    title: 'Новая заявка: ' + (await clientName(deal)),
    body: `Примите её в течение ${settings.sla_minutes} мин, иначе она уйдёт другому менеджеру.`,
    link: { clientId: deal.client_id, dealId: deal.id }
  });
}

// Распределить одну заявку. Возвращает id менеджера или null (заявка осталась в пуле).
async function distributeDeal(dealId, { reason = 'Автораспределение' } = {}) {
  const deal = await db('deals').where({ id: dealId }).first();
  if (!deal || deal.closed_at) return null;
  const tries = parseJson(deal.assign_tries, []);
  const user = await pickManager(deal, { exclude: deal.owner_id ? tries : [] });
  if (!user) {
    // Никого на линии: заявка ждёт в общем пуле, её видят все менеджеры
    const name = await clientName(deal);
    await notify(await rolesUserIds(['manager']), { type: 'lead.new', title: 'Новая заявка в общем пуле', body: name, link: { clientId: deal.client_id, dealId } });
    await notify(await rolesUserIds(['rop']), { type: 'lead.unassigned', title: 'Нет менеджеров на линии', body: `Заявка «${name}» ждёт в общем пуле.`, link: { clientId: deal.client_id, dealId }, sound: false });
    await crm.dealChanged(dealId);
    return null;
  }
  await offer(deal, user, reason);
  await crm.dealChanged(dealId, { previous_owner_id: deal.owner_id });
  return user.id;
}

// Передать непринятую заявку следующему менеджеру (или вернуть в пул, если предлагать некому)
async function reassign(deal, { reason, notifyRop }) {
  const prev = await db('users').where({ id: deal.owner_id }).first('id', 'name');
  const prevName = prev ? prev.name : 'Менеджер';
  const name = await clientName(deal);
  const next = await pickManager(deal, { exclude: parseJson(deal.assign_tries, []) });
  const rops = notifyRop ? await rolesUserIds(['rop']) : [];
  const link = { clientId: deal.client_id, dealId: deal.id };
  if (next) {
    await offer(deal, next, `${prevName}: ${reason}`);
    await notify(rops, { type: 'sla.missed', title: 'Заявку не взяли вовремя', body: `${prevName}: ${reason} — «${name}». Передана: ${next.name}.`, link });
  } else {
    await crm.assignDeal(deal.id, null, { reason: `${prevName}: ${reason}, свободных менеджеров нет` });
    await notify(rops, { type: 'sla.missed', title: 'Заявку не взяли вовремя', body: `«${name}» никто не принял. Она вернулась в общий пул.`, link });
  }
  if (prev) await notify([prev.id], { type: 'lead.lost', title: 'Заявка ушла другому', body: `«${name}» передана: ${reason}.`, link, sound: false });
  await crm.dealChanged(deal.id, { previous_owner_id: deal.owner_id });
}

// Заявки, которые не приняли вовремя, передаём следующему, РОП получает уведомление
async function checkSla() {
  const settings = await getSetting('distribution');
  const late = await db('deals').whereNotNull('owner_id').whereNull('accepted_at').whereNotNull('sla_deadline')
    .where('sla_deadline', '<', now()).whereNull('closed_at');
  for (const deal of late) await reassign(deal, { reason: `не принял за ${settings.sla_minutes} мин`, notifyRop: true });
  return late.length;
}

// Менеджер вышел на линию — раздаём заявки, которые ждут в пуле и ещё никем не приняты
async function distributePool() {
  const first = await crm.firstStageId();
  const waiting = await db('deals').whereNull('owner_id').whereNull('closed_at').whereNull('accepted_at')
    .where({ stage_id: first }).orderBy('created_at').limit(50);
  let n = 0;
  for (const d of waiting) if (await distributeDeal(d.id, { reason: 'Раздача из пула' })) n++;
  return n;
}

// Менеджер ушёл с линии — его непринятые заявки сразу передаём другим
async function releaseOffers(userId) {
  const offers = await db('deals').where({ owner_id: userId }).whereNull('accepted_at').whereNull('closed_at').whereNotNull('sla_deadline');
  for (const d of offers) await reassign(d, { reason: 'ушёл с линии', notifyRop: false });
}

module.exports = { pickManager, distributeDeal, checkSla, distributePool, releaseOffers, onlineManagers };
