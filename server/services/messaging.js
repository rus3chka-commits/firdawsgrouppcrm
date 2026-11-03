// Сообщения из всех каналов в одной таблице messages. Входящее сообщение создаёт заявку
// (или попадает в карточку существующего клиента), исходящее уходит через API канала.
const { db, insert } = require('../db');
const { publish } = require('../lib/bus');
const { getSetting } = require('../lib/settings');
const { now, toJson, HttpError, str } = require('../lib/util');
const whatsapp = require('../providers/whatsapp');
const instagram = require('../providers/instagram');
const leads = require('./leads');
const { notify } = require('./notify');
const { addEvent } = require('./timeline');

const SENDERS = { whatsapp: whatsapp.sendText, instagram: instagram.sendText };
const WA_WINDOW_MS = 24 * 3600 * 1000;

async function seen(key) {
  key = key.slice(0, 190);
  if (await db('inbound_dedup').where({ key }).first()) return true;
  try { await db('inbound_dedup').insert({ key, created_at: now() }); } catch (e) { return true; }
  return false;
}

async function upsertConversation(clientId, channel, externalId) {
  const ex = await db('conversations').where({ channel, external_id: String(externalId) }).first();
  if (ex) {
    if (ex.client_id !== clientId) await db('conversations').where({ id: ex.id }).update({ client_id: clientId });
    return { ...ex, client_id: clientId };
  }
  // Пока бот выключен, все диалоги ведут люди
  const bot = await getSetting('bot');
  const row = { client_id: clientId, channel, external_id: String(externalId), mode: bot.enabled ? 'bot' : 'human', unread: 0 };
  try { row.id = await insert('conversations', row); }
  catch (e) { return db('conversations').where({ channel, external_id: String(externalId) }).first(); }
  return row;
}

// Входящее сообщение. who: { phone } для WhatsApp, { instagramId, instagramUsername } для Instagram.
async function receive({ channel, externalConvId, externalMsgId, who = {}, name, text, attachments = [], sourceDetails = null, at = null }) {
  if (externalMsgId && (await seen(`${channel}:msg:${externalMsgId}`))) return null;
  const lead = await leads.intake({
    channel, phone: who.phone, instagramId: who.instagramId, instagramUsername: who.instagramUsername,
    name, sourceDetails, notifyRepeat: false
  });
  const conv = await upsertConversation(lead.clientId, channel, externalConvId);
  const t = at || now();
  const msg = {
    conversation_id: conv.id, client_id: lead.clientId, channel, direction: 'in', author_type: 'client',
    text: str(text, 8000), attachments: toJson(attachments.length ? attachments : null), external_id: externalMsgId || null, created_at: t
  };
  msg.id = await insert('messages', msg);
  await db('conversations').where({ id: conv.id }).update({ last_inbound_at: t, last_message_at: t, unread: db.raw('unread + 1') });

  // Менеджеру с этой заявкой — уведомление о новом сообщении (о новой заявке сообщает распределение)
  if (!lead.isNewDeal && lead.ownerId) {
    const c = await db('clients').where({ id: lead.clientId }).first('name');
    await notify([lead.ownerId], {
      type: 'message.new', title: `${c.name}: новое сообщение`, body: str(text, 140) || '📎 вложение',
      link: { clientId: lead.clientId, dealId: lead.dealId }
    });
  }
  publish('client.changed', { clientId: lead.clientId });
  publish('message.received', {
    message_id: msg.id, conversation_id: conv.id, client_id: lead.clientId, deal_id: lead.dealId, channel,
    text: msg.text, attachments, mode: conv.mode, is_new_lead: lead.isNewDeal
  });
  return { ...lead, conversationId: conv.id, messageId: msg.id };
}

// Своё сообщение, отправленное мимо CRM (например, из приложения Instagram), — сохраняем для истории
async function receiveEcho({ channel, externalConvId, externalMsgId, text, attachments = [] }) {
  if (externalMsgId && (await db('messages').where({ external_id: externalMsgId }).first())) return;
  const conv = await db('conversations').where({ channel, external_id: String(externalConvId) }).first();
  if (!conv) return;
  await insert('messages', {
    conversation_id: conv.id, client_id: conv.client_id, channel, direction: 'out', author_type: 'manager', text: str(text, 8000),
    attachments: toJson(attachments.length ? attachments : null), external_id: externalMsgId || null, status: 'sent', created_at: now()
  });
  publish('client.changed', { clientId: conv.client_id });
}

async function updateStatus(externalId, status) {
  if (!externalId) return;
  const order = ['sent', 'delivered', 'read'];
  const m = await db('messages').where({ external_id: externalId }).first();
  if (!m) return;
  // Статусы приходят не по порядку — понижать нельзя
  if (status !== 'failed' && order.indexOf(status) <= order.indexOf(m.status)) return;
  await db('messages').where({ id: m.id }).update({ status });
  publish('client.changed', { clientId: m.client_id });
}

// Можно ли писать свободным текстом: WhatsApp разрешает это 24 часа после последнего сообщения клиента
function windowOpen(conv) {
  if (conv.channel !== 'whatsapp') return true;
  return !!conv.last_inbound_at && Date.now() - new Date(conv.last_inbound_at).getTime() < WA_WINDOW_MS;
}

// Отправка от менеджера или бота. author: { type: 'manager'|'bot', userId }
async function send(conversationId, text, author) {
  text = str(text, 4000);
  if (!text) throw new HttpError(400, 'Пустое сообщение');
  const conv = await db('conversations').where({ id: conversationId }).first();
  if (!conv) throw new HttpError(404, 'Диалог не найден');
  const sender = SENDERS[conv.channel];
  if (!sender) throw new HttpError(400, 'В этот канал нельзя отправить сообщение из CRM');
  if (!windowOpen(conv)) {
    throw new HttpError(400, 'Прошло больше 24 часов с последнего сообщения клиента. WhatsApp разрешает писать первым только шаблонами — позвоните клиенту или дождитесь его сообщения.');
  }
  const t = now();
  const msg = {
    conversation_id: conv.id, client_id: conv.client_id, channel: conv.channel, direction: 'out', author_type: author.type,
    author_user_id: author.userId || null, text, attachments: null, status: 'sent', created_at: t
  };
  try {
    const r = await sender(conv.external_id, text);
    msg.external_id = r.externalId || null;
  } catch (e) {
    msg.status = 'failed';
    msg.id = await insert('messages', msg);
    publish('client.changed', { clientId: conv.client_id });
    throw new HttpError(502, 'Сообщение не отправлено: ' + e.message);
  }
  msg.id = await insert('messages', msg);
  await db('conversations').where({ id: conv.id }).update({ last_message_at: t, ...(author.type === 'manager' ? { unread: 0 } : {}) });
  const deal = await leads.openDeal(conv.client_id);
  if (author.type === 'manager') {
    if (deal) await leads.markFirstResponse(deal.id);
    // Менеджер ответил сам — диалог переходит от бота к человеку
    if (conv.mode === 'bot') await handoff(conv.id, 'Менеджер ответил клиенту', author.userId);
  }
  publish('client.changed', { clientId: conv.client_id });
  publish('message.sent', { message_id: msg.id, conversation_id: conv.id, client_id: conv.client_id, deal_id: deal ? deal.id : null, channel: conv.channel, author_type: author.type, text });
  return msg;
}

// Передача диалога от бота менеджеру (с причиной)
async function handoff(conversationId, reason, userId = null) {
  const conv = await db('conversations').where({ id: conversationId }).first();
  if (!conv) throw new HttpError(404, 'Диалог не найден');
  if (conv.mode === 'human') return conv;
  const t = now();
  await db('conversations').where({ id: conv.id }).update({ mode: 'human', handoff_reason: str(reason, 500) || null, handoff_at: t });
  const deal = await leads.openDeal(conv.client_id);
  await addEvent({ clientId: conv.client_id, dealId: deal ? deal.id : null, type: 'handoff', userId, payload: { reason, channel: conv.channel } });
  if (deal && deal.owner_id && deal.owner_id !== userId) {
    await notify([deal.owner_id], { type: 'conversation.handoff', title: 'Бот передал диалог', body: reason || 'Клиенту нужен менеджер', link: { clientId: conv.client_id, dealId: deal.id } });
  }
  publish('conversation.handoff', { conversation_id: conv.id, client_id: conv.client_id, reason });
  return db('conversations').where({ id: conv.id }).first();
}

async function markRead(clientId) {
  await db('conversations').where({ client_id: clientId }).where('unread', '>', 0).update({ unread: 0 });
}

module.exports = { receive, receiveEcho, updateStatus, send, handoff, markRead, windowOpen };
