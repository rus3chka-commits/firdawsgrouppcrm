// Лента событий клиента. Звонки и сообщения лежат в своих таблицах
// и подмешиваются в ленту при чтении, чтобы ничего не дублировать.
const { db, insert } = require('../db');
const { publish } = require('../lib/bus');
const { now, toJson, parseJson } = require('../lib/util');

async function addEvent({ clientId, dealId = null, type, userId = null, payload = {} }, trx = db) {
  const row = { client_id: clientId, deal_id: dealId, type, user_id: userId, payload: toJson(payload), created_at: now() };
  row.id = await insert('events', row, trx);
  publish('client.changed', { clientId });
  return row;
}

async function getTimeline(clientId, { limit = 300 } = {}) {
  const [events, messages, calls] = await Promise.all([
    db('events').where({ client_id: clientId }).orderBy('id', 'desc').limit(limit),
    db('messages').where({ client_id: clientId }).orderBy('id', 'desc').limit(limit),
    db('calls').where({ client_id: clientId }).orderBy('id', 'desc').limit(limit)
  ]);
  const items = [
    ...events.map((e) => ({ kind: 'event', id: e.id, type: e.type, deal_id: e.deal_id, user_id: e.user_id, payload: parseJson(e.payload, {}), at: e.created_at })),
    ...messages.map((m) => ({
      kind: 'message', id: m.id, channel: m.channel, direction: m.direction, author_type: m.author_type, user_id: m.author_user_id,
      text: m.text, attachments: parseJson(m.attachments, []), status: m.status, conversation_id: m.conversation_id, at: m.created_at
    })),
    ...calls.map((c) => ({
      kind: 'call', id: c.id, channel: c.channel, direction: c.direction, status: c.status, duration: c.duration, user_id: c.user_id,
      has_recording: !!c.recording_ref, result: c.result, comment: c.comment, deal_id: c.deal_id, at: c.started_at || c.created_at
    }))
  ];
  items.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return items.slice(0, limit);
}

module.exports = { addEvent, getTimeline };
