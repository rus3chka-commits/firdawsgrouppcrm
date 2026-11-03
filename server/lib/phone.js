// Номера приводим к E.164. Страна по умолчанию — Кыргызстан (+996),
// поэтому «0555 123 456» и «555123456» превращаются в +996555123456.
const { parsePhoneNumberFromString } = require('libphonenumber-js/max');

function normalizePhone(raw) {
  if (raw == null) return null;
  let s = String(raw).trim();
  if (!s) return null;
  // wa_id из WhatsApp приходит без плюса: 996555123456
  if (/^996\d{9}$/.test(s.replace(/\D/g, ''))) s = '+' + s.replace(/\D/g, '');
  if (/^00/.test(s)) s = '+' + s.slice(2);
  const p = parsePhoneNumberFromString(s, 'KG');
  if (!p || !p.isPossible()) return null;
  return p.number;
}

function formatPhone(e164) {
  const p = e164 && parsePhoneNumberFromString(e164);
  return p ? p.formatInternational() : (e164 || '');
}

module.exports = { normalizePhone, formatPhone };
