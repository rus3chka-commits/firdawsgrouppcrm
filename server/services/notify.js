// Уведомления сотрудникам: запись в базу и мгновенная доставка через SSE
const { db, insert } = require('../db');
const { publish } = require('../lib/bus');
const { now, toJson, parseJson } = require('../lib/util');

function serialize(n) {
  return { id: n.id, type: n.type, title: n.title, body: n.body || '', link: parseJson(n.link, null), read_at: n.read_at, created_at: n.created_at };
}

async function notify(userIds, { type, title, body = '', link = null, sound = true }) {
  const ids = [...new Set(userIds.filter(Boolean))];
  for (const userId of ids) {
    const row = { user_id: userId, type, title, body, link: toJson(link), read_at: null, created_at: now() };
    row.id = await insert('notifications', row);
    publish('notification', { userId, notification: { ...serialize(row), sound } });
  }
}

async function rolesUserIds(roles) {
  const rows = await db('users').whereIn('role', roles).where({ active: true }).select('id');
  return rows.map((r) => r.id);
}

module.exports = { notify, rolesUserIds, serialize };
