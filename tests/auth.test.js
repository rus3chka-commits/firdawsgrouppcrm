const test = require('node:test');
const assert = require('node:assert/strict');
const { setupTeam, loginAs, anon, db } = require('./helpers');

let team;
test.before(async () => { team = await setupTeam(); });

test('пароли хранятся только в виде bcrypt-хэша', async () => {
  const u = await db('users').where({ login: 'aibek' }).first();
  assert.notEqual(u.password_hash, 'password-123');
  assert.match(u.password_hash, /^\$2[aby]\$12\$/);
});

test('сессия в httpOnly-cookie, в базе только хэш токена', async () => {
  const res = await anon().post('/api/auth/login').send({ login: 'admin', password: 'admin-pass-123' });
  assert.equal(res.status, 200);
  const cookie = res.headers['set-cookie'].join(';');
  assert.match(cookie, /crm_sid=/);
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Lax/i);
  const token = decodeURIComponent(/crm_sid=([^;]+)/.exec(cookie)[1]);
  assert.equal(await db('sessions').where({ id: token }).first(), undefined);
});

test('неверный пароль отклоняется', async () => {
  const res = await anon().post('/api/auth/login').send({ login: 'admin', password: 'wrong' });
  assert.equal(res.status, 401);
});

test('без входа API недоступен', async () => {
  const res = await anon().get('/api/users');
  assert.equal(res.status, 401);
});

test('изменяющий запрос без заголовка X-Requested-With отклоняется (CSRF)', async () => {
  const res = await team.admin.agent.post('/api/users').send({ login: 'x1', name: 'X', role: 'manager', password: 'password-123' });
  assert.equal(res.status, 403);
});

test('менеджер и РОП не могут создавать сотрудников — проверка на сервере', async () => {
  const body = { login: 'hacker', name: 'H', role: 'admin', password: 'password-123' };
  assert.equal((await team.m1.post('/api/users').send(body)).status, 403);
  assert.equal((await team.rop.post('/api/users').send(body)).status, 403);
});

test('админ меняет роль, старые сессии сотрудника закрываются', async () => {
  const m = await loginAs('nurlan', 'password-123');
  const r = await team.admin.patch(`/api/users/${m.user.id}`).send({ role: 'rop' });
  assert.equal(r.status, 200);
  assert.equal((await m.get('/api/auth/me')).status, 401);
});

test('нельзя отключить последнего администратора', async () => {
  const me = (await team.admin.get('/api/auth/me')).body.user;
  const r = await team.admin.patch(`/api/users/${me.id}`).send({ active: false });
  assert.equal(r.status, 400);
});

test('телефон сотрудника приводится к E.164', async () => {
  const r = await team.admin.patch(`/api/users/${team.m1.user.id}`).send({ phone: '0555 12-34-56' });
  assert.equal(r.body.user.phone, '+996555123456');
});

test('менеджер переключает статус «на линии»', async () => {
  const r = await team.m1.post('/api/users/me/online').send({ online: true });
  assert.equal(r.body.user.online, true);
});

test('выход завершает сессию', async () => {
  const m = await loginAs('aibek', 'password-123');
  await m.post('/api/auth/logout');
  assert.equal((await m.get('/api/auth/me')).status, 401);
});
