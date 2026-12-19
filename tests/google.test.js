// Версия для GitHub Pages + Google Таблицы
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { makeGas } = require('./gas-mock');

const KEY = 'a'.repeat(64);
const wa = (from, text, id, extra = {}) => ({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: {
  contacts: [{ wa_id: from, profile: { name: 'Азамат' } }], messages: [{ from, id, type: 'text', text: { body: text }, timestamp: String(Math.floor(Date.now() / 1000)), ...extra }]
} }] }] });

function start(opts) {
  const g = makeGas(opts);
  g.run('setup');
  const code = g.alerts.at(-1).split('\n')[0];
  const r = g.api({ action: 'setup', body: { code, name: 'Босс', login: 'boss', key: KEY } });
  assert.equal(r.status, 200, r.error);
  const as = (token) => {
    const call = (method, p, body, since = 0) => g.api({ action: 'api', token, method, path: p, body, since });
    return { token, call, ok(...a) { const x = call(...a); assert.equal(x.status, 200, x.error); return x.data; }, sync: (since = 0) => g.api({ action: 'sync', token, since }) };
  };
  const admin = as(r.data.token);
  const addUser = (login, role) => {
    admin.ok('POST', '/api/users', { login, name: login, role, key: KEY });
    return as(g.api({ action: 'login', body: { login, key: KEY } }).data.token);
  };
  const hook = (body, key = g.props.get('HOOK_KEY')) => g.post(body, { hook: key });
  return { g, code, admin, addUser, hook };
}

test('Code.gs собран из свежих исходников', () => {
  const file = fs.readFileSync(path.join(__dirname, '../google/Code.gs'), 'utf8').replace(/\r\n/g, '\n');
  assert.ok(file === require('../google/build').out, 'запустите npm run build:google');
});

test('код администратора одноразовый, вход проверяет ключ и ограничивает перебор', () => {
  const { g, code } = start();
  assert.equal(g.api({ action: 'setup', body: { code, login: 'evil', key: KEY } }).status, 403);
  assert.equal(g.api({ action: 'login', body: { login: 'boss', key: 'b'.repeat(64) } }).status, 401);
  for (let i = 0; i < 10; i++) g.api({ action: 'login', body: { login: 'boss', key: 'b'.repeat(64) } });
  assert.equal(g.api({ action: 'login', body: { login: 'boss', key: KEY } }).status, 429);
  assert.equal(g.api({ action: 'sync', token: 'чужой' }).status, 401);
  assert.ok(!JSON.stringify(g.table('Сотрудники').cells).includes(KEY));
});

test('сообщение WhatsApp становится заявкой у менеджера на линии, повтор не дублируется', () => {
  const { g, admin, addUser, hook } = start();
  const m1 = addUser('aibek', 'manager');
  const m2 = addUser('nurlan', 'manager');
  m1.ok('POST', '/api/users/me/online', { online: true });
  const rev = m2.sync().sync.rev;
  assert.equal(hook(wa('996555123456', '=IMPORTXML("http://evil")', 'm1')).type, 'html');
  hook(wa('996555123456', '=IMPORTXML("http://evil")', 'm1'));
  hook(wa('996555123456', 'Ещё вопрос', 'm2'));
  const t = admin.sync().sync.tables;
  assert.deepEqual([t.clients.length, t.deals.length, t.messages.length], [1, 1, 2]);
  assert.deepEqual(t.clients[0].phones, ['+996555123456']);
  assert.equal(t.messages[0].text, '=IMPORTXML("http://evil")');
  assert.equal(t.deals[0].owner_id, 2);
  assert.equal(t.conversations[0].unread, 2);
  assert.equal(m1.sync().sync.tables.messages.length, 2);
  // Чужой менеджер не видит клиента ни целиком, ни в изменениях
  for (const x of [m2.sync(0), m2.sync(rev)]) assert.equal(((x.sync.tables.clients) || []).length, 0);
  assert.equal(m2.call('GET', '/api/media/1/0').status, 403);
  assert.equal(m2.call('PATCH', '/api/deals/1', { stage_id: 2 }).status, 403);
  assert.equal(g.table('Не обработано'), undefined);
});

test('webhook без ключа ничего не записывает, проверка адреса Meta проходит', () => {
  const { g, admin, hook } = start();
  hook(wa('996555123456', 'x', 'm1'), 'wrong');
  hook(wa('996555123456', 'x', 'm1'), '');
  assert.equal(admin.sync().sync.tables.clients.length, 0);
  const q = { 'hub.mode': 'subscribe', 'hub.challenge': '123', 'hub.verify_token': g.props.get('HOOK_KEY') };
  assert.equal(g.run('doGet', { parameter: q }).body, '123');
  assert.notEqual(g.run('doGet', { parameter: { ...q, 'hub.verify_token': 'x' } }).body, '123');
});

test('менеджер принимает, заполняет карточку, отвечает клиенту', () => {
  const { g, admin, addUser, hook } = start({ fetch: (url) => (/messages$/.test(url) ? { messages: [{ id: 'out1' }] } : { display_phone_number: '+996', verified_name: 'F' }) });
  const m1 = addUser('aibek', 'manager');
  admin.ok('PUT', '/api/settings/channels', { channel: 'whatsapp', values: { WA_PHONE_ID: '1', WA_TOKEN: 'secret-token-1234' } });
  hook(wa('996555123456', 'Здравствуйте', 'm1'));
  assert.equal(m1.call('POST', '/api/conversations/1/messages', { text: 'hi' }).status, 403);
  m1.ok('POST', '/api/deals/1/take');
  m1.ok('PATCH', '/api/deals/1', { fields: { brand: 'iRest', budget_usd: '1 800' } });
  const r = m1.call('POST', '/api/conversations/1/messages', { text: 'Добрый день!' });
  assert.equal(r.status, 200, r.error);
  assert.equal(g.requests.at(-1).body.to, '996555123456');
  hook({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { statuses: [{ id: 'out1', status: 'read' }] } }] }] });
  m1.ok('PATCH', '/api/deals/1', { stage_id: 5 });
  const t = m1.sync().sync.tables;
  assert.deepEqual({ ...t.deals[0].fields }, { brand: 'iRest', budget_usd: 1800 });
  assert.ok(t.deals[0].sold_at && t.deals[0].closed_at && t.deals[0].first_response_at);
  assert.equal(t.messages[1].status, 'read');
  assert.equal(t.users.some((u) => 'password_hash' in u), false);
  const ch = admin.ok('GET', '/api/settings/channels');
  assert.ok(!JSON.stringify(ch).includes('secret-token'));
  assert.equal(m1.call('GET', '/api/settings/channels').status, 403);
  // Новое обращение после закрытой сделки — новая заявка в той же карточке
  hook(wa('996555123456', 'Хочу ещё одно', 'm3'));
  const t2 = admin.sync().sync.tables;
  assert.deepEqual([t2.clients.length, t2.deals.length], [1, 2]);
  g.run('cron');
  assert.equal(g.table('Обзор заявок').cells[1][1], 'Азамат');
});

test('неудачная отправка сохраняется со статусом «не доставлено»', () => {
  const { admin, hook } = start();
  hook(wa('996555123456', 'Здравствуйте', 'm1'));
  const r = admin.call('POST', '/api/conversations/1/messages', { text: 'Ответ' });
  assert.equal(r.status, 502);
  assert.equal(r.sync.tables.messages.at(-1).status, 'failed');
});

test('Instagram: webhook и опрос не дублируют сообщения, ответ из приложения попадает в ленту', () => {
  const at = new Date(Date.now() + 1000);
  at.setMilliseconds(0);
  const fetch = (url) => {
    if (/conversations/.test(url)) return { data: [{ messages: { data: [
      { id: 'p1', created_time: at.toISOString(), from: { id: '77', username: 'meerim' }, to: { data: [{ id: 'ACC' }] }, message: 'Есть рассрочка?' },
      { id: 'p2', created_time: new Date(at.getTime() + 60000).toISOString(), from: { id: 'ACC' }, to: { data: [{ id: '77' }] }, message: 'Да, есть' },
      { id: 'old', created_time: '2020-01-01T00:00:00+0000', from: { id: '88', username: 'old' }, to: { data: [{ id: 'ACC' }] }, message: 'старое' }] } }] };
    if (/instagram_business_account/.test(url)) return { name: 'P', instagram_business_account: { id: 'ACC' } };
    if (/fields=name,username/.test(url)) return { name: 'Мээрим', username: 'meerim' };
    return { success: true };
  };
  const { g, admin } = start({ fetch });
  admin.ok('PUT', '/api/settings/channels', { channel: 'instagram', values: { IG_PAGE_ID: 'PAGE', IG_TOKEN: 't' } });
  g.post({ object: 'instagram', entry: [{ messaging: [{ sender: { id: '77' }, recipient: { id: 'ACC' }, timestamp: at.getTime() + 300, message: { mid: 'w1', text: 'Есть рассрочка?' } }] }] }, { hook: g.props.get('HOOK_KEY') });
  g.run('cron');
  g.run('cron');
  const t = admin.sync().sync.tables;
  assert.deepEqual([t.clients.length, t.deals.length, t.messages.length], [1, 1, 2]);
  assert.equal(t.clients[0].instagram_username, 'meerim');
  assert.equal(t.messages[1].direction, 'out');
});

test('непринятая вовремя заявка уходит другому, прежний менеджер её больше не видит', () => {
  const { g, admin, addUser, hook } = start();
  const m1 = addUser('aibek', 'manager');
  const m2 = addUser('nurlan', 'manager');
  m1.ok('POST', '/api/users/me/online', { online: true });
  hook(wa('996555123456', 'Здравствуйте', 'm1'));
  m2.ok('POST', '/api/users/me/online', { online: true });
  const rev = m1.sync().sync.rev;
  // Срок прошёл
  const past = new Date(Date.now() - 1000).toISOString();
  const sh = g.table('Заявки');
  sh.cells[1][sh.cells[0].indexOf('Принять до')] = past;
  const meta = JSON.parse(g.props.get('META'));
  meta.next_sla = past;
  g.props.set('META', JSON.stringify(meta));
  g.cache.clear();
  const r = m1.sync(rev).sync;
  assert.equal(r.full, true);
  assert.equal(r.tables.deals.length, 0);
  assert.equal(m2.sync().sync.tables.deals[0].owner_id, 3);
  assert.equal(admin.sync().sync.tables.deals[0].assign_tries.length, 2);
});

test('ошибка в запросе ничего не записывает, удаление видно всем', () => {
  const { admin, hook } = start();
  hook(wa('996555123456', 'Здравствуйте', 'm1'));
  hook(wa('996555123457', 'Салам', 'm2'));
  const rev = admin.sync().sync.rev;
  assert.equal(admin.call('PATCH', '/api/deals/1', { fields: { brand: 'A' }, stage_id: 999 }).status, 400);
  assert.equal(admin.sync(rev).sync.rev, rev);
  const r = admin.call('DELETE', '/api/clients/1', {}, rev);
  assert.equal(r.sync.full, true);
  assert.deepEqual(r.sync.tables.clients.map((c) => c.id), [2]);
  // Номера удалённых не используются повторно
  hook(wa('996555123458', 'Новый', 'm4'));
  assert.equal(admin.sync().sync.tables.clients[1].id, 3);
});

test('если изменений нет, таблица не открывается', () => {
  const { g, admin } = start();
  const rev = admin.sync().sync.rev;
  const reads = () => [...g.sheets.values()].reduce((a, s) => a + s.reads, 0);
  const before = reads();
  assert.deepEqual(admin.sync(rev).sync.tables, {});
  assert.equal(reads(), before);
});

test('правка в самой таблице доходит до CRM, новая строка получает номер', () => {
  const { g, admin, hook } = start();
  hook(wa('996555123456', 'Здравствуйте', 'm1'));
  const rev = admin.sync().sync.rev;
  const sh = g.table('Клиенты');
  sh.cells[1][1] = 'Исправлено';
  g.run('onEdit', { range: sh.getRange(2, 2) });
  assert.equal(admin.sync(rev).sync.tables.clients[0].name, 'Исправлено');
  sh.getRange(3, 2).setValue('Новый из таблицы');
  g.run('onEdit', { range: sh.getRange(3, 2) });
  assert.equal(admin.sync().sync.tables.clients[1].id, 2);
});

test('сбой записи webhook откладывается и повторяется', () => {
  const { g, admin, hook } = start();
  const sh = g.table('Клиенты');
  sh.cells[0][1] = 'Переименовали';
  hook(wa('996555123456', 'Здравствуйте', 'm1'));
  assert.equal(g.table('Не обработано').getLastRow(), 1);
  sh.cells[0][1] = 'Имя';
  g.run('cron');
  assert.equal(g.table('Не обработано').getLastRow(), 0);
  assert.equal(admin.sync().sync.tables.deals.length, 1);
});

test('заявка с сайта: JSON и обычная форма', () => {
  const { g, admin } = start();
  const site = g.props.get('SITE_KEY');
  assert.equal(JSON.parse(g.post({ phone: '0555 123 456', name: 'Айгуль', budget: '2000', utm_source: 'google' }, { site }).body).ok, true);
  assert.equal(JSON.parse(g.run('doPost', { parameter: { site, phone: '0700111222' }, postData: { contents: 'phone=0700111222' } }).body).ok, true);
  assert.equal(JSON.parse(g.post({ phone: '0555123456' }, { site: 'x' }).body).status, 401);
  const t = admin.sync().sync.tables;
  assert.equal(t.deals.length, 2);
  assert.equal(t.deals[0].fields.budget_usd, 2000);
});
