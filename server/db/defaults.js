// Значения по умолчанию: воронка, поля сделки, первый админ. Создаются, только если таблицы пусты.
const config = require('../config');
const { now, toJson } = require('../lib/util');
const { hashPassword } = require('../lib/auth');

const STAGES = [
  { name: 'Новая заявка', color: '#6aa9f0' },
  { name: 'Квалификация', color: '#7cc3e8' },
  { name: 'Подбор вариантов', color: '#8bb8f5' },
  { name: 'Отправлено предложение', color: '#a3a8f0' },
  { name: 'Договор и предоплата', color: '#5fc3a6', is_sale: true },
  { name: 'Заказ у поставщика', color: '#6cc497', is_sale: true },
  { name: 'В пути', color: '#e0b25c', is_sale: true },
  { name: 'Таможня', color: '#e59f6b', is_sale: true },
  { name: 'Выдача клиенту', color: '#4fb37d', is_sale: true, is_final: true },
  { name: 'Отказ', color: '#e68a8a', kind: 'lost', is_final: true },
  { name: 'Отложено', color: '#a8b3c2', kind: 'hold' }
];

const DEAL_FIELDS = [
  { key: 'brand', label: 'Марка', type: 'text' },
  { key: 'model', label: 'Модель', type: 'text' },
  { key: 'year', label: 'Год', type: 'number' },
  { key: 'fuel', label: 'Тип топлива', type: 'select', options: ['Бензин', 'Дизель', 'Гибрид', 'Электро'] },
  { key: 'body', label: 'Тип кузова', type: 'select', options: ['Седан', 'Кроссовер', 'Внедорожник', 'Хэтчбек', 'Универсал', 'Минивэн', 'Пикап', 'Купе'] },
  { key: 'color', label: 'Цвет', type: 'text' },
  { key: 'budget_usd', label: 'Бюджет, $', type: 'number' },
  { key: 'delivery_city', label: 'Город доставки', type: 'text' },
  { key: 'requirements', label: 'Комментарий по требованиям', type: 'textarea' }
];

async function ensureDefaults(db, log = console) {
  if (!(await db('stages').first())) {
    await db('stages').insert(STAGES.map((s, i) => ({
      name: s.name, color: s.color, position: i, kind: s.kind || 'open',
      is_sale: !!s.is_sale, is_final: !!s.is_final, active: true
    })));
  }
  if (!(await db('deal_fields').first())) {
    await db('deal_fields').insert(DEAL_FIELDS.map((f, i) => ({
      key: f.key, label: f.label, type: f.type, options: toJson(f.options || null), position: i, active: true
    })));
  }
  if (!(await db('users').first())) {
    if (!config.admin.password) {
      log.warn('В базе нет сотрудников. Укажите ADMIN_LOGIN и ADMIN_PASSWORD в .env и перезапустите сервер.');
      return;
    }
    await db('users').insert({
      login: config.admin.login.toLowerCase(),
      password_hash: await hashPassword(config.admin.password),
      name: config.admin.name,
      role: 'admin',
      active: true,
      online: false,
      created_at: now()
    });
    log.info(`Создан администратор «${config.admin.login}». Смените пароль после первого входа.`);
  }
}

module.exports = { ensureDefaults, STAGES, DEAL_FIELDS };
