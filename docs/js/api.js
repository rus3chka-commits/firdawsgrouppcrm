// Связь с Google Таблицей. Данные загружаются один раз и лежат в памяти: списки, поиск и отчёты считаются
// на месте (core.js), поэтому экраны открываются сразу. Изменения уходят в Apps Script, он проверяет права и пишет в таблицу.
import { API_URL } from './config.js';
import { emit } from './store.js';
import { demoRequest } from './demo.js';

const CRM = globalThis.CRM;
const LS = { url: 'crm_api_url', token: 'crm_token' };
const ls = {
  get(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } },
  set(k, v) { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch (e) { /* приватный режим */ } }
};

let token = ls.get(LS.token);
let demo = false;
let onUnauthorized = () => {};
export function setUnauthorizedHandler(fn) { onUnauthorized = fn; }

// ---------- адрес и вход ----------
export const apiUrl = () => API_URL || ls.get(LS.url);
export const isDemo = () => demo;
export const hasToken = () => demo || !!token;
export function setApiUrl(url) {
  url = String(url).trim();
  if (!/^https:\/\/script\.google\.com\/(a\/macros\/[^/]+|macros)\/s\/[\w-]+\/exec$/.test(url)) throw new Error('Ссылка должна начинаться с https://script.google.com/macros/s/ и заканчиваться на /exec');
  ls.set(LS.url, url);
}
export function startDemo() { demo = true; reset(); }

// Сам пароль браузер не отправляет: из него получается ключ (PBKDF2), который и проверяет Apps Script
export async function passwordKey(login, password) {
  if (String(password).length < 8) throw new Error('Пароль должен быть не короче 8 символов');
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('firdaws-crm:' + login.trim().toLowerCase()), iterations: 310000 }, base, 256);
  return Array.from(new Uint8Array(bits), (b) => b.toString(16).padStart(2, '0')).join('');
}
function setToken(t) { token = t; ls.set(LS.token, t); }
export async function login(name, password) {
  const r = await request({ action: 'login', body: { login: name, key: await passwordKey(name, password) } });
  if (r.status >= 400) throw new Error(r.error);
  setToken(r.data.token);
}
export async function setupAdmin({ code, name, login: l, password }) {
  const r = await request({ action: 'setup', body: { code, name, login: l, key: await passwordKey(l, password) } });
  if (r.status >= 400) throw new Error(r.error);
  setToken(r.data.token);
}
export async function logout() {
  if (demo) { demo = false; reset(); return; }
  const t = token;
  setToken('');
  reset();
  await request({ action: 'logout', token: t });
}

// ---------- запрос к Apps Script ----------
async function request(body) {
  if (demo) return demoRequest(body);
  let res;
  // text/plain — чтобы браузер не делал предварительный запрос, который Apps Script не понимает
  try { res = await fetch(apiUrl(), { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ token, ...body }), credentials: 'omit' }); }
  catch (e) { throw new Error('Нет связи с Google. Проверьте интернет.'); }
  try { return await res.json(); } catch (e) { throw new Error('Google не ответил. Обновите страницу и проверьте, сохранилось ли изменение.'); }
}
function check(res) {
  if (res.status < 400) return res;
  if (res.status === 401) { setToken(''); reset(); onUnauthorized(); }
  throw Object.assign(new Error(res.error || `Ошибка ${res.status}`), { status: res.status, existingClient: res.existingClient });
}

// ---------- данные в памяти ----------
let db = { rev: 0, tables: null, userId: null };
let features = {};
let epoch = 0; // после выхода ответы старых запросов не нужны
function reset() { db = { rev: 0, tables: null, userId: null }; epoch++; }
const local = { rows: (t) => [...((db.tables && db.tables[t]) || new Map()).values()] };

function applySync(res) {
  if (res.features) features = res.features;
  if (res.user_id) db.userId = res.user_id;
  const sync = res.sync;
  if (!sync || (sync.full && sync.rev < db.rev)) return;
  const first = !db.tables;
  const old = db.tables || {};
  const next = { ...old };
  const changed = {};
  for (const t of CRM.SYNCED) {
    const rows = sync.tables[t];
    if (!rows) continue;
    const prev = old[t] || new Map();
    const map = sync.full ? new Map() : new Map(prev);
    changed[t] = [];
    for (const r of rows) {
      const was = prev.get(r.id);
      if (was && was._rev > r._rev) { map.set(r.id, was); continue; }
      map.set(r.id, r);
      if (!was || was._rev !== r._rev) changed[t].push(r);
    }
    if (sync.full) for (const [id, r] of prev) if (!map.has(id)) changed[t].push(r);
    next[t] = map;
  }
  db.tables = next;
  db.rev = Math.max(db.rev, sync.rev);
  if (!first) announce(changed, old);
}

// Рассказать экранам, что изменилось (имена событий — как раньше присылал сервер)
function announce(ch, old) {
  const clients = new Set((ch.clients || []).map((c) => c.id));
  for (const t of ['messages', 'events', 'conversations']) for (const r of ch[t] || []) clients.add(r.client_id);
  for (const id of clients) emit('rt:client', { id });
  for (const d of ch.deals || []) emit('rt:deal', { id: d.id, client_id: d.client_id });
  if ((ch.tasks || []).length) emit('rt:task', {});
  for (const u of ch.users || []) emit('rt:user', { ...u });
  if (['stages', 'deal_fields', 'settings'].some((t) => (ch[t] || []).length)) emit('rt:pipeline', {});
  const known = old.notifications || new Map();
  const fresh = (ch.notifications || []).filter((n) => !n.read_at && !known.has(n.id));
  for (const n of fresh.slice(-3)) emit('rt:notification', n);
}

let syncing = null;
export function sync() {
  if (syncing) return syncing;
  const at = epoch;
  syncing = request({ action: 'sync', since: db.rev }).then((r) => { if (at === epoch) applySync(check(r)); }).finally(() => { syncing = null; });
  return syncing;
}

// ---------- интерфейс для экранов: те же адреса, что и раньше ----------
const REMOTE_GET = /^\/api\/(settings\/channels|media\/)/;
let pending = 0;
function saving(d) { pending += d; document.body.classList.toggle('saving', pending > 0); }

export async function api(method, url, body) {
  if (method === 'GET' && !REMOTE_GET.test(url)) {
    if (!db.tables) await sync();
    const user = local.rows('users').find((u) => u.id === db.userId);
    if (!user) throw Object.assign(new Error('Войдите в CRM'), { status: 401 });
    return CRM.handle(local, { features: () => features }, user, 'GET', url);
  }
  saving(1);
  const at = epoch;
  try {
    const r = await request({ action: 'api', method, path: url, body, since: db.rev });
    if (at === epoch && r.sync) applySync(r);
    if (r.data && r.data.token) setToken(r.data.token);
    return check(r).data;
  } finally { saving(-1); }
}

export const get = (url) => api('GET', url);
export const post = (url, body = {}) => api('POST', url, body);
export const patch = (url, body = {}) => api('PATCH', url, body);
export const put = (url, body = {}) => api('PUT', url, body);
export const del = (url) => api('DELETE', url);

// Заявки для CSV — из данных в памяти
export function exportDeals(filters, fmt) {
  return CRM.exportRows(local, local.rows('users').find((u) => u.id === db.userId), filters, fmt);
}

export function qs(params) {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) if (v !== '' && v != null) s.set(k, v);
  const str = s.toString();
  return str ? '?' + str : '';
}
