// Облачная АТС Билайн (TELEPHONY_PROVIDER=beeline): протокол «REST API Облачной АТС»
const os = require('os');
const fs = require('fs');
const path = require('path');
process.env.TELEPHONY_PROVIDER = 'beeline';
process.env.BEELINE_API_URL = 'https://vats.example.kg/sys/crm_api.wcgp';
process.env.BEELINE_API_TOKEN = 'pbx-token-1';
process.env.BEELINE_CRM_TOKEN = 'crm-token-1';
process.env.RECORDINGS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-bee-'));

const test = require('node:test');
const assert = require('node:assert/strict');
const { setupTeam, anon, db } = require('./helpers');
const recordings = require('../server/services/recordings');
const { getTelephony } = require('../server/providers/telephony');

let team, clientId, dealId;
const hook = (body) => anon().post('/api/webhooks/telephony').type('form').send({ crm_token: 'crm-token-1', ...body });
const sent = [];

test.after(() => fs.rmSync(process.env.RECORDINGS_DIR, { recursive: true, force: true }));

test.before(async () => {
  team = await setupTeam();
  // Логины сотрудников в АТС Билайн
  await db('users').where({ id: team.m1.user.id }).update({ sip: 'aibek' });
  await db('users').where({ id: team.m2.user.id }).update({ sip: '702' });
  const r = await team.m1.post('/api/deals').send({ name: 'Асель', phones: ['0555 444 333'] });
  clientId = r.body.client_id;
  dealId = r.body.deal.id;
  getTelephony().fetch = async (url, opts) => {
    sent.push({ url, body: Object.fromEntries(new URLSearchParams(opts.body)) });
    const params = Object.fromEntries(new URLSearchParams(opts.body));
    if (params.cmd === 'accounts') return new Response(JSON.stringify([{ name: 'aibek', realName: 'Айбек', ext: '701' }, { name: 'dinara', realName: 'Динара', ext: '702' }]), { status: 200 });
    return new Response(JSON.stringify({ uuid: 'CALL-77' }), { status: 200 });
  };
});

test('чужой crm_token — 401 Invalid token, как требует протокол', async () => {
  const r = await anon().post('/api/webhooks/telephony').type('form').send({ cmd: 'history', crm_token: 'wrong' });
  assert.equal(r.status, 401);
  assert.deepEqual(r.body, { error: 'Invalid token' });
});

test('«Позвонить»: CRM отправляет в АТС makeCall от логина менеджера', async () => {
  const r = await team.m1.post('/api/calls').send({ client_id: clientId, deal_id: dealId, phone: '+996555444333' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.mode, 'callback');
  const req = sent.find((s) => s.body.cmd === 'makeCall');
  assert.equal(req.url, 'https://vats.example.kg/sys/crm_api.wcgp');
  assert.deepEqual(req.body, { cmd: 'makeCall', user: 'aibek', phone: '996555444333', token: 'pbx-token-1' });
});

test('history: итог исходящего звонка и запись привязываются к звонку и менеджеру', async () => {
  recordings.setFetch(async () => new Response(Buffer.from('ID3mp3'), { status: 200, headers: { 'content-type': 'audio/mpeg' } }));
  const r = await hook({
    cmd: 'history', type: 'out', status: 'Success', phone: '996555444333', user: 'aibek', ext: '701',
    start: '20261207T101500Z', duration: '124', callid: 'B10K0EB1-1511', link: 'https://vats.example.kg/rec/1511.mp3'
  });
  assert.equal(r.status, 200);
  await recordings.settle();
  const calls = await db('calls').where({ client_id: clientId });
  assert.equal(calls.length, 1, 'событие сопоставлено с нажатием «Позвонить»');
  assert.equal(calls[0].status, 'answered');
  assert.equal(calls[0].duration, 124);
  assert.equal(calls[0].user_id, team.m1.user.id);
  assert.match(calls[0].recording_ref, /^file:.+\.mp3$/, 'запись скачана в CRM');
});

test('history: пропущенный входящий с нового номера → заявка и задача «перезвонить»', async () => {
  await hook({ cmd: 'history', type: 'in', status: 'Missed', phone: '996700111999', user: 'dinara', ext: '702', duration: '0', callid: 'MISS-1' });
  const call = await db('calls').where({ provider_call_id: 'MISS-1' }).first();
  assert.equal(call.status, 'missed');
  assert.equal(call.direction, 'in');
  assert.ok(call.deal_id, 'создана заявка');
  assert.ok(await db('tasks').where({ client_id: call.client_id, title: 'Перезвонить: пропущенный звонок' }).first());
});

test('contact: АТС получает имя клиента и логин его менеджера', async () => {
  await db('clients').where({ id: clientId }).update({ owner_id: team.m1.user.id });
  const r = await hook({ cmd: 'contact', phone: '996555444333', callid: 'C-1' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { contact_name: 'Асель', responsible: 'aibek' });
  const unknown = await hook({ cmd: 'contact', phone: '996999000111', callid: 'C-2' });
  assert.deepEqual(unknown.body, {});
});

test('event: уведомления о ходе звонка принимаются', async () => {
  const r = await hook({ cmd: 'event', type: 'ACCEPTED', phone: '996555444333', user: 'aibek', direction: 'in', callid: 'E-1' });
  assert.equal(r.status, 200);
});

test('список сотрудников АТС для сопоставления с CRM', async () => {
  const r = await team.admin.get('/api/settings/pbx-accounts');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.accounts[0].login, 'aibek');
  assert.equal(r.body.accounts[0].user.id, team.m1.user.id);
  assert.equal(r.body.accounts[1].user.id, team.m2.user.id, 'связь и по внутреннему номеру');
  assert.equal((await team.rop.get('/api/settings/pbx-accounts')).status, 403);
});

test('новый кабинет (/crmapi/v1): ключ в X-API-KEY, makecall и users в JSON', async () => {
  const { BeelineProvider } = require('../server/providers/telephony/beeline');
  const calls = [];
  const p = new BeelineProvider({
    apiUrl: 'https://feardaws.example.kg/crmapi/v1', apiToken: 'k-1', crmToken: 'c-1',
    fetchImpl: async (url, opts) => {
      calls.push({ url, opts });
      if (url.endsWith('/users')) return new Response(JSON.stringify([{ login: 'aibek', realName: 'Айбек', ext: '101' }]), { status: 200 });
      return new Response(JSON.stringify({ uuid: 'U-1' }), { status: 200 });
    }
  });
  const r = await p.makeCall({ manager: { sip: '101' }, clientPhone: '+996 555 444 333' });
  assert.equal(r.providerCallId, 'U-1');
  assert.equal(calls[0].url, 'https://feardaws.example.kg/crmapi/v1/makecall');
  assert.equal(calls[0].opts.headers['X-API-KEY'], 'k-1');
  assert.deepEqual(JSON.parse(calls[0].opts.body), { user: '101', phone: '996555444333' });
  const acc = await p.listAccounts();
  assert.deepEqual(acc, [{ login: 'aibek', name: 'Айбек', ext: '101', telnum: null }]);
  assert.equal(calls[1].opts.method, 'GET');
  const bad = new BeelineProvider({ apiUrl: 'https://x/crmapi/v1', apiToken: 'k', fetchImpl: async () => new Response('{"message":"Invalid token"}', { status: 401 }) });
  await assert.rejects(bad.listAccounts(), /Invalid token/);
});

test('нет связи с АТС: понятная причина вместо «fetch failed»', async () => {
  const { BeelineProvider } = require('../server/providers/telephony/beeline');
  const p = new BeelineProvider({
    apiUrl: 'https://feardaws.example.kg/crmapi/v1', apiToken: 'k',
    fetchImpl: async () => { throw new TypeError('fetch failed', { cause: Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' }) }); }
  });
  await assert.rejects(p.listAccounts(), /недоступна.*feardaws\.example\.kg: ETIMEDOUT/);
});

test('ответ АТС /crmapi/v1: список в items, ошибка-объект читается', async () => {
  const { BeelineProvider } = require('../server/providers/telephony/beeline');
  const p = new BeelineProvider({
    apiUrl: 'https://x.example.kg/crmapi/v1', apiToken: 'k',
    fetchImpl: async (url) => url.endsWith('/users')
      ? new Response(JSON.stringify({ items: [{ login: 'admin', name: 'Админ', ext: '701', telnum: '' }], info: { total: 1 } }), { status: 200 })
      : new Response(JSON.stringify({ message: { msg: 'user or group should be set', typeError: 'Bad Request' } }), { status: 400 })
  });
  assert.deepEqual(await p.listAccounts(), [{ login: 'admin', name: 'Админ', ext: '701', telnum: null }]);
  await assert.rejects(p.makeCall({ manager: { sip: '701' }, clientPhone: '0555' }), /user or group should be set/);
});
