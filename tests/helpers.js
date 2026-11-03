// Общая подготовка тестов: база в памяти, админ admin / admin-pass-123.
// node --test запускает каждый файл в своём процессе, поэтому база у каждого файла своя.
process.env.NODE_ENV = 'test';
process.env.SQLITE_FILE = ':memory:';
process.env.ADMIN_LOGIN = 'admin';
process.env.ADMIN_PASSWORD = 'admin-pass-123';
process.env.TELEPHONY_PROVIDER = process.env.TELEPHONY_PROVIDER || 'mock';

const request = require('supertest');
const { db, migrate } = require('../server/db');
const { ensureDefaults } = require('../server/db/defaults');
const { createApp } = require('../server/app');

let app;
const silent = { info() {}, warn() {} };

// Без этого открытое соединение с базой не даёт процессу теста завершиться
require('node:test').after(() => db.destroy());

async function setup() {
  await migrate(db);
  await ensureDefaults(db, silent);
  app = createApp();
  return app;
}

// Клиент с cookie-сессией. Все запросы несут заголовок против CSRF.
async function loginAs(login, password) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').set('X-Requested-With', 'crm').send({ login, password });
  if (res.status !== 200) throw new Error(`Вход ${login} не удался: ${res.status} ${JSON.stringify(res.body)}`);
  const wrap = (method) => (url) => agent[method](url).set('X-Requested-With', 'crm');
  return { agent, user: res.body.user, get: wrap('get'), post: wrap('post'), patch: wrap('patch'), put: wrap('put'), del: wrap('delete') };
}

// Админ, РОП и два менеджера
async function setupTeam() {
  await setup();
  const admin = await loginAs('admin', 'admin-pass-123');
  const mk = async (login, role, name) => {
    const r = await admin.post('/api/users').send({ login, name, role, password: 'password-123' });
    if (r.status !== 201) throw new Error(JSON.stringify(r.body));
    return loginAs(login, 'password-123');
  };
  const rop = await mk('rop', 'rop', 'Руководитель');
  const m1 = await mk('aibek', 'manager', 'Айбек');
  const m2 = await mk('nurlan', 'manager', 'Нурлан');
  return { admin, rop, m1, m2 };
}

function anon() { return request(app); }

module.exports = { setup, setupTeam, loginAs, anon, db };
