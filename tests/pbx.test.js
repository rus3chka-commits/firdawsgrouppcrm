// Подключение АТС (TELEPHONY_PROVIDER=pbx): события звонков и записи разговоров
const os = require('os');
const fs = require('fs');
const path = require('path');
process.env.TELEPHONY_PROVIDER = 'pbx';
process.env.PBX_WEBHOOK_SECRET = 'pbx-secret-123';
process.env.RECORDINGS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-rec-'));

const test = require('node:test');
const assert = require('node:assert/strict');
const { setupTeam, anon, db } = require('./helpers');
const bus = require('../server/lib/bus');
const recordings = require('../server/services/recordings');
const { normalizeEvent } = require('../server/providers/telephony/pbx');

let team, clientId, dealId, stages;
const afterCall = [];
bus.on('user.event', (e) => { if (e.event === 'after_call') afterCall.push(e); });
const KEY = { 'X-Api-Key': 'pbx-secret-123' };
const hook = (body) => anon().post('/api/webhooks/telephony').set(KEY).send(body);

test.after(() => fs.rmSync(process.env.RECORDINGS_DIR, { recursive: true, force: true }));

test.before(async () => {
  team = await setupTeam();
  await db('users').where({ id: team.m1.user.id }).update({ sip: '101' });
  await db('users').where({ id: team.m2.user.id }).update({ sip: '102' });
  const r = await team.m1.post('/api/deals').send({ name: 'Гульнара', phones: ['0555 777 888'] });
  clientId = r.body.client_id;
  dealId = r.body.deal.id;
  stages = (await team.admin.get('/api/pipeline')).body.stages;
});

test('без ключа или с чужим ключом события не принимаются', async () => {
  assert.equal((await anon().post('/api/webhooks/telephony').send({ event: 'end', phone: '0555 000 000' })).status, 403);
  assert.equal((await anon().post('/api/webhooks/telephony').set('X-Api-Key', 'wrong').send({ event: 'end' })).status, 403);
  assert.equal((await anon().post('/api/webhooks/telephony/recording?call_id=x').set('Content-Type', 'audio/wav').send(Buffer.from('RIFF'))).status, 403);
});

test('разбор полей разных АТС: синонимы, статусы Asterisk, направление по номерам', () => {
  const a = normalizeEvent({ event: 'hangup', uniqueid: '1700.5', src: '101', dst: '0555777888', billsec: '42', disposition: 'ANSWERED' });
  assert.deepEqual(
    { type: a.type, id: a.providerCallId, dir: a.direction, phone: a.clientPhone, ext: a.managerSip, d: a.duration, s: a.status },
    { type: 'ended', id: '1700.5', dir: 'out', phone: '0555777888', ext: '101', d: 42, s: 'answered' }
  );
  const b = normalizeEvent({ callid: '7', direction: 'incoming', caller: '+996555111000', internal: '102', status: 'NO ANSWER' });
  assert.equal(b.direction, 'in');
  assert.equal(b.status, 'missed');
  assert.equal(b.managerSip, '102');
  assert.equal(normalizeEvent({ event: 'end', record: '1' }).recordingRef, null, 'record=1 — флаг, а не ссылка');
  assert.equal(normalizeEvent({ call_id: '9', recording_url: 'https://pbx/rec/9.mp3' }).type, 'recording');
});

test('«Позвонить» без callback-адреса: менеджер набирает с SIP-телефона, АТС присылает итог', async () => {
  const r = await team.m1.post('/api/calls').send({ client_id: clientId, deal_id: dealId, phone: '+996555777888' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.mode, 'dial');
  assert.equal(r.body.dial, 'tel:+996555777888');

  afterCall.length = 0;
  const e = await hook({ event: 'end', call_id: 'ast-1001', direction: 'out', phone: '0555 777 888', extension: '101', duration: 95, status: 'ANSWERED' });
  assert.equal(e.status, 200);
  const calls = await db('calls').where({ client_id: clientId });
  assert.equal(calls.length, 1, 'событие АТС сопоставлено с нажатием «Позвонить», дубля нет');
  assert.equal(calls[0].provider_call_id, 'ast-1001');
  assert.equal(calls[0].status, 'answered');
  assert.equal(calls[0].duration, 95);
  assert.equal(afterCall[0].userId, team.m1.user.id);
});

test('запись: АТС загружает файл, CRM хранит его у себя и отдаёт только допущенным', async () => {
  const audio = Buffer.from('ID3fake-mp3-bytes');
  const up = await anon().post('/api/webhooks/telephony/recording?call_id=ast-1001&name=rec.mp3').set(KEY).set('Content-Type', 'audio/mpeg').send(audio);
  assert.equal(up.status, 200, JSON.stringify(up.body));
  const call = await db('calls').where({ provider_call_id: 'ast-1001' }).first();
  assert.match(call.recording_ref, /^file:\d+-[0-9a-f]+\.mp3$/);

  const list = (await team.m1.get('/api/calls')).body.calls;
  assert.ok(list.find((c) => c.id === call.id).has_recording);
  assert.equal(list[0].recording_ref, undefined, 'путь к файлу наружу не отдаётся');

  const own = await team.m1.get(`/api/calls/${call.id}/recording`).buffer(true).parse((res, cb) => { const d = []; res.on('data', (x) => d.push(x)); res.on('end', () => cb(null, Buffer.concat(d))); });
  assert.equal(own.status, 200);
  assert.match(own.headers['content-type'], /audio\/mpeg/);
  assert.deepEqual(own.body, audio);
  assert.equal((await team.m2.get(`/api/calls/${call.id}/recording`)).status, 403);
  assert.equal((await team.rop.get(`/api/calls/${call.id}/recording`)).status, 200);

  const missing = await anon().post('/api/webhooks/telephony/recording?call_id=nope').set(KEY).set('Content-Type', 'audio/wav').send(Buffer.from('RIFF'));
  assert.equal(missing.status, 404);
});

test('входящий с новым номером → заявка «Необработанные», ссылка на запись скачивается в CRM', async () => {
  const seen = [];
  recordings.setFetch(async (url, opts) => {
    seen.push({ url, opts });
    return new Response(Buffer.from('RIFFwav'), { status: 200, headers: { 'content-type': 'audio/wav' } });
  });
  const r = await anon().post('/api/webhooks/telephony?key=pbx-secret-123').type('form').send({
    event: 'end', call_id: 'cloud-55', direction: 'in', phone: '+996700555444', extension: '102', duration: '30', status: 'answered',
    recording_url: 'https://pbx.example.com/records/cloud-55.wav'
  });
  assert.equal(r.status, 200);
  await recordings.settle();
  const call = await db('calls').where({ provider_call_id: 'cloud-55' }).first();
  assert.equal(call.user_id, team.m2.user.id, 'менеджер найден по внутреннему номеру');
  assert.match(call.recording_ref, /^file:.+\.wav$/);
  assert.equal(seen[0].url, 'https://pbx.example.com/records/cloud-55.wav');
  const deal = await db('deals').where({ id: call.deal_id }).first();
  assert.equal(deal.stage_id, stages.find((s) => s.name === 'Необработанные').id);
  assert.equal(deal.source, 'call');
});

test('если запись скачать не удалось, остаётся ссылка АТС', async () => {
  recordings.setFetch(async () => new Response('nope', { status: 404 }));
  const warn = console.warn;
  console.warn = () => {};
  try {
    await hook({ event: 'end', call_id: 'cloud-56', direction: 'in', phone: '+996700555444', extension: '102', duration: 0, status: 'NO ANSWER' });
    await hook({ event: 'record', call_id: 'cloud-56', recording_url: 'https://pbx.example.com/records/cloud-56.mp3' });
    await recordings.settle();
  } finally { console.warn = warn; }
  const call = await db('calls').where({ provider_call_id: 'cloud-56' }).first();
  assert.equal(call.status, 'missed');
  assert.equal(call.recording_ref, 'https://pbx.example.com/records/cloud-56.mp3');
  const r = await team.rop.get(`/api/calls/${call.id}/recording`);
  assert.equal(r.status, 302);
  assert.equal(r.headers.location, 'https://pbx.example.com/records/cloud-56.mp3');
  assert.ok(await db('tasks').where({ client_id: call.client_id, title: 'Перезвонить: пропущенный звонок' }).first());
});

test('повторная доставка того же события не создаёт второй звонок', async () => {
  const body = { event: 'end', call_id: 'dup-1', direction: 'in', phone: '+996700999111', duration: 5, status: 'answered' };
  await hook(body);
  await hook(body);
  assert.equal((await db('calls').where({ provider_call_id: 'dup-1' })).length, 1);
});

test('начало входящего: АТС спрашивает, кому вести звонок (закрепление за менеджером)', async () => {
  await team.admin.put('/api/settings/distribution').send({ mode: 'sticky' });
  await db('clients').where({ id: clientId }).update({ owner_id: team.m1.user.id });
  await db('users').where({ id: team.m1.user.id }).update({ online: true });
  const r = await anon().post('/api/webhooks/telephony?format=text').set(KEY).send({ event: 'start', call_id: 'ring-1', direction: 'in', phone: '0555 777 888' });
  assert.equal(r.status, 200);
  assert.equal(r.text, '101');
});

test('настройки каналов показывают адреса для АТС', async () => {
  const c = (await team.admin.get('/api/settings/channels')).body.telephony;
  assert.equal(c.provider, 'pbx');
  assert.equal(c.configured, true);
  assert.match(c.webhook, /\/api\/webhooks\/telephony$/);
  assert.match(c.recording_upload, /\/api\/webhooks\/telephony\/recording$/);
});
