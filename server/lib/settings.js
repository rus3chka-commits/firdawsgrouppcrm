// Настройки CRM в таблице settings: ключ → JSON. Ключи каналов лежат здесь только зашифрованными (services/channel-keys.js).
const { db } = require('../db');
const { parseJson } = require('./util');

const DEFAULTS = {
  distribution: {
    mode: 'round_robin', // round_robin | least_loaded | sticky
    sla_minutes: 5 // сколько минут менеджер может не брать заявку
  },
  distribution_state: { last_user_id: null },
  sales_plan: { month: '', team: { count: 0, amount: 0 }, managers: {} },
  sources: ['WhatsApp', 'Instagram', 'Звонок', 'Сайт', 'Рекомендация', 'Другое'],
  bot: { enabled: false, service_url: '', notes: '' },
  phone_lines: null // номера компании [{ phone, label }]; пока не заданы — берутся из COMPANY_PHONE
};

async function getSetting(key) {
  const row = await db('settings').where({ key }).first();
  const fallback = DEFAULTS[key] !== undefined ? structuredClone(DEFAULTS[key]) : null;
  if (!row) return fallback;
  const value = parseJson(row.value, fallback);
  if (fallback && typeof fallback === 'object' && !Array.isArray(fallback)) return { ...fallback, ...value };
  return value;
}

async function setSetting(key, value) {
  const text = JSON.stringify(value);
  await db('settings').insert({ key, value: text }).onConflict('key').merge({ value: text });
  return value;
}

module.exports = { getSetting, setSetting, DEFAULTS };
