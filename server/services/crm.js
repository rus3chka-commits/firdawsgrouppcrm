// Клиенты и заявки (сделки): создание, поля, этапы воронки, ответственный.
const { db, insert } = require('../db');
const { publish } = require('../lib/bus');
const { normalizePhone } = require('../lib/phone');
const { now, toJson, parseJson, HttpError, str } = require('../lib/util');
const { addEvent } = require('./timeline');

// ---------- справочники ----------
async function getStages({ all = false } = {}, trx = db) {
  const q = trx('stages').orderBy('position');
  if (!all) q.where({ active: true });
  return (await q).map((s) => ({ ...s, active: !!s.active, is_sale: !!s.is_sale, is_final: !!s.is_final }));
}

async function getDealFields({ all = false } = {}, trx = db) {
  const q = trx('deal_fields').orderBy('position');
  if (!all) q.where({ active: true });
  return (await q).map((f) => ({ ...f, active: !!f.active, options: parseJson(f.options, []) }));
}

async function firstStageId(trx = db) {
  const s = await trx('stages').where({ active: true, kind: 'open' }).orderBy('position').first('id');
  return s.id;
}

// Значения полей сделки проверяются по настройкам полей; неизвестные ключи отбрасываются
async function cleanFields(input, existing = {}, trx = db) {
  const defs = await getDealFields({ all: true }, trx);
  const out = { ...existing };
  for (const f of defs) {
    if (!input || input[f.key] === undefined) continue;
    const v = input[f.key];
    if (v === null || v === '') { delete out[f.key]; continue; }
    if (f.type === 'number') {
      const n = Number(String(v).replace(/[\s,]/g, (m) => (m === ',' ? '.' : '')));
      if (!Number.isFinite(n) || n < 0) throw new HttpError(400, `Поле «${f.label}» должно быть числом`);
      out[f.key] = n;
    } else if (f.type === 'select') {
      const s = str(v, 100);
      if (f.options.length && !f.options.includes(s)) throw new HttpError(400, `В поле «${f.label}» нет варианта «${s}»`);
      out[f.key] = s;
    } else {
      out[f.key] = str(v, f.type === 'textarea' ? 4000 : 300);
    }
  }
  return out;
}

function filterColumns(fields) {
  return {
    brand: fields.brand ? String(fields.brand) : null,
    budget_usd: Number.isFinite(fields.budget_usd) ? fields.budget_usd : null
  };
}

// ---------- клиенты ----------
async function findClientByPhone(phone) {
  const e164 = normalizePhone(phone);
  if (!e164) return null;
  const row = await db('client_phones').where({ phone: e164 }).first('client_id');
  return row ? db('clients').where({ id: row.client_id }).first() : null;
}

async function findClientByInstagram(igId) {
  if (!igId) return null;
  return db('clients').where({ instagram_id: String(igId) }).first();
}

function cleanPhones(list) {
  const out = [];
  for (const raw of [].concat(list || [])) {
    if (!raw) continue;
    const p = normalizePhone(raw);
    if (!p) throw new HttpError(400, `Номер «${raw}» указан неверно`);
    if (!out.includes(p)) out.push(p);
  }
  return out;
}

function cleanTags(list) {
  const out = [];
  for (const t of [].concat(list || [])) {
    const s = str(t, 40).replace(/,/g, ' ');
    if (s && !out.some((x) => x.toLowerCase() === s.toLowerCase())) out.push(s);
  }
  return out;
}

async function setPhones(clientId, phones, trx = db) {
  for (const p of phones) {
    const other = await trx('client_phones').where({ phone: p }).whereNot({ client_id: clientId }).first('client_id');
    if (other) throw new HttpError(409, `Номер ${p} уже есть у другого клиента (№${other.client_id})`);
  }
  await trx('client_phones').where({ client_id: clientId }).whereNotIn('phone', phones).del();
  const have = (await trx('client_phones').where({ client_id: clientId }).select('phone')).map((r) => r.phone);
  const add = phones.filter((p) => !have.includes(p)).map((phone) => ({ client_id: clientId, phone }));
  if (add.length) await trx('client_phones').insert(add);
}

async function setTags(clientId, tags, trx = db) {
  await trx('client_tags').where({ client_id: clientId }).del();
  if (tags.length) await trx('client_tags').insert(tags.map((tag) => ({ client_id: clientId, tag })));
}

async function addPhone(clientId, phone, trx = db) {
  const p = normalizePhone(phone);
  if (!p) return;
  const exists = await trx('client_phones').where({ phone: p }).first('client_id');
  if (!exists) await trx('client_phones').insert({ client_id: clientId, phone: p });
}

async function createClient(data, { userId = null } = {}, trx = db) {
  const phones = cleanPhones(data.phones);
  for (const p of phones) {
    const other = await trx('client_phones').where({ phone: p }).first('client_id');
    if (other) {
      const err = new HttpError(409, `Клиент с номером ${p} уже есть`);
      err.clientId = other.client_id;
      throw err;
    }
  }
  const t = now();
  const id = await insert('clients', {
    name: str(data.name, 200) || 'Без имени',
    city: str(data.city, 100) || null,
    source: str(data.source, 32) || null,
    source_details: toJson(data.source_details || null),
    owner_id: data.owner_id || null,
    instagram_id: data.instagram_id ? String(data.instagram_id) : null,
    instagram_username: str(data.instagram_username, 64) || null,
    comment: str(data.comment, 4000) || null,
    created_at: t,
    updated_at: t
  }, trx);
  if (phones.length) await trx('client_phones').insert(phones.map((phone) => ({ client_id: id, phone })));
  const tags = cleanTags(data.tags);
  if (tags.length) await setTags(id, tags, trx);
  await addEvent({ clientId: id, type: 'system', userId, payload: { text: 'Клиент создан', source: data.source || null } }, trx);
  return id;
}

async function updateClient(id, data, user) {
  const client = await db('clients').where({ id }).first();
  if (!client) throw new HttpError(404, 'Клиент не найден');
  const patch = {};
  if (data.name !== undefined) {
    patch.name = str(data.name, 200);
    if (!patch.name) throw new HttpError(400, 'Укажите имя клиента');
  }
  for (const k of ['city', 'comment', 'instagram_username']) {
    if (data[k] !== undefined) patch[k] = str(data[k], k === 'comment' ? 4000 : 100) || null;
  }
  if (data.source !== undefined) patch.source = str(data.source, 32) || null;
  await db.transaction(async (trx) => {
    if (data.phones !== undefined) await setPhones(id, cleanPhones(data.phones), trx);
    if (data.tags !== undefined) await setTags(id, cleanTags(data.tags), trx);
    patch.updated_at = now();
    await trx('clients').where({ id }).update(patch);
  });
  publish('client.changed', { clientId: id });
  return getClient(id);
}

async function getClient(id) {
  const c = await db('clients').where({ id }).first();
  if (!c) return null;
  const [phones, tags, deals, conversations] = await Promise.all([
    db('client_phones').where({ client_id: id }).orderBy('id').pluck('phone'),
    db('client_tags').where({ client_id: id }).orderBy('tag').pluck('tag'),
    db('deals').where({ client_id: id }).orderBy('id', 'desc'),
    db('conversations').where({ client_id: id }).orderBy('id')
  ]);
  return {
    ...c,
    source_details: parseJson(c.source_details, null),
    phones,
    tags,
    deals: deals.map(serializeDeal),
    conversations: conversations.map((v) => ({ id: v.id, channel: v.channel, external_id: v.external_id, mode: v.mode, handoff_reason: v.handoff_reason, last_inbound_at: v.last_inbound_at, unread: v.unread }))
  };
}

// ---------- заявки ----------
function serializeDeal(d) {
  return {
    id: d.id, client_id: d.client_id, stage_id: d.stage_id, owner_id: d.owner_id,
    fields: parseJson(d.fields, {}), source: d.source, source_details: parseJson(d.source_details, null),
    created_at: d.created_at, updated_at: d.updated_at, stage_changed_at: d.stage_changed_at,
    assigned_at: d.assigned_at, accepted_at: d.accepted_at, sla_deadline: d.sla_deadline,
    first_response_at: d.first_response_at, sold_at: d.sold_at, closed_at: d.closed_at
  };
}

async function createDeal(clientId, data = {}, { userId = null } = {}, trx = db) {
  const fields = await cleanFields(data.fields || {}, {}, trx);
  const t = now();
  const stageId = data.stage_id || (await firstStageId(trx));
  const id = await insert('deals', {
    client_id: clientId,
    stage_id: stageId,
    owner_id: data.owner_id || null,
    fields: toJson(fields),
    ...filterColumns(fields),
    source: str(data.source, 32) || null,
    source_details: toJson(data.source_details || null),
    created_at: t,
    updated_at: t,
    stage_changed_at: t,
    assigned_at: data.owner_id ? t : null,
    accepted_at: data.owner_id && data.accepted ? t : null,
    assign_tries: toJson(data.owner_id ? [data.owner_id] : [])
  }, trx);
  await addEvent({ clientId, dealId: id, type: 'system', userId, payload: { text: 'Создана заявка', source: data.source || null } }, trx);
  return id;
}

async function getDeal(id) {
  const d = await db('deals').where({ id }).first();
  return d ? serializeDeal(d) : null;
}

// Сообщение для realtime: кому показать изменение заявки
async function dealChanged(dealId, extra = {}) {
  const d = await db('deals').where({ id: dealId }).first();
  if (d) publish('deal.changed', { deal: serializeDeal(d), ...extra });
}

async function updateDealFields(dealId, input, user) {
  const deal = await db('deals').where({ id: dealId }).first();
  const before = parseJson(deal.fields, {});
  const fields = await cleanFields(input, before);
  const changed = Object.keys({ ...before, ...fields }).filter((k) => before[k] !== fields[k]);
  if (!changed.length) return;
  await db('deals').where({ id: dealId }).update({ fields: toJson(fields), ...filterColumns(fields), updated_at: now() });
  await addEvent({ clientId: deal.client_id, dealId, type: 'fields', userId: user && user.id, payload: { changed: changed.map((k) => ({ key: k, from: before[k] ?? null, to: fields[k] ?? null })) } });
}

async function setStage(dealId, stageId, user) {
  const deal = await db('deals').where({ id: dealId }).first();
  const stage = await db('stages').where({ id: stageId, active: true }).first();
  if (!stage) throw new HttpError(400, 'Такого этапа воронки нет');
  if (deal.stage_id === stage.id) return;
  const from = await db('stages').where({ id: deal.stage_id }).first();
  const t = now();
  const patch = { stage_id: stage.id, stage_changed_at: t, updated_at: t, closed_at: stage.is_final ? t : null };
  if (stage.is_sale && !deal.sold_at) patch.sold_at = t;
  // Вернули из продажи обратно в работу — продажа отменяется
  if (!stage.is_sale && stage.kind === 'open') patch.sold_at = null;
  await db('deals').where({ id: dealId }).update(patch);
  await addEvent({
    clientId: deal.client_id, dealId, type: 'status', userId: user && user.id,
    payload: { from: from && from.name, to: stage.name, from_id: deal.stage_id, to_id: stage.id }
  });
  publish('lead.status_changed', {
    deal_id: dealId, client_id: deal.client_id, from_stage: from && { id: from.id, name: from.name },
    to_stage: { id: stage.id, name: stage.name }, user_id: user ? user.id : null
  });
}

// Назначить ответственного. accepted: заявка сразу считается принятой (менеджер сам взял её или назначил РОП).
async function assignDeal(dealId, ownerId, { by = null, accepted = false, reason = '' } = {}) {
  const deal = await db('deals').where({ id: dealId }).first();
  const prevOwner = deal.owner_id;
  const t = now();
  const tries = parseJson(deal.assign_tries, []);
  if (ownerId && !tries.includes(ownerId)) tries.push(ownerId);
  await db('deals').where({ id: dealId }).update({
    owner_id: ownerId || null,
    assigned_at: ownerId ? t : null,
    accepted_at: ownerId && accepted ? t : null,
    sla_deadline: null,
    assign_tries: toJson(tries),
    updated_at: t
  });
  if (ownerId) await db('clients').where({ id: deal.client_id }).update({ owner_id: ownerId, updated_at: t });
  // Открытые задачи по заявке переходят к новому ответственному
  await db('tasks').where({ deal_id: dealId }).whereNull('done_at')
    .where((q) => (prevOwner ? q.where({ user_id: prevOwner }).orWhereNull('user_id') : q.whereNull('user_id')))
    .update({ user_id: ownerId || null });
  const owner = ownerId ? await db('users').where({ id: ownerId }).first('name') : null;
  await addEvent({
    clientId: deal.client_id, dealId, type: 'assign', userId: by,
    payload: { to: ownerId || null, to_name: owner ? owner.name : 'Общий пул', from: prevOwner, reason }
  });
  publish('lead.assigned', { deal_id: dealId, client_id: deal.client_id, owner_id: ownerId || null, previous_owner_id: prevOwner });
  return prevOwner;
}

module.exports = {
  getStages, getDealFields, firstStageId, cleanFields, cleanPhones, cleanTags,
  findClientByPhone, findClientByInstagram, createClient, updateClient, getClient, addPhone,
  serializeDeal, createDeal, getDeal, dealChanged, updateDealFields, setStage, assignDeal
};
