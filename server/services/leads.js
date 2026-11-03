// Единый вход для обращений из любого канала (звонок, WhatsApp, Instagram, сайт).
// Защита от дублей: клиент ищется по номеру и по Instagram-профилю. Если он уже есть,
// обращение добавляется в его карточку и к его открытой заявке, новая заявка не создаётся.
const { db } = require('../db');
const { publish } = require('../lib/bus');
const { normalizePhone } = require('../lib/phone');
const { str } = require('../lib/util');
const crm = require('./crm');
const distribution = require('./distribution');
const { notify } = require('./notify');

const CHANNEL_NAMES = { call: 'Звонок', whatsapp: 'WhatsApp', instagram: 'Instagram', site: 'Сайт' };

async function findClient({ phone, instagramId }) {
  const byPhone = phone ? await crm.findClientByPhone(phone) : null;
  if (byPhone) return byPhone;
  return instagramId ? crm.findClientByInstagram(instagramId) : null;
}

async function openDeal(clientId) {
  return db('deals').where({ client_id: clientId }).whereNull('closed_at').orderBy('id', 'desc').first();
}

// channel: call | whatsapp | instagram | site
// assignTo: id менеджера, если обращение уже у конкретного человека (он ответил на звонок)
async function intake({ channel, phone, instagramId, instagramUsername, name, city, sourceDetails, fields, assignTo = null, comment, notifyRepeat = true }) {
  const e164 = normalizePhone(phone);
  let client = await findClient({ phone: e164, instagramId });
  let isNewClient = false;

  if (!client) {
    try {
      const id = await db.transaction((trx) => crm.createClient({
        name: str(name, 200) || (instagramUsername ? '@' + instagramUsername : e164) || 'Новый клиент',
        phones: e164 ? [e164] : [], city, source: channel, source_details: sourceDetails,
        instagram_id: instagramId, instagram_username: instagramUsername, comment
      }, {}, trx));
      client = await db('clients').where({ id }).first();
      isNewClient = true;
    } catch (err) {
      // Два webhook одного клиента пришли одновременно — второй находит уже созданного
      client = await findClient({ phone: e164, instagramId });
      if (!client) throw err;
    }
  } else {
    // Дополняем карточку тем, чего в ней не было
    if (e164) await crm.addPhone(client.id, e164);
    const patch = {};
    if (instagramId && !client.instagram_id) patch.instagram_id = String(instagramId);
    if (instagramUsername && !client.instagram_username) patch.instagram_username = instagramUsername;
    if (Object.keys(patch).length) await db('clients').where({ id: client.id }).update(patch);
  }

  let deal = isNewClient ? null : await openDeal(client.id);
  let isNewDeal = false;
  if (!deal) {
    // Новый клиент или повторное обращение после закрытой сделки — новая заявка в той же карточке
    const dealId = await crm.createDeal(client.id, { source: channel, source_details: sourceDetails, fields });
    isNewDeal = true;
    publish('lead.created', { deal_id: dealId, client_id: client.id, channel, source_details: sourceDetails || null, is_new_client: isNewClient });
    if (assignTo) {
      await crm.assignDeal(dealId, assignTo, { accepted: true, reason: 'Ответил на звонок' });
      await crm.dealChanged(dealId);
    } else await distribution.distributeDeal(dealId, { reason: 'Новая заявка: ' + (CHANNEL_NAMES[channel] || channel) });
    deal = await db('deals').where({ id: dealId }).first();
  } else if (deal.owner_id && notifyRepeat) {
    // Клиент уже в работе — сообщаем его менеджеру
    await notify([deal.owner_id], {
      type: 'lead.repeat', title: 'Повторное обращение: ' + client.name, body: CHANNEL_NAMES[channel] || channel,
      link: { clientId: client.id, dealId: deal.id }, sound: channel !== 'call'
    });
  }
  publish('client.changed', { clientId: client.id });
  return { clientId: client.id, dealId: deal.id, ownerId: deal.owner_id, isNewClient, isNewDeal };
}

// Первый ответ клиенту: сообщение, звонок. Нужен для таймера и отчёта «скорость ответа».
async function markFirstResponse(dealId) {
  if (!dealId) return;
  await db('deals').where({ id: dealId }).whereNull('first_response_at').update({ first_response_at: new Date().toISOString() });
}

module.exports = { intake, markFirstResponse, findClient, openDeal, CHANNEL_NAMES };
