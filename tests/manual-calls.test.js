// Ручной режим телефонии: звонки с SIM-карт компании без АТС
process.env.TELEPHONY_PROVIDER = 'manual';
process.env.COMPANY_PHONE = '+996600686666, 0704 686 668';

const test = require('node:test');
const assert = require('node:assert/strict');
const { setupTeam, db } = require('./helpers');
const bus = require('../server/lib/bus');

let team, clientId, dealId;
const afterCall = [];
bus.on('user.event', (e) => { if (e.event === 'after_call') afterCall.push(e); });

test.before(async () => {
  team = await setupTeam();
  const r = await team.m1.post('/api/deals').send({ name: 'Азамат', phones: ['0555 222 333'] });
  clientId = r.body.client_id;
  dealId = r.body.deal.id;
});

test('номера компании берутся из COMPANY_PHONE и приходят в интерфейс', async () => {
  const r = await team.m1.get('/api/bootstrap');
  assert.equal(r.body.features.telephony, 'manual');
  assert.deepEqual(r.body.phone_lines.map((l) => l.phone), ['+996600686666', '+996704686668']);
});

test('админ задаёт названия номеров; менеджер — нет; кривой номер не принимается', async () => {
  const lines = [{ phone: '+996600686666', label: 'Основной' }, { phone: '0704686668', label: 'O!' }];
  assert.equal((await team.m1.put('/api/settings/phone-lines').send({ lines })).status, 403);
  assert.equal((await team.admin.put('/api/settings/phone-lines').send({ lines: [{ phone: '123' }] })).status, 400);
  const r = await team.admin.put('/api/settings/phone-lines').send({ lines });
  assert.deepEqual(r.body.lines, [{ phone: '+996600686666', label: 'Основной' }, { phone: '+996704686668', label: 'O!' }]);
});

let callId;
test('«Позвонить» без своего телефона в профиле: CRM отдаёт номер для набора', async () => {
  const r = await team.m1.post('/api/calls').send({ client_id: clientId, deal_id: dealId, phone: '+996555222333' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.mode, 'manual');
  assert.equal(r.body.dial, 'tel:+996555222333');
  assert.equal(r.body.lines.length, 2);
  callId = r.body.call.id;
});

test('итог набранного звонка: длительность, номер компании, форма итога, первый ответ', async () => {
  assert.equal((await team.m2.post(`/api/calls/${callId}/finish`).send({ status: 'answered' })).status, 403);
  assert.equal((await team.m1.post(`/api/calls/${callId}/finish`).send({ status: 'answered', line: '+996111111111' })).status, 400);
  const r = await team.m1.post(`/api/calls/${callId}/finish`).send({ status: 'answered', duration: '3', line: '+996704686668' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.call.status, 'answered');
  assert.equal(r.body.call.duration, 180);
  assert.equal(r.body.call.line, '+996704686668');
  assert.ok(afterCall.some((e) => e.userId === team.m1.user.id && e.data.call_id === callId));
  assert.ok((await db('deals').where({ id: dealId }).first()).first_response_at);
  assert.equal((await team.m1.post(`/api/calls/${callId}/finish`).send({ status: 'missed' })).status, 409);
});

test('входящий с нового номера, на который ответили: заявка у ответившего', async () => {
  const r = await team.m2.post('/api/calls/incoming').send({ phone: '0700 444 555', status: 'answered', duration: 2, line: '+996600686666' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const deal = await db('deals').where({ id: r.body.call.deal_id }).first();
  assert.equal(deal.owner_id, team.m2.user.id);
  assert.equal(deal.source, 'call');
  assert.equal(r.body.call.direction, 'in');
  assert.equal(r.body.call.line, '+996600686666');
  assert.ok(afterCall.some((e) => e.data.call_id === r.body.call.id));
});

test('пропущенный входящий от известного клиента: в его карточку и задача «перезвонить» ответственному', async () => {
  const r = await team.m2.post('/api/calls/incoming').send({ phone: '+996555222333', status: 'missed' });
  assert.equal(r.status, 201);
  assert.equal(r.body.call.client_id, clientId);
  assert.equal(r.body.call.status, 'missed');
  const task = await db('tasks').where({ client_id: clientId, title: 'Перезвонить: пропущенный звонок' }).first();
  assert.equal(task.user_id, team.m1.user.id);
  assert.equal((await db('clients')).filter((c) => c.id === clientId).length, 1);
});

test('входящий без номера не записывается', async () => {
  assert.equal((await team.m1.post('/api/calls/incoming').send({ phone: 'abc', status: 'missed' })).status, 400);
});
