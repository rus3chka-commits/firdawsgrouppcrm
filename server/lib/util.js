// Мелкие общие функции

function now() { return new Date().toISOString(); }

function addMinutes(iso, minutes) {
  return new Date(new Date(iso).getTime() + minutes * 60000).toISOString();
}

function parseJson(text, fallback) {
  if (text == null || text === '') return fallback;
  if (typeof text !== 'string') return text;
  try { return JSON.parse(text); } catch (e) { return fallback; }
}

function toJson(value) { return value == null ? null : JSON.stringify(value); }

// Ошибка с HTTP-кодом: её текст показывается пользователю
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function str(v, max = 1000) {
  if (v == null) return '';
  return String(v).trim().slice(0, max);
}

function intOrNull(v) {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}

module.exports = { now, addMinutes, parseJson, toJson, HttpError, str, intOrNull };
