// npm run seed:demo — демо-команда (РОП и 5 менеджеров) и заявки для проверки интерфейса.
// Пароль сотрудников берётся из DEMO_PASSWORD или генерируется и печатается.
// Запускать только на тестовой базе: если заявки уже есть, скрипт ничего не делает.
const crypto = require('crypto');
const { db, migrate, insert } = require('./index');
const { ensureDefaults } = require('./defaults');
const { hashPassword } = require('../lib/auth');
const { toJson } = require('../lib/util');

const TEAM = [
  ['rop', 'Эльмира Асанова', 'rop'],
  ['aibek', 'Айбек Токтогулов', 'manager'],
  ['nurlan', 'Нурлан Садыков', 'manager'],
  ['aizhan', 'Айжан Бекова', 'manager'],
  ['timur', 'Тимур Исаев', 'manager'],
  ['dinara', 'Динара Омурова', 'manager']
];

const CLIENTS = ['Бакыт', 'Азамат', 'Мирлан', 'Гульнара', 'Эрлан', 'Жылдыз', 'Канат', 'Айпери', 'Бектур', 'Нурбек', 'Чолпон', 'Улан',
  'Самат', 'Асель', 'Данияр', 'Мээрим', 'Руслан', 'Алина', 'Эмиль', 'Талант', 'Назгуль', 'Адилет', 'Бермет', 'Медер'];
const CARS = [
  ['BYD', 'Song Plus', 'Гибрид', 'Кроссовер', 29000], ['Zeekr', '001', 'Электро', 'Универсал', 42000], ['Li Auto', 'L7', 'Гибрид', 'Внедорожник', 38000],
  ['Geely', 'Monjaro', 'Бензин', 'Кроссовер', 31000], ['Chery', 'Tiggo 8 Pro', 'Бензин', 'Кроссовер', 24000], ['BYD', 'Han', 'Электро', 'Седан', 33000],
  ['Haval', 'H6', 'Бензин', 'Кроссовер', 21000], ['Changan', 'UNI-K', 'Бензин', 'Кроссовер', 26000], ['Tank', '300', 'Бензин', 'Внедорожник', 36000],
  ['Xiaomi', 'SU7', 'Электро', 'Седан', 35000], ['Hongqi', 'H9', 'Бензин', 'Седан', 52000], ['Leapmotor', 'C11', 'Электро', 'Кроссовер', 23000]
];
const CITIES = ['Бишкек', 'Ош', 'Каракол', 'Джалал-Абад', 'Токмок', 'Нарын'];
const SOURCES = ['whatsapp', 'instagram', 'call', 'site', 'instagram', 'whatsapp'];
const pick = (a, i) => a[i % a.length];

async function main() {
  await migrate(db);
  await ensureDefaults(db);
  if (await db('deals').first()) {
    console.log('В базе уже есть заявки — демо-данные не добавлены.');
    return db.destroy();
  }
  const password = process.env.DEMO_PASSWORD || crypto.randomBytes(6).toString('base64url');
  const hash = await hashPassword(password);
  const ids = {};
  for (const [login, name, role] of TEAM) {
    const ex = await db('users').where({ login }).first();
    ids[login] = ex ? ex.id : await insert('users', { login, name, role, password_hash: hash, active: true, online: role === 'manager', created_at: new Date().toISOString() });
  }
  const managers = TEAM.filter((t) => t[2] === 'manager').map((t) => ids[t[0]]);
  const stages = await db('stages').where({ active: true }).orderBy('position');
  const now = Date.now();

  for (let i = 0; i < CLIENTS.length; i++) {
    const created = new Date(now - (i * 13 + 2) * 3600e3).toISOString();
    const [brand, model, fuel, body, budget] = pick(CARS, i);
    const source = pick(SOURCES, i);
    const stage = i < 4 ? stages[0] : pick(stages, i);
    const owner = i < 3 ? null : pick(managers, i);
    const sd = source === 'instagram' ? { post_type: i % 2 ? 'reel' : 'post', post_url: 'https://www.instagram.com/p/demo' + i }
      : source === 'site' ? { utm: { utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'china-cars' }, page: '/catalog/' + brand.toLowerCase() } : null;
    const clientId = await insert('clients', {
      name: CLIENTS[i], city: pick(CITIES, i), source, source_details: toJson(sd), owner_id: owner,
      instagram_username: source === 'instagram' ? CLIENTS[i].toLowerCase() + '_kg' : null, created_at: created, updated_at: created
    });
    await db('client_phones').insert({ client_id: clientId, phone: '+996' + (700000000 + i * 1234567).toString().slice(0, 9) });
    if (i % 4 === 0) await db('client_tags').insert({ client_id: clientId, tag: 'Горячий' });
    if (i % 7 === 0) await db('client_tags').insert({ client_id: clientId, tag: 'Рассрочка' });
    const fields = { brand, model, year: 2023 + (i % 3), fuel, body, budget_usd: budget, delivery_city: pick(CITIES, i + 1) };
    const sold = stage.is_sale ? created : null;
    const dealId = await insert('deals', {
      client_id: clientId, stage_id: stage.id, owner_id: owner, fields: toJson(fields), brand, budget_usd: budget,
      source, source_details: toJson(sd), created_at: created, updated_at: created, stage_changed_at: created,
      assigned_at: owner ? created : null, accepted_at: owner ? created : null, assign_tries: toJson(owner ? [owner] : []),
      first_response_at: i < 4 ? null : new Date(new Date(created).getTime() + ((i % 9) + 1) * 60000).toISOString(),
      sold_at: sold, closed_at: stage.is_final ? created : null
    });
    await db('events').insert({ client_id: clientId, deal_id: dealId, type: 'system', payload: toJson({ text: 'Создана заявка (демо)' }), created_at: created });
    if (owner && i % 3 === 0) {
      await db('tasks').insert({
        client_id: clientId, deal_id: dealId, user_id: owner, title: i % 2 ? 'Отправить варианты' : 'Перезвонить',
        due_at: new Date(now + (i % 2 ? 1 : -1) * 2 * 3600e3).toISOString(), created_by: owner, created_at: created
      });
    }
  }
  console.log(`Демо-данные добавлены. Логины: ${TEAM.map((t) => t[0]).join(', ')}. Пароль у всех: ${password}`);
  await db.destroy();
}

main().catch((err) => { console.error(err); process.exit(1); });
