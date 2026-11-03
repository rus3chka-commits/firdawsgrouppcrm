const test = require('node:test');
const assert = require('node:assert/strict');
const { setupTeam, loginAs, db } = require('./helpers');
const distribution = require('../server/services/distribution');

let team, m3;
let phoneN = 100;
const newLead = async () => {
  const r = await team.rop.post('/api/deals').send({ name: 'Клиент ' + phoneN, phones: ['0700 000 ' + phoneN++], owner_id: 'auto' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.deal;
};
const setMode = (mode, sla = 5) => team.rop.put('/api/settings/distribution').send({ mode, sla_minutes: sla });
const online = (who, on) => who.post('/api/users/me/online').send({ online: on });

test.before(async () => {
  team = await setupTeam();
  await team.admin.post('/api/users').send({ login: 'timur', name: 'Тимур', role: 'manager', password: 'password-123' });
  m3 = await loginAs('timur', 'password-123');
});

test('никого на линии — заявка остаётся в общем пуле, РОП получает уведомление', async () => {
  const d = await newLead();
  assert.equal(d.owner_id, null);
  const n = (await team.rop.get('/api/notifications')).body.notifications;
  assert.ok(n.some((x) => x.type === 'lead.unassigned'));
});

test('выход на линию раздаёт заявки, ждущие в пуле', async () => {
  await online(team.m1, true);
  const pool = (await team.rop.get('/api/deals?owner=pool')).body.deals;
  assert.equal(pool.length, 0);
  const mine = (await team.m1.get('/api/deals?owner=' + team.m1.user.id)).body.deals;
  assert.equal(mine.length, 1);
  assert.equal(mine[0].accepted_at, null);
  assert.ok(mine[0].sla_deadline);
});

test('по очереди: заявки раздаются только тем, кто на линии', async () => {
  await setMode('round_robin');
  await online(team.m2, true);
  await online(m3, false);
  const owners = [];
  for (let i = 0; i < 4; i++) owners.push((await newLead()).owner_id);
  assert.ok(!owners.includes(m3.user.id), 'менеджер не на линии не получает заявки');
  assert.deepEqual(new Set(owners), new Set([team.m1.user.id, team.m2.user.id]));
  for (let i = 1; i < owners.length; i++) assert.notEqual(owners[i], owners[i - 1], 'чередование');
});

test('менеджер получает уведомление о предложенной заявке', async () => {
  const n = (await team.m2.get('/api/notifications')).body.notifications;
  assert.ok(n.some((x) => x.type === 'lead.offered'));
});

test('по наименьшей загрузке: новая заявка уходит менее загруженному', async () => {
  await setMode('least_loaded');
  await online(m3, true);
  const d = await newLead();
  assert.equal(d.owner_id, m3.user.id);
});

test('закрепление: повторный клиент идёт к своему менеджеру', async () => {
  await setMode('sticky');
  const first = await newLead();
  const owner = first.owner_id;
  // Ещё одна заявка того же клиента
  const r = await team.rop.post('/api/deals').send({ client_id: first.client_id, owner_id: 'auto' });
  assert.equal(r.body.deal.owner_id, owner);
});

test('SLA: не принятая вовремя заявка уходит следующему, РОП получает уведомление', async () => {
  await setMode('round_robin', 5);
  const d = await newLead();
  const firstOwner = d.owner_id;
  await db('deals').where({ id: d.id }).update({ sla_deadline: new Date(Date.now() - 1000).toISOString() });
  assert.equal(await distribution.checkSla(), 1);
  const after = await db('deals').where({ id: d.id }).first();
  assert.ok(after.owner_id && after.owner_id !== firstOwner);
  const n = (await team.rop.get('/api/notifications')).body.notifications;
  assert.ok(n.some((x) => x.type === 'sla.missed'));
  const card = (await team.rop.get(`/api/clients/${d.client_id}`)).body;
  assert.ok(card.timeline.some((x) => x.type === 'assign' && /не принял/.test(x.payload.reason)));
});

test('принятая заявка больше не уходит по SLA', async () => {
  const d = await newLead();
  const who = [team.m1, team.m2, m3].find((m) => m.user.id === d.owner_id);
  await who.post(`/api/deals/${d.id}/take`);
  await db('deals').where({ id: d.id }).update({ sla_deadline: new Date(Date.now() - 1000).toISOString() });
  await distribution.checkSla();
  assert.equal((await db('deals').where({ id: d.id }).first()).owner_id, who.user.id);
});

test('если предлагать больше некому — заявка возвращается в пул', async () => {
  await online(team.m2, false);
  await online(m3, false);
  const d = await newLead();
  assert.equal(d.owner_id, team.m1.user.id);
  await db('deals').where({ id: d.id }).update({ sla_deadline: new Date(Date.now() - 1000).toISOString() });
  await distribution.checkSla();
  assert.equal((await db('deals').where({ id: d.id }).first()).owner_id, null);
});

test('ушёл с линии — непринятые заявки сразу уходят другим', async () => {
  await online(team.m2, true);
  await setMode('sticky');
  const d = await newLead();
  const holder = [team.m1, team.m2].find((m) => m.user.id === d.owner_id);
  const other = holder === team.m1 ? team.m2 : team.m1;
  await online(holder, false);
  assert.equal((await db('deals').where({ id: d.id }).first()).owner_id, other.user.id);
});

test('менеджер не может менять правила распределения', async () => {
  assert.equal((await team.m1.put('/api/settings/distribution').send({ mode: 'sticky' })).status, 403);
  assert.equal((await setMode('bad')).status, 400);
});
