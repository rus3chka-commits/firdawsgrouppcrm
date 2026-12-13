// Ключи каналов (WhatsApp, Instagram, АТС, сайт), которые админ вводит в CRM: «Настройки → Каналы».
// Хранятся в таблице settings в зашифрованном виде (AES-256-GCM). Ключ шифрования — CRM_SECRET_KEY из .env,
// а если его нет — файл data/.channel-key рядом с базой (создаётся сам, в резервные копии базы не попадает).
// Значение из CRM важнее значения из .env. Очистка поля возвращает значение из .env.
// Секреты наружу не отдаются: только «задан / не задан» и последние 4 символа.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const config = require('../config');
const { getSetting, setSetting } = require('../lib/settings');
const { HttpError } = require('../lib/util');

const SETTING = 'channel_keys';
const digits = /^\d{5,25}$/;
const token = /^\S{4,4096}$/;

// path — где значение лежит в config; group — к какому каналу относится
const FIELDS = [
  { key: 'TELEPHONY_PROVIDER', group: 'telephony', path: 'telephony.provider', label: 'Телефония', options: ['manual', 'beeline', 'pbx', 'zadarma', 'mock'] },
  { key: 'BEELINE_API_URL', group: 'beeline', path: 'telephony.beeline.apiUrl', label: 'Адрес АТС (из кабинета Билайна)', pattern: /^https:\/\/\S+$/, hint: 'вида https://<домен>.ats.beeline.kg/crmapi/v1' },
  { key: 'BEELINE_API_TOKEN', group: 'beeline', path: 'telephony.beeline.apiToken', label: 'Ключ для авторизации в АТС', secret: true, pattern: token },
  { key: 'BEELINE_CRM_TOKEN', group: 'beeline', path: 'telephony.beeline.crmToken', label: 'Ключ для авторизации в CRM', secret: true, pattern: token, generate: true },
  { key: 'PBX_WEBHOOK_SECRET', group: 'pbx', path: 'telephony.pbx.secret', label: 'Ключ АТС (X-Api-Key)', secret: true, pattern: token, generate: true },
  { key: 'META_GRAPH_VERSION', group: 'meta', path: 'meta.graphVersion', label: 'Версия Graph API Meta', pattern: /^v\d{2}\.0$/, hint: 'например v25.0 — как в примерах кода в кабинете Meta' },
  { key: 'META_APP_SECRET', group: 'meta', path: 'meta.appSecret', label: 'Секрет приложения Meta (App Secret)', secret: true, pattern: token },
  { key: 'WHATSAPP_PHONE_NUMBER_ID', group: 'whatsapp', path: 'whatsapp.phoneNumberId', label: 'Phone number ID (не сам номер)', pattern: digits },
  { key: 'WHATSAPP_ACCESS_TOKEN', group: 'whatsapp', path: 'whatsapp.accessToken', label: 'Маркер доступа (EAA…)', secret: true, pattern: token },
  { key: 'WHATSAPP_VERIFY_TOKEN', group: 'whatsapp', path: 'whatsapp.verifyToken', label: 'Verify token для webhook', secret: true, pattern: token, generate: true },
  { key: 'INSTAGRAM_PAGE_ID', group: 'instagram', path: 'instagram.pageId', label: 'ID страницы Facebook', pattern: digits },
  { key: 'INSTAGRAM_ACCOUNT_ID', group: 'instagram', path: 'instagram.accountId', label: 'ID аккаунта Instagram', pattern: digits },
  { key: 'INSTAGRAM_PAGE_ACCESS_TOKEN', group: 'instagram', path: 'instagram.pageAccessToken', label: 'Маркер страницы', secret: true, pattern: token },
  { key: 'INSTAGRAM_VERIFY_TOKEN', group: 'instagram', path: 'instagram.verifyToken', label: 'Verify token для webhook', secret: true, pattern: token, generate: true },
  { key: 'SITE_LEADS_SECRET', group: 'site', path: 'siteLeadsSecret', label: 'Ключ для формы сайта (X-Api-Key)', secret: true, pattern: token, generate: true }
];
const BY_KEY = Object.fromEntries(FIELDS.map((f) => [f.key, f]));
const TELEPHONY_GROUPS = new Set(['telephony', 'beeline', 'pbx']);

function getPath(p) { return p.split('.').reduce((o, k) => (o == null ? o : o[k]), config); }
function setPath(p, v) {
  const parts = p.split('.');
  const last = parts.pop();
  parts.reduce((o, k) => o[k], config)[last] = v;
}

// Значения из .env на момент запуска — к ним возвращаемся при очистке поля
const envValues = Object.fromEntries(FIELDS.map((f) => [f.key, getPath(f.path) || '']));

let state = { values: {}, updated_at: null, updated_by: null, unreadable: false };
let onTelephonyChange = () => {};
function setTelephonyHook(fn) { onTelephonyChange = fn; }

// ---------- шифрование ----------
let cipherKey = null;
function keyFile() {
  if (config.db.sqliteFile === ':memory:') return null;
  return path.join(path.dirname(config.db.sqliteFile), '.channel-key');
}
function getCipherKey() {
  if (cipherKey) return cipherKey;
  if (process.env.CRM_SECRET_KEY) {
    cipherKey = crypto.createHash('sha256').update(process.env.CRM_SECRET_KEY).digest();
    return cipherKey;
  }
  const file = keyFile();
  if (!file) { cipherKey = crypto.randomBytes(32); return cipherKey; }
  try {
    cipherKey = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'hex');
    if (cipherKey.length !== 32) throw new Error('bad key');
  } catch (e) {
    if (e.code !== 'ENOENT') throw new Error(`Файл ключа шифрования повреждён: ${file}`);
    cipherKey = crypto.randomBytes(32);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, cipherKey.toString('hex'), { mode: 0o600 });
  }
  return cipherKey;
}
function encrypt(obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', getCipherKey(), iv);
  const data = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return { iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') };
}
function decrypt(box) {
  const d = crypto.createDecipheriv('aes-256-gcm', getCipherKey(), Buffer.from(box.iv, 'base64'));
  d.setAuthTag(Buffer.from(box.tag, 'base64'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(box.data, 'base64')), d.final()]).toString('utf8'));
}

// ---------- применение ----------
function apply(values) {
  let telephonyChanged = false;
  for (const f of FIELDS) {
    const next = values[f.key] !== undefined ? values[f.key] : envValues[f.key];
    if (getPath(f.path) !== next) {
      setPath(f.path, next);
      if (TELEPHONY_GROUPS.has(f.group)) telephonyChanged = true;
    }
  }
  if (telephonyChanged) onTelephonyChange();
}

// При запуске: прочитать сохранённые ключи и применить поверх .env
async function load() {
  const row = await getSetting(SETTING);
  state = { values: {}, updated_at: null, updated_by: null, unreadable: false };
  if (row && row.box) {
    try {
      const values = decrypt(row.box);
      state.values = Object.fromEntries(Object.entries(values).filter(([k]) => BY_KEY[k]));
    } catch (e) {
      state.unreadable = true;
      console.warn('Ключи каналов не расшифровываются (сменился CRM_SECRET_KEY или файл data/.channel-key) — используются значения из .env');
    }
    state.updated_at = row.updated_at || null;
    state.updated_by = row.updated_by || null;
  }
  apply(state.values);
  return state;
}

function mask(v) {
  if (!v) return '';
  return v.length > 8 ? '••••' + v.slice(-4) : '••••';
}

// Для экрана настроек: что задано и откуда, без самих секретов
function status() {
  return {
    updated_at: state.updated_at,
    updated_by: state.updated_by,
    unreadable: state.unreadable,
    fields: FIELDS.map((f) => {
      const value = getPath(f.path) || '';
      const source = state.values[f.key] !== undefined ? 'crm' : (envValues[f.key] ? 'env' : null);
      return {
        key: f.key, group: f.group, label: f.label, hint: f.hint || null, options: f.options || null,
        secret: !!f.secret, generate: !!f.generate, set: !!value, source,
        value: f.secret ? mask(value) : value
      };
    })
  };
}

// values: { KEY: 'новое значение' | null }. null или пустая строка — убрать из CRM (вернуть значение из .env)
async function save(values, user) {
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw new HttpError(400, 'Нет значений');
  const next = { ...state.values };
  for (const [k, raw] of Object.entries(values)) {
    const f = BY_KEY[k];
    if (!f) throw new HttpError(400, `Неизвестный ключ: ${k}`);
    const v = raw === null || raw === undefined ? '' : String(raw).trim();
    if (!v) { delete next[k]; continue; }
    if (f.options && !f.options.includes(v)) throw new HttpError(400, `${f.label}: допустимо ${f.options.join(', ')}`);
    if (f.pattern && !f.pattern.test(v)) throw new HttpError(400, `${f.label}: неверный формат${f.hint ? ' (' + f.hint + ')' : ''}`);
    next[k] = v;
  }
  const meta = { updated_at: new Date().toISOString(), updated_by: user ? user.name : null };
  await setSetting(SETTING, { box: encrypt(next), ...meta });
  state = { values: next, unreadable: false, ...meta };
  apply(next);
  return status();
}

module.exports = { load, save, status, setTelephonyHook, FIELDS };
