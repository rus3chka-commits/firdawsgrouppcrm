// Имитация Google Apps Script: выполняет настоящий код для Google в Node
const vm = require('node:vm');
const crypto = require('node:crypto');
const { out } = require('../google/build');

function makeSheet(name) {
  const sh = { name, cells: [], max: 1000, maxCols: 26, reads: 0 };
  const cell = (r, c) => (sh.cells[r - 1] && sh.cells[r - 1][c - 1] !== undefined ? sh.cells[r - 1][c - 1] : '');
  const used = (r) => (r || []).some((v) => v !== '' && v !== undefined);
  Object.assign(sh, {
    getName: () => name, hideSheet() {}, setFrozenRows() {}, clearContents() { sh.cells = []; },
    getLastRow() { let n = sh.cells.length; while (n && !used(sh.cells[n - 1])) n--; return n; },
    getLastColumn: () => Math.max(0, ...sh.cells.map((r) => (r ? r.length : 0))),
    getMaxRows: () => sh.max, getMaxColumns: () => sh.maxCols,
    insertRowsAfter(_, n) { sh.max += n; }, insertRowAfter() { sh.max++; }, insertColumnsAfter(_, n) { sh.maxCols += n; },
    deleteRow(r) { sh.cells.splice(r - 1, 1); sh.max--; }, deleteRows(r, n) { sh.cells.splice(r - 1, n); sh.max -= n; },
    appendRow(v) { sh.cells[sh.getLastRow()] = v.slice(); },
    getRange(r, c, nr = 1, nc = 1) {
      if (r < 1 || c < 1 || nr < 1 || nc < 1 || r + nr - 1 > sh.max || c + nc - 1 > sh.maxCols) throw new Error(`Диапазон вне листа «${name}»: ${r},${c},${nr},${nc}`);
      let text = false;
      const rg = {
        getSheet: () => sh, getRow: () => r, getLastRow: () => r + nr - 1,
        getValues() { sh.reads++; return Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => cell(r + i, c + j))); },
        getValue: () => cell(r, c),
        setNumberFormat(f) { text = f === '@'; return rg; }, setFontWeight: () => rg,
        setValue: (v) => rg.setValues([[v]]),
        setValues(vals) {
          if (vals.length !== nr || vals.some((x) => x.length !== nc)) throw new Error('Размер данных не совпал с диапазоном');
          vals.forEach((row, i) => row.forEach((v, j) => {
            if (typeof v === 'string' && v.startsWith('=')) throw new Error('Формула из данных клиента: ' + v);
            if (!text && typeof v === 'string' && /^\+?\d+$/.test(v)) v = Number(v); // таблица превращает текст в число
            const line = (sh.cells[r - 1 + i] = sh.cells[r - 1 + i] || []);
            while (line.length < c - 1 + j) line.push('');
            line[c - 1 + j] = v;
          }));
          return rg;
        }
      };
      return rg;
    }
  });
  return sh;
}

function makeGas({ fetch = () => ({ error: { message: 'нет сети' } }) } = {}) {
  const sheets = new Map();
  const props = new Map();
  const cache = new Map();
  const alerts = [];
  const requests = [];
  let locked = false;
  const book = {
    getId: () => 'book', getSpreadsheetTimeZone: () => 'Asia/Bishkek', getSheetByName: (n) => sheets.get(n) || null,
    insertSheet(n) { const s = makeSheet(n); sheets.set(n, s); return s; }
  };
  const ui = { ButtonSet: { OK: 1 }, alert: (_, t) => alerts.push(t) };
  const bytes = (b) => Array.from(b, (x) => (x > 127 ? x - 256 : x));
  const reply = (type, body) => ({ type, body, setMimeType() { return this; } });
  const globals = {
    SpreadsheetApp: { getActiveSpreadsheet: () => book, openById: () => book, getUi: () => ui, flush() {} },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (k) => (props.has(k) ? props.get(k) : null), deleteProperty: (k) => props.delete(k),
      setProperty(k, v) { if (String(v).length > 9000) throw new Error('Свойство больше 9 КБ: ' + k); props.set(k, String(v)); }
    }) },
    CacheService: { getScriptCache: () => ({ get: (k) => cache.get(k) || null, put: (k, v) => cache.set(k, v) }) },
    LockService: { getScriptLock: () => ({
      waitLock() { if (locked) throw new Error('Блокировка уже занята'); locked = true; }, tryLock() { if (locked) return false; locked = true; return true; }, releaseLock() { locked = false; }
    }) },
    UrlFetchApp: { fetch(url, opts) {
      requests.push({ url, ...opts, body: opts.payload && JSON.parse(opts.payload) });
      const r = fetch(url, opts);
      return { getResponseCode: () => (r.error ? 400 : 200), getContentText: () => JSON.stringify(r), getContent: () => [1, 2, 3] };
    } },
    Utilities: {
      DigestAlgorithm: { SHA_256: 1 }, Charset: { UTF_8: 1 }, getUuid: () => crypto.randomUUID(), base64Encode: (b) => Buffer.from(b).toString('base64'),
      computeDigest: (_, t) => bytes(crypto.createHash('sha256').update(String(t)).digest()), formatDate: (d) => d.toISOString().slice(0, 16)
    },
    ContentService: { MimeType: { JSON: 1 }, createTextOutput: (t) => reply('text', t) }, HtmlService: { createHtmlOutput: (t) => reply('html', t) },
    ScriptApp: { getProjectTriggers: () => [], newTrigger: () => ({ timeBased: () => ({ everyMinutes: () => ({ create() {} }) }) }) },
    console: { error() {}, log() {} }
  };
  // Каждый запрос в Apps Script — новый запуск скрипта, общей памяти нет
  const script = new vm.Script(out);
  const run = (fn, ...args) => { const c = vm.createContext({ ...globals }); script.runInContext(c); return c[fn](...args); };
  const post = (body, parameter = {}) => run('doPost', { parameter, postData: { contents: JSON.stringify(body) } });
  return { run, post, sheets, props, cache, alerts, requests, api: (b) => JSON.parse(post(b).body), table: (n) => sheets.get(n) };
}

module.exports = { makeGas };
