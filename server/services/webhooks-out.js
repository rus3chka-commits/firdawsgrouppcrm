// Исходящие webhook: внешние сервисы (будущий чат-бот) подписываются на события CRM.
// Тело подписывается секретом подписки: заголовок X-CRM-Signature: sha256=<HMAC тела>.
const crypto = require('crypto');
const config = require('../config');
const bus = require('../lib/bus');
const { db, insert } = require('../db');
const { parseJson, toJson, now, str, HttpError } = require('../lib/util');

// Наружу уходят только эти события; внутренние (обновление экранов и т. п.) — нет
const PUBLIC_EVENTS = ['message.received', 'message.sent', 'lead.created', 'lead.status_changed', 'lead.assigned', 'call.completed', 'conversation.handoff'];
const RETRY_DELAYS = [2000, 10000, 60000];

let fetchImpl = (...a) => fetch(...a);
function setFetch(fn) { fetchImpl = fn; }

function validUrl(u) {
  try {
    const url = new URL(u);
    return url.protocol === 'https:' || (!config.isProd && url.protocol === 'http:');
  } catch (e) { return false; }
}

function sign(secret, body) {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex');
}

async function deliver(sub, event, body, attempt = 0) {
  let status;
  try {
    const res = await fetchImpl(sub.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CRM-Event': event, 'X-CRM-Signature': sign(sub.secret, body) },
      body,
      signal: AbortSignal.timeout(10000)
    });
    status = res.ok ? `ok ${res.status}` : `ошибка ${res.status}`;
    if (!res.ok && res.status >= 500) throw new Error(status);
  } catch (e) {
    status = status || 'нет связи: ' + e.message;
    if (attempt < RETRY_DELAYS.length) {
      setTimeout(() => deliver(sub, event, body, attempt + 1), RETRY_DELAYS[attempt]).unref();
    }
  }
  await db('webhook_subscriptions').where({ id: sub.id }).update({ last_status: `${now()} ${event}: ${status}`.slice(0, 64) }).catch(() => {});
}

async function dispatch(event, data) {
  if (!PUBLIC_EVENTS.includes(event)) return;
  const subs = await db('webhook_subscriptions').where({ active: true });
  const body = JSON.stringify({ event, data, sent_at: now() });
  for (const sub of subs) {
    const events = parseJson(sub.events, []);
    if (events.includes('*') || events.includes(event)) deliver(sub, event, body);
  }
}

bus.onAny((event, data) => dispatch(event, data));

// ---------- управление подписками (API бота и настройки админа) ----------
async function listSubscriptions() {
  const rows = await db('webhook_subscriptions').orderBy('id');
  return rows.map((s) => ({ id: s.id, url: s.url, events: parseJson(s.events, []), active: !!s.active, last_status: s.last_status }));
}

// Секрет для проверки подписи возвращается один раз — при создании
async function createSubscription(body) {
  const url = str(body.url, 500);
  if (!validUrl(url)) throw new HttpError(400, 'Нужен адрес https://');
  const events = [].concat(body.events || ['*']).filter((e) => e === '*' || PUBLIC_EVENTS.includes(e));
  if (!events.length) throw new HttpError(400, 'Укажите события: ' + PUBLIC_EVENTS.join(', '));
  const secret = crypto.randomBytes(24).toString('base64url');
  const id = await insert('webhook_subscriptions', { url, events: toJson(events), secret, active: true, created_at: now() });
  return { subscription: { id, url, events, active: true }, secret };
}

async function deleteSubscription(id) {
  const n = await db('webhook_subscriptions').where({ id: Number(id) }).del();
  if (!n) throw new HttpError(404, 'Подписка не найдена');
}

module.exports = { PUBLIC_EVENTS, validUrl, sign, setFetch, listSubscriptions, createSubscription, deleteSubscription };
