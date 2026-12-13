// Ключи каналов, введённые админом в CRM: применяются сразу, хранятся зашифрованными, наружу не отдаются
const test = require('node:test');
const assert = require('node:assert/strict');
const { setupTeam, anon, db } = require('./helpers');
const config = require('../server/config');
const channelKeys = require('../server/services/channel-keys');
const { getTelephony } = require('../server/providers/telephony');

let team;
const TOKEN = 'EAAtesttoken1234567890abcdef';

test.before(async () => { team = await setupTeam(); });

test('админ вводит ключи WhatsApp — канал подключён сразу, секреты не возвращаются', async () => {
  const r = await team.admin.put('/api/settings/channel-keys').send({ values: {
    WHATSAPP_PHONE_NUMBER_ID: '1480340805170867', WHATSAPP_ACCESS_TOKEN: TOKEN,
    WHATSAPP_VERIFY_TOKEN: 'verify-abc-123', META_APP_SECRET: 'app-secret-xyz-789'
  } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const c = await team.admin.get('/api/settings/channels');
  assert.equal(c.body.whatsapp.configured, true);
  assert.equal(c.body.whatsapp.signature, true);
  const raw = JSON.stringify(c.body);
  assert.ok(!raw.includes(TOKEN) && !raw.includes('app-secret-xyz-789') && !raw.includes('verify-abc-123'), 'секреты не отдаются');
  const tok = c.body.keys.fields.find((f) => f.key === 'WHATSAPP_ACCESS_TOKEN');
  assert.deepEqual([tok.set, tok.source, tok.value], [true, 'crm', '••••cdef']);
  const id = c.body.keys.fields.find((f) => f.key === 'WHATSAPP_PHONE_NUMBER_ID');
  assert.equal(id.value, '1480340805170867', 'не секретные значения видны');
  assert.equal((await team.admin.get('/api/bootstrap')).body.features.whatsapp, true);
});

test('webhook Meta подтверждается новым verify token без перезапуска', async () => {
  const r = await anon().get('/api/webhooks/whatsapp').query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'verify-abc-123', 'hub.challenge': '4242' });
  assert.equal(r.status, 200);
  assert.equal(r.text, '4242');
});

test('в базе ключи зашифрованы', async () => {
  const row = await db('settings').where({ key: 'channel_keys' }).first();
  assert.ok(row);
  assert.ok(!row.value.includes(TOKEN) && !row.value.includes('app-secret-xyz-789'));
});

test('после перезапуска ключи читаются из базы', async () => {
  config.whatsapp.accessToken = '';
  config.meta.appSecret = '';
  await channelKeys.load();
  assert.equal(config.whatsapp.accessToken, TOKEN);
  assert.equal(config.meta.appSecret, 'app-secret-xyz-789');
});

test('неверный формат и неизвестный ключ — 400, РОП — 403', async () => {
  assert.equal((await team.admin.put('/api/settings/channel-keys').send({ values: { WHATSAPP_PHONE_NUMBER_ID: '+996 555 12' } })).status, 400);
  assert.equal((await team.admin.put('/api/settings/channel-keys').send({ values: { PATH: '/bin' } })).status, 400);
  assert.equal((await team.admin.put('/api/settings/channel-keys').send({ values: { BEELINE_API_URL: 'http://x' } })).status, 400);
  assert.equal((await team.rop.put('/api/settings/channel-keys').send({ values: { WHATSAPP_ACCESS_TOKEN: 'x1234' } })).status, 403);
  assert.equal((await team.m1.get('/api/settings/channels')).status, 403);
});

test('«Убрать» возвращает значение из .env', async () => {
  const r = await team.admin.put('/api/settings/channel-keys').send({ values: { WHATSAPP_ACCESS_TOKEN: null } });
  assert.equal(r.status, 200);
  const tok = r.body.keys.fields.find((f) => f.key === 'WHATSAPP_ACCESS_TOKEN');
  assert.equal(tok.source, null);
  assert.equal(config.whatsapp.accessToken, '');
  assert.equal((await team.admin.get('/api/settings/channels')).body.whatsapp.configured, false);
});

test('телефония переключается из CRM: Билайн с ключами', async () => {
  assert.equal(getTelephony().name, 'mock');
  const r = await team.admin.put('/api/settings/channel-keys').send({ values: {
    TELEPHONY_PROVIDER: 'beeline', BEELINE_API_URL: 'https://feardaws.ats.example.kg/crmapi/v1',
    BEELINE_API_TOKEN: 'e051d072-key', BEELINE_CRM_TOKEN: 'crm-key-123'
  } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const p = getTelephony();
  assert.equal(p.name, 'beeline');
  assert.equal(p.isConfigured(), true);
  assert.equal(p.apiUrl, 'https://feardaws.ats.example.kg/crmapi/v1');
  const c = await team.admin.get('/api/settings/channels');
  assert.equal(c.body.telephony.provider, 'beeline');
  assert.equal(c.body.telephony.configured, true);
  // Вебхук Билайна принимает только новый ключ CRM
  assert.equal((await anon().post('/api/webhooks/telephony').type('form').send({ cmd: 'event', type: 'INCOMING', crm_token: 'crm-key-123', phone: '996555' })).status, 200);
  assert.equal((await anon().post('/api/webhooks/telephony').type('form').send({ cmd: 'event', crm_token: 'wrong' })).status, 401);
  await team.admin.put('/api/settings/channel-keys').send({ values: { TELEPHONY_PROVIDER: null } });
  assert.equal(getTelephony().name, 'mock', 'вернулись к .env');
});

test('версию Graph API можно сменить из CRM', async () => {
  assert.equal((await team.admin.put('/api/settings/channel-keys').send({ values: { META_GRAPH_VERSION: '25' } })).status, 400);
  assert.equal((await team.admin.put('/api/settings/channel-keys').send({ values: { META_GRAPH_VERSION: 'v27.0' } })).status, 200);
  assert.equal(config.meta.graphVersion, 'v27.0');
});
