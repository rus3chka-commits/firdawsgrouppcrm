const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { setupTeam, anon, db } = require('./helpers');
const bus = require('../server/lib/bus');
const { ZadarmaProvider, zSign, buildQuery } = require('../server/providers/telephony/zadarma');

let team, clientId, dealId;
const afterCall = [];
bus.on('user.event', (e) => { if (e.event === 'after_call') afterCall.push(e); });
const tick = () => new Promise((r) => setTimeout(r, 20));
const hook = (events) => anon().post('/api/webhooks/telephony').send({ events });

test.before(async () => {
  team = await setupTeam();
  const r = await team.m1.post('/api/deals').send({ name: 'Эрлан', phones: ['0555 111 222'] });
  clientId = r.body.client_id;
  dealId = r.body.deal.id;
});

// ---------- Zadarma ----------
test('Zadarma: подпись запроса API по их схеме', async () => {
  let called;
  const z = new ZadarmaProvider({ key: 'KEY', secret: 'SECRET', fetchImpl: async (url, opts) => { called = { url, opts }; return { json: async () => ({ status: 'success' }) }; } });
  await z.makeCall({ manager: { sip: '100' }, clientPhone: '+996555111222' });
  const query = 'from=100&predicted=predicted&to=996555111222';
  assert.equal(called.url, 'https://api.zadarma.com/v1/request/callback/?' + query);
  const md5 = crypto.createHash('md5').update(query).digest('hex');
  const hex = crypto.createHmac('sha1', 'SECRET').update('/v1/request/callback/' + query + md5).digest('hex');
  assert.equal(called.opts.headers.Authorization, 'KEY:' + Buffer.from(hex).toString('base64'));
});

test('Zadarma: параметры сортируются, пробел кодируется как «+»', () => {
  assert.equal(buildQuery({ b: '2', a: 'x y' }), 'a=x+y&b=2');
});

test('Zadarma: проверка адреса zd_echo и подписи уведомлений', () => {
  const z = new ZadarmaProvider({ key: 'K', secret: 'S' });
  const echo = z.parseWebhook({ query: { zd_echo: 'abc123' }, body: {}, get: () => '' });
  assert.equal(echo.reply.body, 'abc123');
  const body = { event: 'NOTIFY_END', caller_id: '996555000111', called_did: '996312000000', call_start: '2026-11-03 10:00:00', pbx_call_id: 'in_1', duration: '0', disposition: 'no answer', internal: '' };
  const good = zSign(body.caller_id + body.called_did + body.call_start, 'S');
  const ok = z.parseWebhook({ query: {}, body, get: (h) => (h === 'Signature' ? good : '') });
  assert.equal(ok.events[0].status, 'missed');
  assert.equal(ok.events[0].direction, 'in');
  const bad = z.parseWebhook({ query: {}, body, get: () => 'forged' });
  assert.equal(bad.invalid, true);
});

// ---------- исходящий callback ----------
test('без своего телефона позвонить нельзя', async () => {
  const r = await team.m1.post('/api/calls').send({ client_id: clientId, deal_id: dealId, phone: '+996555111222' });
  assert.equal(r.status, 400);
});

test('чужому клиенту позвонить нельзя', async () => {
  await team.m2.post('/api/users/me/phone').send({ phone: '0700 999 888' });
  const r = await team.m2.post('/api/calls').send({ client_id: clientId, phone: '+996555111222' });
  assert.equal(r.status, 403);
});

let callId;
test('«Позвонить»: звонок создаётся, после завершения — форма итога и первый ответ', async () => {
  await team.m1.post('/api/users/me/phone').send({ phone: '0700 123 456' });
  const r = await team.m1.post('/api/calls').send({ client_id: clientId, deal_id: dealId, phone: '+996555111222' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  callId = r.body.call.id;
  assert.equal(r.body.call.status, 'initiated');
  await hook([{ type: 'ended', direction: 'out', providerCallId: r.body.call.provider_call_id, clientPhone: '+996555111222', duration: 95, status: 'answered' }]);
  await tick();
  const call = await db('calls').where({ id: callId }).first();
  assert.equal(call.status, 'answered');
  assert.equal(call.duration, 95);
  assert.ok((await db('deals').where({ id: dealId }).first()).first_response_at);
  assert.ok(afterCall.some((e) => e.userId === team.m1.user.id && e.data.call_id === callId));
});

test('итог звонка: результат, следующий этап и напоминание', async () => {
  const stages = (await team.m1.get('/api/pipeline')).body.stages;
  const due = new Date(Date.now() + 86400e3).toISOString();
  const r = await team.m1.post(`/api/calls/${callId}/result`).send({ result: 'Дозвонился, думает', comment: 'Ждёт цену', stage_id: stages[1].id, task: { title: 'Отправить цену', due_at: due } });
  assert.equal(r.status, 200);
  assert.equal(r.body.call.result, 'Дозвонился, думает');
  assert.equal((await db('deals').where({ id: dealId }).first()).stage_id, stages[1].id);
  assert.ok(await db('tasks').where({ deal_id: dealId, title: 'Отправить цену' }).first());
  const card = (await team.m1.get(`/api/clients/${clientId}`)).body;
  const item = card.timeline.find((x) => x.kind === 'call');
  assert.equal(item.result, 'Дозвонился, думает');
  assert.equal(item.duration, 95);
});

// ---------- входящие ----------
test('пропущенный входящий с нового номера: заявка, задача «перезвонить», дубль webhook игнорируется', async () => {
  await team.m1.post('/api/users/me/online').send({ online: true });
  const evt = { type: 'ended', direction: 'in', providerCallId: 'in-777', clientPhone: '996700777777', duration: 0, status: 'missed' };
  await hook([evt]);
  await hook([evt]);
  const calls = await db('calls').where({ provider_call_id: 'in-777' });
  assert.equal(calls.length, 1);
  const client = await db('client_phones').where({ phone: '+996700777777' }).first();
  assert.ok(client);
  const deals = await db('deals').where({ client_id: client.client_id });
  assert.equal(deals.length, 1);
  assert.equal(deals[0].source, 'call');
  const task = await db('tasks').where({ client_id: client.client_id }).first();
  assert.match(task.title, /Перезвонить/);
  assert.equal(task.user_id, deals[0].owner_id);
  const n = (await team.m1.get('/api/notifications')).body.notifications;
  assert.ok(n.some((x) => x.type === 'call.missed'));
});

test('входящий от известного клиента не создаёт новую заявку', async () => {
  await hook([{ type: 'ended', direction: 'in', providerCallId: 'in-778', clientPhone: '+996555111222', duration: 40, status: 'answered' }]);
  assert.equal((await db('deals').where({ client_id: clientId })).length, 1);
  assert.equal((await db('calls').where({ provider_call_id: 'in-778' }).first()).client_id, clientId);
});

test('новый входящий, на который ответил менеджер, сразу закрепляется за ним', async () => {
  await team.admin.patch(`/api/users/${team.m2.user.id}`).send({ sip: '102' });
  await hook([{ type: 'ended', direction: 'in', providerCallId: 'in-779', clientPhone: '0770 555 444', managerSip: '102', duration: 60, status: 'answered' }]);
  const cp = await db('client_phones').where({ phone: '+996770555444' }).first();
  const deal = await db('deals').where({ client_id: cp.client_id }).first();
  assert.equal(deal.owner_id, team.m2.user.id);
  assert.ok(deal.accepted_at);
});

test('закрепление: входящий звонок направляется на внутренний номер менеджера клиента', async () => {
  await team.rop.put('/api/settings/distribution').send({ mode: 'sticky' });
  await team.admin.patch(`/api/users/${team.m1.user.id}`).send({ sip: '101' });
  await team.m1.post('/api/users/me/online').send({ online: true });
  const r = await hook([{ type: 'incoming', providerCallId: 'in-780', clientPhone: '+996555111222' }]);
  assert.deepEqual(r.body, { redirect: '101' });
});

// ---------- записи и журнал ----------
test('запись разговора: чужой менеджер не получает доступ', async () => {
  await db('calls').where({ id: callId }).update({ recording_ref: 'rec-1' });
  assert.equal((await team.m2.get(`/api/calls/${callId}/recording`)).status, 403);
  // У mock-провайдера записей нет
  assert.equal((await team.rop.get(`/api/calls/${callId}/recording`)).status, 404);
});

test('журнал: менеджер видит свои звонки, РОП — все', async () => {
  const mine = (await team.m1.get('/api/calls')).body.calls;
  assert.ok(mine.every((c) => c.user_id === team.m1.user.id));
  const all = (await team.rop.get('/api/calls')).body.calls;
  assert.ok(all.length > mine.length);
  assert.ok(all.every((c) => c.recording_ref === undefined));
  const missed = (await team.rop.get('/api/calls?status=missed')).body.calls;
  assert.ok(missed.every((c) => c.status !== 'answered'));
});

test('WhatsApp: без Calling API — ссылка wa.me и событие в ленте', async () => {
  const r = await team.m1.post('/api/calls/whatsapp').send({ client_id: clientId, deal_id: dealId });
  assert.equal(r.body.url, 'https://wa.me/996555111222');
  const card = (await team.m1.get(`/api/clients/${clientId}`)).body;
  assert.ok(card.timeline.some((x) => x.type === 'wa_link'));
});
