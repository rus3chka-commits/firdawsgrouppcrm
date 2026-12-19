// Связь CRM с Google: таблица, приём сообщений (doPost), ответы клиентам через Meta, фоновые задачи.
// Работает внутри Google Apps Script, привязанного к таблице. Логика CRM — в docs/js/core.js,
// файл google/Code.gs собирается из двух: npm run build:google
/* global CRM, SpreadsheetApp, PropertiesService, CacheService, LockService, UrlFetchApp, Utilities, ContentService, HtmlService, ScriptApp */

const OVERVIEW_SHEET = 'Обзор заявок';
const QUEUE_SHEET = 'Не обработано';
const KEYS = [
  // [имя, подпись, канал, секрет?]
  ['WA_PHONE_ID', 'ID номера (Phone number ID)', 'whatsapp', false],
  ['WA_TOKEN', 'Токен доступа', 'whatsapp', true],
  ['IG_PAGE_ID', 'ID страницы Facebook', 'instagram', false],
  ['IG_TOKEN', 'Токен страницы', 'instagram', true]
];

const props = () => PropertiesService.getScriptProperties();
const cache = () => CacheService.getScriptCache();
const prop = (k) => props().getProperty(k) || '';

// ---------- меню в таблице ----------
function onOpen() {
  SpreadsheetApp.getUi().createMenu('CRM')
    .addItem('1. Подготовить таблицу', 'setup')
    .addItem('2. Код администратора', 'adminCode')
    .addItem('Обновить «Обзор заявок»', 'refreshOverview')
    .addToUi();
}

// Создаёт листы, воронку и расписание. Можно запускать повторно: данные не трогает.
function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  props().setProperty('SHEET_ID', ss.getId());
  if (!prop('HOOK_KEY')) props().setProperty('HOOK_KEY', randomHex());
  if (!prop('SITE_KEY')) props().setProperty('SITE_KEY', randomHex());
  withStore((s) => CRM.ensureDefaults(s));
  for (const t of CRM.TABLES) {
    const sh = sheetOf(t);
    if (t === 'sessions' || t === 'notifications') sh.hideSheet();
  }
  if (!ScriptApp.getProjectTriggers().some((t) => t.getHandlerFunction() === 'cron')) {
    ScriptApp.newTrigger('cron').timeBased().everyMinutes(5).create();
  }
  refreshOverview();
  adminCode();
}

// Одноразовый код: с ним на сайте CRM создают администратора или возвращают доступ, если забыли пароль
function adminCode() {
  const code = randomHex().slice(0, 12).toUpperCase();
  props().setProperty('SETUP_CODE', sha256(code));
  SpreadsheetApp.getUi().alert('Код администратора', code + '\n\nВведите его на странице CRM: «Впервые здесь? Создать администратора». Код действует один раз.', SpreadsheetApp.getUi().ButtonSet.OK);
}

// ---------- мелочи ----------
const hex = (bytes) => bytes.map((b) => ((b + 256) % 256).toString(16).padStart(2, '0')).join('');
const sha256 = (text) => hex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8));
const randomHex = () => sha256(Utilities.getUuid() + Utilities.getUuid()).slice(0, 40);

// ---------- таблица ----------
let book = null;
function getBook() {
  if (!book) book = prop('SHEET_ID') ? SpreadsheetApp.openById(prop('SHEET_ID')) : SpreadsheetApp.getActiveSpreadsheet();
  return book;
}

const REV = 'rev';
const titlesOf = (t) => Object.values(CRM.SCHEMA[t].cols).map((c) => c[1]).concat(REV);
const heads = {};

function sheetOf(t) {
  const ss = getBook();
  const titles = titlesOf(t);
  let sh = ss.getSheetByName(CRM.SCHEMA[t].sheet);
  if (!sh) {
    sh = ss.insertSheet(CRM.SCHEMA[t].sheet);
    sh.getRange(1, 1, 1, titles.length).setNumberFormat('@').setValues([titles]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

// Колонки ищем по заголовкам: их можно переставлять и добавлять свои справа, но не переименовывать
function headOf(t, sh) {
  if (heads[t]) return heads[t];
  const row = sh.getLastColumn() ? sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String) : [];
  const pos = {};
  let width = 0;
  for (const title of titlesOf(t)) {
    const i = row.indexOf(title);
    if (i < 0) throw new Error('В листе «' + CRM.SCHEMA[t].sheet + '» нет колонки «' + title + '». Верните её заголовок.');
    pos[title] = i;
    width = Math.max(width, i + 1);
  }
  return (heads[t] = { pos, width });
}

function decode(type, v) {
  if (v === '' || v == null) return type === 'l' ? [] : null;
  if (v instanceof Date) return v.toISOString();
  if (type === 'n') { const n = Number(v); return isNaN(n) ? null : n; }
  if (type === 'b') return v === true || /^(true|1|да|истина)$/i.test(String(v).trim());
  const s = String(v).replace(/^\u200B/, '');
  if (type === 'j') { try { return JSON.parse(s); } catch (e) { return null; } }
  if (type === 'l') return s.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);
  return s;
}
// Текст клиента может начинаться с «=»: невидимый символ впереди не даёт таблице выполнить его как формулу
function encode(type, v) {
  if (v == null) return '';
  let s = type === 'j' ? JSON.stringify(v) : type === 'l' ? v.join(', ') : type === 'b' ? (v ? 'да' : 'нет') : String(v);
  if (type !== 'n' && /^[=']/.test(s)) s = '\u200B' + s;
  return s.slice(0, 49000);
}

function loadTable(t) {
  const sh = sheetOf(t);
  const last = sh.getLastRow();
  const { pos, width } = headOf(t, sh);
  if (last < 2) return [];
  const cols = Object.entries(CRM.SCHEMA[t].cols);
  const out = [];
  sh.getRange(2, 1, last - 1, width).getValues().forEach((cells, i) => {
    const row = {};
    for (const [key, [type, title]] of cols) row[key] = decode(type, cells[pos[title]]);
    if (!row.id) return;
    if (t === 'clients') row.phones = row.phones.map((p) => CRM.normalizePhone(p) || p);
    row._rev = Number(cells[pos[REV]]) || 0;
    row._row = i + 2;
    out.push(row);
  });
  return out;
}

function encodeRow(t, row, head, base) {
  const cells = base || new Array(head.width).fill('');
  for (const [key, [type, title]] of Object.entries(CRM.SCHEMA[t].cols)) cells[head.pos[title]] = encode(type, row[key]);
  cells[head.pos[REV]] = String(row._rev || 0);
  return cells;
}

function writeTable(t, s) {
  const sh = sheetOf(t);
  const head = headOf(t, sh);
  for (const row of s.updated[t] || []) {
    const range = sh.getRange(row._row, 1, 1, head.width);
    range.setNumberFormat('@').setValues([encodeRow(t, row, head, range.getValues()[0])]);
  }
  const add = s.inserted[t] || [];
  if (add.length) {
    const start = sh.getLastRow() + 1;
    const missing = start + add.length - 1 - sh.getMaxRows();
    if (missing > 0) sh.insertRowsAfter(sh.getMaxRows(), missing + 200);
    sh.getRange(start, 1, add.length, head.width).setNumberFormat('@').setValues(add.map((r) => encodeRow(t, r, head)));
  }
  for (const row of (s.removed[t] || []).slice().sort((a, b) => b._row - a._row)) {
    // Google не даёт удалить последнюю незакреплённую строку листа
    if (sh.getMaxRows() <= 2) sh.insertRowAfter(sh.getMaxRows());
    sh.deleteRow(row._row);
  }
}

// ---------- версия данных ----------
// rev растёт с каждым изменением; браузеры по нему понимают, нужно ли что-то догружать
function readMeta() {
  const raw = cache().get('meta') || prop('META');
  return raw ? JSON.parse(raw) : { rev: 0, full_rev: 0, access_rev: 0, table_rev: {}, seq: {}, next_sla: null };
}
function writeMeta(meta) {
  const raw = JSON.stringify(meta);
  props().setProperty('META', raw);
  cache().put('meta', raw, 21600);
}

// Выполнить fn с правом записи. Все изменения пишутся разом в конце; при ошибке — ничего (кроме e.commit).
function withStore(fn, done) {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const before = prop('META');
    const s = new CRM.Store(loadTable, before ? JSON.parse(before) : null);
    let result, error = null;
    try { result = fn(s); } catch (e) { if (!e.commit) throw e; error = e; }
    const touched = s.finish();
    // Счётчики номеров сохраняем до записи строк: после сбоя номера не повторятся
    if (touched.length && before) props().setProperty('META', JSON.stringify(Object.assign(JSON.parse(before), { seq: s.meta.seq })));
    for (const t of touched) writeTable(t, s);
    if (touched.length) SpreadsheetApp.flush();
    if (touched.length || JSON.stringify(s.meta) !== before) writeMeta(s.meta);
    if (done) done(s);
    if (error) throw error;
    return result;
  } finally { lock.releaseLock(); }
}

// Правка руками прямо в таблице: помечаем строки, чтобы открытые CRM увидели изменение
function onEdit(e) {
  const sh = e.range.getSheet();
  const t = CRM.TABLES.find((x) => CRM.SCHEMA[x].sheet === sh.getName());
  if (!t || t === 'sessions') return;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return;
  try {
    const head = headOf(t, sh);
    const meta = JSON.parse(prop('META') || 'null');
    if (!meta) return;
    meta.rev++;
    meta.table_rev[t] = meta.access_rev = meta.rev;
    const from = Math.max(2, e.range.getRow()), to = Math.min(e.range.getLastRow(), sh.getLastRow());
    const idCol = head.pos.ID === undefined ? head.pos['Хэш'] : head.pos.ID;
    for (let r = from; r <= to; r++) {
      const id = sh.getRange(r, idCol + 1);
      if (id.getValue() === '') { meta.seq[t] = (meta.seq[t] || 0) + 1; id.setNumberFormat('@').setValue(String(meta.seq[t])); }
      sh.getRange(r, head.pos[REV] + 1).setNumberFormat('@').setValue(String(meta.rev));
    }
    SpreadsheetApp.flush();
    writeMeta(meta);
  } finally { lock.releaseLock(); }
}

// ---------- Meta: WhatsApp и Instagram ----------
function graph(method, path, token, body) {
  const version = prop('GRAPH_VERSION') || 'v25.0';
  const res = UrlFetchApp.fetch('https://graph.facebook.com/' + version + '/' + path, {
    method, headers: { Authorization: 'Bearer ' + token }, contentType: 'application/json', payload: body ? JSON.stringify(body) : undefined, muteHttpExceptions: true
  });
  let data = {};
  try { data = JSON.parse(res.getContentText()); } catch (e) { /* не JSON */ }
  if (res.getResponseCode() >= 400 || data.error) throw new Error((data.error && data.error.message) || 'Meta: ошибка ' + res.getResponseCode());
  return data;
}
const waReady = () => !!(prop('WA_PHONE_ID') && prop('WA_TOKEN'));
const igReady = () => !!(prop('IG_PAGE_ID') && prop('IG_TOKEN'));

// Всё, что логике CRM нужно от внешнего мира
const ctx = {
  sha256,
  random: randomHex,
  features: () => ({ whatsapp: waReady(), instagram: igReady() }),
  limit(name) { if (Number(cache().get('fail:' + name) || 0) >= 10) throw CRM.HttpError(429, 'Слишком много попыток. Подождите 15 минут.'); },
  fail(name) { cache().put('fail:' + name, String(Number(cache().get('fail:' + name) || 0) + 1), 900); },
  checkSetupCode: (code) => !!prop('SETUP_CODE') && sha256(code.toUpperCase()) === prop('SETUP_CODE'),
  clearSetupCode: () => props().deleteProperty('SETUP_CODE'),
  ownIds: () => [prop('IG_PAGE_ID'), prop('IG_ACCOUNT_ID')].filter(Boolean),
  igProfile(id) {
    if (!igReady()) return null;
    try { return graph('get', id + '?fields=name,username', prop('IG_TOKEN')); } catch (e) { return null; }
  },
  send(channel, to, text) {
    if (channel === 'whatsapp') {
      if (!waReady()) throw new Error('WhatsApp не подключён (Настройки → Каналы)');
      // Обычный получатель — номер; у клиентов без номера Meta даёт собственный ID
      const who = /^\d+$/.test(to) ? { to } : { recipient: to };
      const r = graph('post', prop('WA_PHONE_ID') + '/messages', prop('WA_TOKEN'), Object.assign({ messaging_product: 'whatsapp', recipient_type: 'individual', type: 'text', text: { preview_url: true, body: text } }, who));
      return r.messages && r.messages[0] && r.messages[0].id;
    }
    if (!igReady()) throw new Error('Instagram не подключён (Настройки → Каналы)');
    return graph('post', prop('IG_PAGE_ID') + '/messages', prop('IG_TOKEN'), { recipient: { id: to }, messaging_type: 'RESPONSE', message: { text } }).message_id;
  },
  media(id) {
    const info = graph('get', encodeURIComponent(id), prop('WA_TOKEN'));
    if (info.file_size > 20e6) throw CRM.HttpError(413, 'Файл слишком большой. Откройте его в WhatsApp.');
    const res = UrlFetchApp.fetch(info.url, { headers: { Authorization: 'Bearer ' + prop('WA_TOKEN') }, muteHttpExceptions: true });
    if (res.getResponseCode() >= 400) throw CRM.HttpError(502, 'WhatsApp не отдал файл: возможно, он устарел');
    return { mime: info.mime_type, data: Utilities.base64Encode(res.getContent()) };
  },
  channels: () => ({
    hook_key: prop('HOOK_KEY'), site_key: prop('SITE_KEY'), whatsapp: waReady(), instagram: igReady(), last_hook: prop('LAST_HOOK'),
    keys: KEYS.map(([key, label, channel, secret]) => { const v = prop(key); return { key, label, channel, secret, set: !!v, value: secret ? (v ? '…' + v.slice(-4) : '') : v }; })
  }),
  // Сохраняет ключи, только если Meta их приняла
  saveChannels(b) {
    const values = b.values || {};
    const next = (k) => (values[k] !== undefined ? String(values[k] || '').trim() : prop(k));
    for (const k of Object.keys(values)) if (!KEYS.some((x) => x[0] === k)) throw CRM.HttpError(400, 'Неизвестный ключ ' + k);
    let info = '';
    const check = (fn) => { try { return fn(); } catch (e) { throw CRM.HttpError(400, 'Meta не приняла ключи: ' + e.message); } };
    if (b.channel === 'whatsapp' && next('WA_PHONE_ID') && next('WA_TOKEN')) {
      const r = check(() => graph('get', encodeURIComponent(next('WA_PHONE_ID')) + '?fields=display_phone_number,verified_name', next('WA_TOKEN')));
      info = 'Номер ' + r.display_phone_number + (r.verified_name ? ' · ' + r.verified_name : '');
    }
    if (b.channel === 'instagram' && next('IG_PAGE_ID') && next('IG_TOKEN')) {
      const page = encodeURIComponent(next('IG_PAGE_ID'));
      const r = check(() => graph('get', page + '?fields=name,instagram_business_account', next('IG_TOKEN')));
      if (!r.instagram_business_account) throw CRM.HttpError(400, 'К странице «' + r.name + '» не привязан профессиональный аккаунт Instagram');
      check(() => graph('post', page + '/subscribed_apps?subscribed_fields=messages', next('IG_TOKEN')));
      props().setProperty('IG_ACCOUNT_ID', r.instagram_business_account.id);
      if (!prop('IG_SINCE')) props().setProperty('IG_SINCE', new Date().toISOString());
      info = 'Страница ' + r.name;
    }
    for (const [k, v] of Object.entries(values)) if (v === null || v === '') props().deleteProperty(k); else props().setProperty(k, String(v).trim());
    return { info, channels: ctx.channels() };
  }
};

// Запасной путь для Instagram: раз в 5 минут забираем новые сообщения сами, если webhook не дошёл
function pollInstagram() {
  if (!igReady() || !prop('IG_ACCOUNT_ID')) return;
  const own = ctx.ownIds();
  const since = prop('IG_SINCE');
  const started = new Date(Date.now() - 60000).toISOString();
  const r = graph('get', prop('IG_PAGE_ID') + '/conversations?platform=instagram&limit=20&fields=' + encodeURIComponent('updated_time,messages.limit(15){id,created_time,from,to,message}'), prop('IG_TOKEN'));
  const list = [];
  for (const c of r.data || []) {
    for (const m of (c.messages && c.messages.data) || []) {
      const at = new Date(m.created_time).toISOString();
      if (at < since || !m.from) continue;
      const echo = own.includes(String(m.from.id));
      const other = echo ? m.to && m.to.data && m.to.data[0] : m.from;
      if (other) list.push({ channel: 'instagram', echo, externalConvId: String(other.id), externalId: m.id, text: m.message || '', attachments: [], at, instagramUsername: other.username });
    }
  }
  list.sort((a, b) => (a.at < b.at ? -1 : 1));
  if (list.length) withStore((s) => { for (const m of list) CRM.handleInstagram(s, ctx, m); });
  props().setProperty('IG_SINCE', started);
}

// ---------- запросы ----------
const json = (data) => ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);

// Meta проверяет адрес webhook GET-запросом и ждёт в ответ hub.challenge
function doGet(e) {
  const p = e.parameter || {};
  if (p['hub.mode'] === 'subscribe') {
    const key = prop('HOOK_KEY');
    return ContentService.createTextOutput(key && p['hub.verify_token'] === key ? p['hub.challenge'] : 'Неверный verify token');
  }
  return ContentService.createTextOutput('CRM работает. Откройте её по адресу на GitHub Pages.');
}

function doPost(e) {
  const p = e.parameter || {};
  const raw = (e.postData && e.postData.contents) || '';
  if (p.hook !== undefined) return hook(p.hook, raw);
  if (p.site !== undefined) return site(p, raw);
  try { return json(api(JSON.parse(raw))); } catch (err) {
    if (!err.status) console.error(err.stack || err);
    return json({ status: err.status || 500, error: err.status ? err.message : 'Ошибка Google: ' + err.message, existingClient: err.existingClient });
  }
}

// Webhook Meta. Apps Script не показывает заголовки, поэтому подпись Meta проверить нельзя:
// запрос принимается только с секретным ключом в адресе.
function hook(key, raw) {
  if (prop('HOOK_KEY') && key === prop('HOOK_KEY')) {
    try {
      const body = JSON.parse(raw);
      withStore((s) => CRM.handleMeta(s, ctx, body));
      props().setProperty('LAST_HOOK', new Date().toISOString());
    } catch (err) { queue(raw, err); }
  }
  return HtmlService.createHtmlOutput('ok');
}

// Сообщение не записалось (таблица занята, сбой Google) — откладываем, cron попробует ещё раз
function queue(raw, err) {
  console.error(err.stack || err);
  const ss = getBook();
  const sh = ss.getSheetByName(QUEUE_SHEET) || ss.insertSheet(QUEUE_SHEET);
  sh.appendRow([new Date().toISOString(), 0, String(err.message || err).slice(0, 500), raw.slice(0, 49000)]);
}
function retryQueue() {
  const sh = getBook().getSheetByName(QUEUE_SHEET);
  if (!sh || !sh.getLastRow()) return;
  const rows = sh.getRange(1, 1, sh.getLastRow(), 4).getValues();
  for (let i = rows.length - 1; i >= 0; i--) {
    if (Number(rows[i][1]) >= 5) continue;
    try {
      withStore((s) => CRM.handleMeta(s, ctx, JSON.parse(rows[i][3])));
      if (sh.getMaxRows() <= 1) sh.insertRowAfter(1);
      sh.deleteRow(i + 1);
    } catch (err) { sh.getRange(i + 1, 2, 1, 2).setValues([[Number(rows[i][1]) + 1, String(err.message || err).slice(0, 500)]]); }
  }
}

// Форма на сайте: JSON или обычная отправка формы
function site(p, raw) {
  if (!prop('SITE_KEY') || p.site !== prop('SITE_KEY')) return json({ status: 401, error: 'Неверный ключ' });
  let body = p;
  try { body = Object.assign({}, p, JSON.parse(raw)); } catch (e) { /* обычная форма: поля уже в p */ }
  try { return json(withStore((s) => CRM.siteLead(s, body))); } catch (err) { return json({ status: err.status || 500, error: err.message }); }
}

// Запросы интерфейса. Вместе с ответом уходят изменения данных после версии req.since.
function api(req) {
  if (!prop('META')) throw CRM.HttpError(503, 'Таблица ещё не подготовлена: в Google Таблице откройте меню «CRM» → «Подготовить таблицу».');
  if (req.action === 'login') return { status: 200, data: withStore((s) => CRM.login(s, ctx, req.body || {})) };
  if (req.action === 'setup') return { status: 200, data: withStore((s) => CRM.setupAdmin(s, ctx, req.body || {})) };
  if (req.action === 'logout') { withStore((s) => CRM.closeSession(s, ctx, req.token)); return { status: 200, data: { ok: true } }; }

  const since = Number(req.since) || 0;
  const write = req.action === 'api' && req.method !== 'GET';
  let data = null, error = null, userId = null;
  const auth = (s) => {
    const u = CRM.userByToken(s, ctx, req.token);
    if (!u) throw CRM.HttpError(401, 'Сессия завершилась. Войдите снова.');
    userId = u.id;
    return u;
  };

  // Частый случай: ничего не изменилось — отвечаем, не открывая таблицу
  let meta = readMeta();
  const seenKey = 'seen:' + sha256(String(req.token));
  const slaDue = meta.next_sla && meta.next_sla < new Date().toISOString();
  if (req.action === 'sync' && !slaDue && since === meta.rev && cache().get(seenKey) === String(meta.rev)) {
    return { status: 200, sync: { rev: meta.rev, full: false, tables: {} }, features: ctx.features() };
  }
  if (slaDue) withStore((s) => CRM.checkSla(s));
  let written = null;
  if (write) {
    try { data = withStore((s) => CRM.handle(s, ctx, auth(s), req.method, req.path, req.body), (s) => { written = s; }); } catch (e) {
      if (!e.commit) throw e;
      error = e;
    }
  }
  // После записи прочитанные таблицы уже в памяти — второй раз их не читаем
  meta = written ? written.meta : readMeta();
  const s = written || new CRM.Store(loadTable, meta);
  // Смена пароля закрывает старую сессию, поэтому после записи сотрудника берём по id
  const user = userId ? s.rows('users').find((u) => u.id === userId) : auth(s);
  if (req.action === 'api' && !write) data = CRM.handle(s, ctx, user, req.method, req.path, null);
  const out = { status: error ? error.status : 200, data, error: error ? error.message : undefined, user_id: user.id, features: ctx.features() };
  if (req.action === 'sync' || write) {
    out.sync = CRM.sync(s, user, since, meta);
    cache().put(seenKey, String(meta.rev), 21600);
  }
  return out;
}

// ---------- расписание: каждые 5 минут ----------
function cron() {
  const step = (name, fn) => { try { fn(); } catch (e) { console.error(name + ': ' + (e.stack || e)); } };
  step('Повтор необработанных', retryQueue);
  step('Instagram', pollInstagram);
  step('Время на приём заявок', () => { const m = readMeta(); if (m.next_sla && m.next_sla < new Date().toISOString()) withStore((s) => CRM.checkSla(s)); });
  step('Старые уведомления', trimNotifications);
  step('Обзор заявок', () => { if (String(readMeta().rev) !== prop('OVERVIEW_REV')) refreshOverview(); });
}

function trimNotifications() {
  const sh = sheetOf('notifications');
  if (sh.getLastRow() < 4000) return;
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try { sh.deleteRows(2, 2000); SpreadsheetApp.flush(); } finally { lock.releaseLock(); }
}

// Лист «Обзор заявок»: те же заявки с именами и датами, удобно читать и печатать. Правки в нём не сохраняются.
function refreshOverview() {
  const meta = readMeta();
  const s = new CRM.Store(loadTable, meta);
  const tz = getBook().getSpreadsheetTimeZone();
  const rows = CRM.exportRows(s, { id: 0, role: 'admin' }, {}, (iso) => Utilities.formatDate(new Date(iso), tz, 'dd.MM.yyyy HH:mm'))
    .map((r) => r.map((v) => encode('s', v)));
  const ss = getBook();
  const sh = ss.getSheetByName(OVERVIEW_SHEET) || ss.insertSheet(OVERVIEW_SHEET, 0);
  sh.clearContents();
  const missing = rows.length - sh.getMaxRows();
  if (missing > 0) sh.insertRowsAfter(sh.getMaxRows(), missing + 100);
  const wide = rows[0].length - sh.getMaxColumns();
  if (wide > 0) sh.insertColumnsAfter(sh.getMaxColumns(), wide);
  sh.getRange(1, 1, rows.length, rows[0].length).setNumberFormat('@').setValues(rows);
  sh.getRange(1, 1, 1, rows[0].length).setFontWeight('bold');
  sh.setFrozenRows(1);
  props().setProperty('OVERVIEW_REV', String(meta.rev));
}
