// Задел под чат-бота: API по ключу, режим диалога bot/human, передача менеджеру, подписки на события
process.env.BOT_API_KEY = 'bot-key-123';
process.env.META_APP_SECRET = 'test-app-secret';
process.env.WHATSAPP_PHONE_NUMBER_ID = '1111';
process.env.WHATSAPP_ACCESS_TOKEN = 'wa-token';
process.env.SITE_LEADS_SECRET = 'site-secret';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { setupTeam, anon, db } = require('./helpers');
const meta = require('../server/providers/meta');
const out = require('../server/services/webhooks-out');
const { setSetting } = require('../server/lib/settings');

let team, convId;
meta.setFetch(async () => ({ ok: true, json: async () => ({ messages: [{ id: 'wamid.BOT' }] }) }));
const delivered = [];
out.setFetch(async (url, opts) => { delivered.push({ url, headers: opts.headers, body: opts.body }); return { ok: true, status: 200 }; });

const bot = (method, url) => anon()[method](url).set('Authorization', 'Bearer bot-key-123');
const waIncoming = (id, text) => {
  const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: {
    contacts: [{ wa_id: '996555999000', profile: { name: 'Бот-тест' } }],
    messages: [{ from: '996555999000', id, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: text } }]
  } }] }] });
  return anon().post('/api/webhooks/whatsapp').set('Content-Type', 'application/json')
    .set('X-Hub-Signature-256', 'sha256=' + crypto.createHmac('sha256', 'test-app-secret').update(raw).digest('hex')).send(raw);
};

test.before(async () => { team = await setupTeam(); });

test('по умолчанию бот выключен, диалоги ведут люди', async () => {
  await waIncoming('w1', 'Здравствуйте');
  const conv = await db('conversations').where({ external_id: '996555999000' }).first();
  convId = conv.id;
  assert.equal(conv.mode, 'human');
  const r = await team.admin.get('/api/settings/bot');
  assert.equal(r.body.bot.enabled, false);
  assert.equal(r.body.api_key_configured, true);
});

test('включить бота из настроек пока нельзя', async () => {
  assert.equal((await team.admin.put('/api/settings/bot').send({ enabled: true })).status, 400);
  assert.equal((await team.admin.put('/api/settings/bot').send({ service_url: 'https://bot.example' })).body.bot.service_url, 'https://bot.example');
  assert.equal((await team.rop.get('/api/settings/bot')).status, 403);
});

test('API бота без ключа или с чужим ключом недоступен', async () => {
  assert.equal((await anon().post('/api/bot/messages').send({ conversation_id: convId, text: 'x' })).status, 401);
  assert.equal((await anon().post('/api/bot/messages').set('Authorization', 'Bearer wrong').send({ conversation_id: convId, text: 'x' })).status, 401);
});

test('пока бот выключен, отправить от его имени нельзя', async () => {
  assert.equal((await bot('post', '/api/bot/messages').send({ conversation_id: convId, text: 'Привет' })).status, 403);
});

test('бот пишет в диалоге в режиме bot; в режиме human — нет', async () => {
  await setSetting('bot', { enabled: true, service_url: '', notes: '' });
  assert.equal((await bot('post', '/api/bot/messages').send({ conversation_id: convId, text: 'Привет' })).status, 409);
  await db('conversations').where({ id: convId }).update({ mode: 'bot' });
  const r = await bot('post', '/api/bot/messages').send({ conversation_id: convId, text: 'Здравствуйте! Какое кресло вас интересует?' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const m = await db('messages').where({ id: r.body.message.id }).first();
  assert.equal(m.author_type, 'bot');
  assert.equal(m.direction, 'out');
  assert.equal(m.channel, 'whatsapp');
});

test('история диалога для бота', async () => {
  const r = await bot('get', `/api/bot/conversations/${convId}/messages`);
  assert.equal(r.body.conversation.mode, 'bot');
  assert.deepEqual(r.body.messages.map((m) => m.author_type), ['client', 'bot']);
});

test('бот передаёт диалог менеджеру с причиной', async () => {
  const r = await bot('post', '/api/bot/handoff').send({ conversation_id: convId, reason: 'Клиент просит скидку' });
  assert.equal(r.body.conversation.mode, 'human');
  const client = (await db('conversations').where({ id: convId }).first()).client_id;
  const card = (await team.rop.get(`/api/clients/${client}`)).body;
  assert.ok(card.timeline.some((x) => x.type === 'handoff' && x.payload.reason === 'Клиент просит скидку'));
});

test('подписка на события: доставка с подписью HMAC, только выбранные события', async () => {
  const r = await bot('post', '/api/bot/subscriptions').send({ url: 'https://bot.example/hook', events: ['lead.created', 'message.received'] });
  assert.equal(r.status, 201);
  const secret = r.body.secret;
  assert.ok(secret);
  assert.equal((await bot('post', '/api/bot/subscriptions').send({ url: 'ftp://x', events: ['*'] })).status, 400);
  delivered.length = 0;
  await anon().post('/api/leads/incoming').set('X-Api-Key', 'site-secret').send({ name: 'Подписка', phone: '0700 888 777' });
  await new Promise((res) => setTimeout(res, 50));
  const lead = delivered.find((d) => d.headers['X-CRM-Event'] === 'lead.created');
  assert.ok(lead, 'lead.created доставлен');
  assert.equal(lead.headers['X-CRM-Signature'], 'sha256=' + crypto.createHmac('sha256', secret).update(lead.body).digest('hex'));
  assert.equal(JSON.parse(lead.body).event, 'lead.created');
  assert.ok(!delivered.some((d) => d.headers['X-CRM-Event'] === 'lead.assigned'), 'неподписанные события не уходят');
  assert.ok(!delivered.some((d) => /client\.changed|deal\.changed/.test(d.headers['X-CRM-Event'])), 'внутренние события не уходят');
});

test('шина: смена этапа публикует lead.status_changed', async () => {
  await bot('post', '/api/bot/subscriptions').send({ url: 'https://bot.example/all', events: ['*'] });
  const d = await team.m1.post('/api/deals').send({ name: 'Шина', phones: ['0700 111 000'] });
  const stages = (await team.m1.get('/api/pipeline')).body.stages;
  delivered.length = 0;
  await team.m1.patch(`/api/deals/${d.body.deal.id}`).send({ stage_id: stages[1].id });
  await new Promise((res) => setTimeout(res, 50));
  const ev = delivered.find((x) => x.headers['X-CRM-Event'] === 'lead.status_changed');
  assert.ok(ev);
  assert.equal(JSON.parse(ev.body).data.to_stage.name, stages[1].name);
});
