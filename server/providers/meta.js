// Общее для официальных API Meta (WhatsApp Cloud API и Instagram Messaging API):
// подтверждение webhook, проверка подписи X-Hub-Signature-256 и запросы к Graph API.
const crypto = require('crypto');
const config = require('../config');

let fetchImpl = (...a) => fetch(...a);
// Для тестов: подменить HTTP-клиент
function setFetch(fn) { fetchImpl = fn; }

// GET-запрос Meta при подключении webhook: вернуть hub.challenge, если токен совпал
function verifyChallenge(query, expectedToken) {
  if (!expectedToken) return null;
  if (query['hub.mode'] === 'subscribe' && query['hub.verify_token'] === expectedToken) return String(query['hub.challenge'] || '');
  return null;
}

// Подпись тела запроса: sha256=HMAC(App Secret, сырое тело)
function verifySignature(req) {
  const secret = config.meta.appSecret;
  const header = req.get('X-Hub-Signature-256') || '';
  if (!secret || !req.rawBody || !header.startsWith('sha256=')) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(req.rawBody).digest('hex');
  const a = Buffer.from(header);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function graph(method, path, { token, body, query } = {}) {
  const url = new URL(`https://graph.facebook.com/${config.meta.graphVersion}/${path.replace(/^\//, '')}`);
  for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, v);
  const res = await fetchImpl(url.toString(), {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    const err = new Error((data.error && data.error.message) || `Graph API: ошибка ${res.status}`);
    err.code = data.error && data.error.code;
    throw err;
  }
  return data;
}

// Скачать файл по ссылке Graph API (медиа WhatsApp требует токен)
async function download(url, token) {
  const res = await fetchImpl(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Не удалось получить файл: ${res.status}`);
  return res;
}

module.exports = { verifyChallenge, verifySignature, graph, download, setFetch };
