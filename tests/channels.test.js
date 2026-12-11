// Каналы: WhatsApp, Instagram, сайт. Ключи — тестовые, запросы к Meta подменены.
process.env.META_APP_SECRET = 'test-app-secret';
process.env.WHATSAPP_PHONE_NUMBER_ID = '1111';
process.env.WHATSAPP_ACCESS_TOKEN = 'wa-token';
process.env.WHATSAPP_VERIFY_TOKEN = 'wa-verify';
process.env.INSTAGRAM_PAGE_ID = '2222';
process.env.INSTAGRAM_ACCOUNT_ID = '17840000';
process.env.INSTAGRAM_PAGE_ACCESS_TOKEN = 'ig-token';
process.env.INSTAGRAM_VERIFY_TOKEN = 'ig-verify';
process.env.SITE_LEADS_SECRET = 'site-secret';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { setupTeam, anon, db } = require('./helpers');
const meta = require('../server/providers/meta');

let team;
const sent = [];
meta.setFetch(async (url, opts) => {
  sent.push({ url, body: opts.body ? JSON.parse(opts.body) : null, auth: opts.headers.Authorization });
  if (url.includes('/messages')) return { ok: true, json: async () => ({ messages: [{ id: 'wamid.OUT' + sent.length }], message_id: 'mid.OUT' + sent.length }) };
  return { ok: true, json: async () => ({ name: 'Айпери', username: 'aiperi_kg' }) };
});

const signed = (path, body, secret = 'test-app-secret') => {
  const raw = JSON.stringify(body);
  const sig = 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');
  return anon().post(path).set('Content-Type', 'application/json').set('X-Hub-Signature-256', sig).send(raw);
};

const waMessage = (from, id, text, extra = {}) => ({
  object: 'whatsapp_business_account',
  entry: [{ changes: [{ field: 'messages', value: {
    contacts: [{ wa_id: from, profile: { name: 'Канат' } }],
    messages: [{ from, id, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: text }, ...extra }]
  } }] }]
});

test.before(async () => {
  team = await setupTeam();
  await team.m1.post('/api/users/me/online').send({ online: true });
});

// ---------- WhatsApp ----------
test('WhatsApp: подтверждение webhook по verify token', async () => {
  const ok = await anon().get('/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wa-verify&hub.challenge=12345');
  assert.equal(ok.text, '12345');
  const bad = await anon().get('/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1');
  assert.equal(bad.status, 403);
});

test('WhatsApp: запрос без верной подписи отклоняется', async () => {
  assert.equal((await signed('/api/webhooks/whatsapp', waMessage('996555000001', 'wamid.X', 'hi'), 'wrong')).status, 403);
  assert.equal((await anon().post('/api/webhooks/whatsapp').send(waMessage('996555000001', 'wamid.X', 'hi'))).status, 403);
});

let waClient;
test('WhatsApp: первое сообщение создаёт клиента, заявку и диалог; источник из рекламы сохраняется', async () => {
  const body = waMessage('996555000001', 'wamid.A1', 'Здравствуйте, сколько стоит Zeekr 001?', {
    referral: { source_type: 'ad', source_id: 'ad-42', source_url: 'https://fb.me/ad', headline: 'Zeekr из Китая', ctwa_clid: 'clid' }
  });
  assert.equal((await signed('/api/webhooks/whatsapp', body)).status, 200);
  const cp = await db('client_phones').where({ phone: '+996555000001' }).first();
  waClient = cp.client_id;
  const client = await db('clients').where({ id: waClient }).first();
  assert.equal(client.name, 'Канат');
  assert.equal(client.source, 'whatsapp');
  const deal = await db('deals').where({ client_id: waClient }).first();
  assert.equal(deal.source, 'whatsapp');
  assert.equal(JSON.parse(deal.source_details).ad_title, 'Zeekr из Китая');
  assert.equal(deal.owner_id, team.m1.user.id, 'распределена менеджеру на линии');
  const msg = await db('messages').where({ client_id: waClient }).first();
  assert.equal(msg.channel, 'whatsapp');
  assert.equal(msg.direction, 'in');
  assert.equal(msg.author_type, 'client');
});

test('WhatsApp: повторное сообщение и повторная доставка не создают дублей', async () => {
  await signed('/api/webhooks/whatsapp', waMessage('996555000001', 'wamid.A2', 'Есть в белом?'));
  await signed('/api/webhooks/whatsapp', waMessage('996555000001', 'wamid.A2', 'Есть в белом?'));
  assert.equal((await db('deals').where({ client_id: waClient })).length, 1);
  assert.equal((await db('messages').where({ client_id: waClient })).length, 2);
  const conv = await db('conversations').where({ client_id: waClient }).first();
  assert.equal(conv.unread, 2);
  const n = (await team.m1.get('/api/notifications')).body.notifications;
  assert.ok(n.some((x) => x.type === 'message.new'));
});

test('WhatsApp: ответ менеджера уходит через Cloud API, засчитывается первый ответ', async () => {
  const conv = await db('conversations').where({ client_id: waClient }).first();
  const r = await team.m1.post(`/api/conversations/${conv.id}/messages`).send({ text: 'Добрый день! Да, есть.' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const call = sent.find((s) => s.url.includes('/1111/messages'));
  assert.equal(call.auth, 'Bearer wa-token');
  assert.equal(call.body.to, '996555000001');
  assert.equal(call.body.text.body, 'Добрый день! Да, есть.');
  assert.ok((await db('deals').where({ client_id: waClient }).first()).first_response_at);
  assert.equal((await db('conversations').where({ id: conv.id }).first()).unread, 0);
});

test('WhatsApp: статусы доставки обновляют сообщение', async () => {
  const out = await db('messages').where({ client_id: waClient, direction: 'out' }).first();
  await signed('/api/webhooks/whatsapp', { object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { statuses: [{ id: out.external_id, status: 'read' }] } }] }] });
  assert.equal((await db('messages').where({ id: out.id }).first()).status, 'read');
});

test('WhatsApp: после 24 часов свободный текст не отправляется', async () => {
  const conv = await db('conversations').where({ client_id: waClient }).first();
  await db('conversations').where({ id: conv.id }).update({ last_inbound_at: new Date(Date.now() - 25 * 3600e3).toISOString() });
  const r = await team.m1.post(`/api/conversations/${conv.id}/messages`).send({ text: 'Ещё актуально?' });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /24 час/);
});

test('писать клиенту чужой заявки нельзя', async () => {
  const conv = await db('conversations').where({ client_id: waClient }).first();
  assert.equal((await team.m2.post(`/api/conversations/${conv.id}/messages`).send({ text: 'x' })).status, 403);
});

// ---------- Instagram ----------
const igMessage = (sender, mid, text, extra = {}) => ({
  object: 'instagram',
  entry: [{ id: '17840000', messaging: [{ sender: { id: sender }, recipient: { id: '17840000' }, timestamp: Date.now(), message: { mid, text, ...extra } }] }]
});

let igClient;
test('Instagram: сообщение из рилса создаёт заявку с источником и профилем', async () => {
  const body = igMessage('IGSID-1', 'mid.1', 'Хочу такое же кресло', { attachments: [{ type: 'ig_reel', payload: { url: 'https://instagram.com/reel/abc' } }] });
  assert.equal((await signed('/api/webhooks/instagram', body)).status, 200);
  const c = await db('clients').where({ instagram_id: 'IGSID-1' }).first();
  igClient = c.id;
  assert.equal(c.instagram_username, 'aiperi_kg');
  assert.equal(c.name, 'Айпери');
  const deal = await db('deals').where({ client_id: c.id }).first();
  const sd = JSON.parse(deal.source_details);
  assert.equal(sd.post_type, 'reel');
  assert.equal(sd.post_url, 'https://instagram.com/reel/abc');
});

test('Instagram: защита от дублей по профилю', async () => {
  await signed('/api/webhooks/instagram', igMessage('IGSID-1', 'mid.2', 'Цена?'));
  assert.equal((await db('deals').where({ client_id: igClient })).length, 1);
  assert.equal((await db('clients').where({ instagram_id: 'IGSID-1' })).length, 1);
});

test('Instagram: реклама — ad_id и название сохраняются', async () => {
  await signed('/api/webhooks/instagram', igMessage('IGSID-2', 'mid.3', 'Интересует', { referral: { ad_id: 'AD-7', source: 'ADS', type: 'OPEN_THREAD', ads_context_data: { ad_title: 'Li Auto L7 под заказ' } } }));
  const c = await db('clients').where({ instagram_id: 'IGSID-2' }).first();
  const sd = JSON.parse((await db('deals').where({ client_id: c.id }).first()).source_details);
  assert.equal(sd.ad_id, 'AD-7');
  assert.equal(sd.ad_title, 'Li Auto L7 под заказ');
});

test('Instagram: ответ менеджера уходит через Graph API страницы', async () => {
  const conv = await db('conversations').where({ client_id: igClient }).first();
  const deal = await db('deals').where({ client_id: igClient }).first();
  const who = [team.m1, team.m2].find((m) => m.user.id === deal.owner_id) || team.rop;
  const r = await who.post(`/api/conversations/${conv.id}/messages`).send({ text: 'Здравствуйте!' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const call = sent.find((s) => s.url.includes('/2222/messages'));
  assert.deepEqual(call.body.recipient, { id: 'IGSID-1' });
  assert.equal(call.body.message.text, 'Здравствуйте!');
});

test('Instagram: эхо собственного сообщения не создаёт заявку', async () => {
  const before = await db('deals').count({ n: '*' }).first();
  const echo = { object: 'instagram', entry: [{ messaging: [{ sender: { id: '17840000' }, recipient: { id: 'IGSID-1' }, timestamp: Date.now(), message: { mid: 'mid.echo', text: 'Ответ из приложения', is_echo: true } }] }] };
  await signed('/api/webhooks/instagram', echo);
  const after = await db('deals').count({ n: '*' }).first();
  assert.equal(Number(after.n), Number(before.n));
  assert.ok(await db('messages').where({ external_id: 'mid.echo', direction: 'out' }).first());
});

// ---------- Сайт ----------
test('сайт: без ключа заявка не принимается', async () => {
  assert.equal((await anon().post('/api/leads/incoming').send({ phone: '0555 333 444' })).status, 401);
  assert.equal((await anon().post('/api/leads/incoming').set('X-Api-Key', 'wrong').send({ phone: '0555 333 444' })).status, 401);
});

test('сайт: заявка с UTM-метками и полями кресла', async () => {
  const r = await anon().post('/api/leads/incoming').set('X-Api-Key', 'site-secret').send({
    name: 'Чолпон', phone: '0555 333 444', model: 'Royal 4D', budget: '3300', payment: 'Бартер', show_type: 'Выезд к клиенту',
    message: 'Перезвоните после 18:00', page: '/catalog/royal-4d', utm_source: 'instagram', utm_medium: 'cpc', utm_campaign: 'november'
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const deal = await db('deals').where({ id: r.body.deal_id }).first();
  assert.equal(deal.source, 'site');
  const sd = JSON.parse(deal.source_details);
  assert.deepEqual(sd.utm, { utm_source: 'instagram', utm_medium: 'cpc', utm_campaign: 'november' });
  assert.equal(sd.page, '/catalog/royal-4d');
  const f = JSON.parse(deal.fields);
  assert.equal(f.brand, 'Royal 4D', 'model — синоним brand');
  assert.equal(f.budget_usd, 3300);
  assert.equal(f.show_type, 'Выезд к клиенту');
  assert.equal(f.payment, undefined, 'неверное значение поля отброшено, заявка не потеряна');
  assert.equal(f.utm_source, undefined, 'служебные ключи в поля не попадают');
  assert.ok(await db('messages').where({ client_id: r.body.client_id, channel: 'site', text: 'Перезвоните после 18:00' }).first());
});

test('сайт: повторная заявка с тем же номером попадает в карточку существующего клиента', async () => {
  const r = await anon().post('/api/leads/incoming?key=site-secret').send({ name: 'Чолпон', phone: '+996555333444' });
  assert.equal(r.status, 200);
  assert.equal(r.body.duplicate, true);
  assert.equal((await db('deals').where({ client_id: r.body.client_id })).length, 1);
});

test('сайт: клиент из WhatsApp, оставивший заявку на сайте, не дублируется', async () => {
  const r = await anon().post('/api/leads/incoming').set('X-Api-Key', 'site-secret').send({ phone: '0555 000 001' });
  assert.equal(r.body.client_id, waClient);
});

// ---------- Inbox ----------
test('inbox: менеджер видит только свои диалоги, РОП — все', async () => {
  const mine = (await team.m1.get('/api/conversations')).body.conversations;
  const all = (await team.rop.get('/api/conversations')).body.conversations;
  assert.ok(all.length >= mine.length);
  assert.ok(mine.every((c) => c.deal && (c.deal.owner_id === team.m1.user.id || c.deal.owner_id == null)));
  assert.ok(all.some((c) => c.channel === 'instagram'));
  assert.ok(all.some((c) => c.channel === 'site'));
});

test('прочтение сбрасывает счётчик', async () => {
  await signed('/api/webhooks/whatsapp', waMessage('996555000001', 'wamid.A3', 'Жду'));
  await team.m1.post('/api/conversations/read').send({ client_id: waClient });
  assert.equal((await db('conversations').where({ client_id: waClient, channel: 'whatsapp' }).first()).unread, 0);
});
