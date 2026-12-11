const test = require('node:test');
const assert = require('node:assert/strict');
const { setupTeam } = require('./helpers');

let team, stages;
test.before(async () => {
  team = await setupTeam();
  stages = (await team.admin.get('/api/pipeline')).body.stages;
});

const stageId = (name) => stages.find((s) => s.name === name).id;

test('воронка и поля по умолчанию', async () => {
  const r = await team.m1.get('/api/pipeline');
  assert.deepEqual(r.body.stages.map((s) => s.name), ['Необработанные', 'В работе', 'Недозвон', 'Показ', 'Сделка', 'Долговой ящик']);
  const deal = r.body.stages.find((s) => s.name === 'Сделка');
  assert.ok(deal.is_sale && deal.is_final);
  assert.equal(r.body.stages.find((s) => s.name === 'Долговой ящик').kind, 'hold');
  const payment = r.body.fields.find((f) => f.key === 'payment');
  assert.deepEqual(payment.options, ['Наличные', 'Перевод', 'Рассрочка', 'Кредит']);
  assert.equal(r.body.fields.find((f) => f.key === 'brand').label, 'Модель кресла');
});

let dealA, clientA;
test('менеджер создаёт клиента с заявкой, номер нормализуется', async () => {
  const r = await team.m1.post('/api/deals').send({
    name: 'Бакыт', phones: ['0700 111 222'], city: 'Ош', tags: ['VIP'],
    fields: { brand: 'Premium 4D', payment: 'Рассрочка', show_type: 'В шоуруме', budget_usd: '2 850' }
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  dealA = r.body.deal;
  clientA = r.body.client_id;
  assert.equal(dealA.owner_id, team.m1.user.id);
  assert.equal(dealA.fields.budget_usd, 2850);
  assert.equal(dealA.stage_id, stageId('Необработанные'));
  const c = (await team.m1.get(`/api/clients/${clientA}`)).body.client;
  assert.deepEqual(c.phones, ['+996700111222']);
});

test('дубль по номеру не создаётся', async () => {
  const r = await team.m2.post('/api/deals').send({ name: 'Другой', phones: ['+996700111222'] });
  assert.equal(r.status, 409);
  assert.equal(r.headers['x-existing-client'], String(clientA));
});

test('неверное значение поля отклоняется', async () => {
  const r = await team.m1.patch(`/api/deals/${dealA.id}`).send({ fields: { payment: 'Бартер' } });
  assert.equal(r.status, 400);
});

test('менеджер не видит чужие заявки — проверка на сервере', async () => {
  const list = (await team.m2.get('/api/deals')).body.deals;
  assert.ok(!list.some((d) => d.id === dealA.id));
  assert.equal((await team.m2.get(`/api/clients/${clientA}`)).status, 403);
  assert.equal((await team.m2.get(`/api/deals/${dealA.id}`)).status, 403);
  assert.equal((await team.m2.patch(`/api/deals/${dealA.id}`).send({ stage_id: stageId('В работе') })).status, 403);
});

test('РОП видит все заявки', async () => {
  const list = (await team.rop.get('/api/deals')).body.deals;
  assert.ok(list.some((d) => d.id === dealA.id));
});

let poolDeal;
test('заявка в общем пуле видна всем менеджерам, взять может только один', async () => {
  const r = await team.admin.post('/api/deals').send({ name: 'Из пула', phones: ['0555 000 111'], owner_id: null });
  poolDeal = r.body.deal;
  assert.equal(poolDeal.owner_id, null);
  assert.ok((await team.m1.get('/api/deals')).body.deals.some((d) => d.id === poolDeal.id));
  assert.ok((await team.m2.get('/api/deals')).body.deals.some((d) => d.id === poolDeal.id));
  const [a, b] = await Promise.all([team.m1.post(`/api/deals/${poolDeal.id}/take`), team.m2.post(`/api/deals/${poolDeal.id}/take`)]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
});

test('менеджер не может перераспределять заявки, РОП может', async () => {
  assert.equal((await team.m1.patch(`/api/deals/${dealA.id}`).send({ owner_id: team.m2.user.id })).status, 403);
  const r = await team.rop.patch(`/api/deals/${dealA.id}`).send({ owner_id: team.m2.user.id });
  assert.equal(r.body.deal.owner_id, team.m2.user.id);
  const n = (await team.m2.get('/api/notifications')).body;
  assert.ok(n.notifications.some((x) => x.type === 'deal.assigned'));
  await team.rop.patch(`/api/deals/${dealA.id}`).send({ owner_id: team.m1.user.id });
});

test('смена этапа пишется в ленту, этап «Сделка» — продажа и закрытие', async () => {
  const r = await team.m1.patch(`/api/deals/${dealA.id}`).send({ stage_id: stageId('Показ') });
  assert.equal(r.body.deal.sold_at, null);
  const card = (await team.m1.get(`/api/clients/${clientA}`)).body;
  const ev = card.timeline.find((x) => x.type === 'status');
  assert.equal(ev.payload.to, 'Показ');
  const done = await team.m1.patch(`/api/deals/${dealA.id}`).send({ stage_id: stageId('Сделка') });
  assert.ok(done.body.deal.sold_at);
  assert.ok(done.body.deal.closed_at);
});

test('фильтры: модель кресла, бюджет, тег, поиск по номеру', async () => {
  const get = async (qs) => (await team.rop.get('/api/deals?' + qs)).body.deals.map((d) => d.id);
  assert.ok((await get('brand=premium')).includes(dealA.id));
  assert.ok((await get('budget_min=2000&budget_max=3000')).includes(dealA.id));
  assert.ok(!(await get('budget_min=3000')).includes(dealA.id));
  assert.ok((await get('tag=VIP')).includes(dealA.id));
  assert.ok((await get('q=700111')).includes(dealA.id));
  assert.ok((await get('q=бакыт')).includes(dealA.id));
  assert.ok((await get('owner=pool')).every((id) => id !== dealA.id));
});

test('экспорт в CSV с защитой от формул', async () => {
  await team.m1.post('/api/deals').send({ name: '=HYPERLINK("x")', phones: ['0777 123 123'] });
  const r = await team.rop.get('/api/deals/export.csv');
  assert.equal(r.status, 200);
  assert.match(r.headers['content-type'], /text\/csv/);
  assert.match(r.text, /Модель кресла/);
  assert.match(r.text, /"'=HYPERLINK/);
});

test('заметка попадает в ленту', async () => {
  await team.m1.post(`/api/clients/${clientA}/notes`).send({ text: 'Хочет бежевый цвет' });
  const card = (await team.m1.get(`/api/clients/${clientA}`)).body;
  assert.equal(card.timeline[0].payload.text, 'Хочет бежевый цвет');
});

test('задачи: счётчики «сегодня» и «просрочено»', async () => {
  const past = new Date(Date.now() - 3600e3).toISOString();
  const soon = new Date(Date.now() + 60e3).toISOString();
  await team.m1.post('/api/tasks').send({ title: 'Перезвонить', client_id: clientA, due_at: past });
  await team.m1.post('/api/tasks').send({ title: 'Отправить фото', client_id: clientA, due_at: soon });
  const dayEnd = new Date(Date.now() + 2 * 3600e3).toISOString();
  const r = await team.m1.get('/api/tasks?day_end=' + encodeURIComponent(dayEnd));
  assert.equal(r.body.counts.overdue, 1);
  assert.equal(r.body.counts.today, 1);
  assert.equal(r.body.tasks[0].client_name, 'Бакыт');
  // Чужие задачи менеджер не трогает
  assert.equal((await team.m2.patch(`/api/tasks/${r.body.tasks[0].id}`).send({ done: true })).status, 403);
  const done = await team.m1.patch(`/api/tasks/${r.body.tasks[0].id}`).send({ done: true });
  assert.ok(done.body.task.done_at);
});

test('воронку настраивает только админ; этап с заявками скрывается, а не удаляется', async () => {
  assert.equal((await team.rop.put('/api/pipeline/stages').send({ stages })).status, 403);
  const without = stages.filter((s) => s.name !== 'Сделка').concat([{ name: 'Отказ', color: '#123456', kind: 'lost', is_final: true }]);
  const r = await team.admin.put('/api/pipeline/stages').send({ stages: without });
  assert.equal(r.status, 200);
  const hidden = r.body.stages.find((s) => s.name === 'Сделка');
  assert.equal(hidden.active, false);
  assert.ok(r.body.stages.some((s) => s.name === 'Отказ'));
});

test('поля сделки настраивает админ', async () => {
  const fields = (await team.admin.get('/api/pipeline?all=1')).body.fields;
  fields.push({ key: 'serial', label: 'Серийный номер кресла', type: 'text' });
  const r = await team.admin.put('/api/pipeline/fields').send({ fields });
  assert.ok(r.body.fields.some((f) => f.key === 'serial'));
  const p = await team.m1.patch(`/api/deals/${dealA.id}`).send({ fields: { serial: 'FG-2026-0001' } });
  assert.equal(p.body.deal.fields.serial, 'FG-2026-0001');
});

test('удалить клиента может только админ', async () => {
  assert.equal((await team.rop.del(`/api/clients/${clientA}`)).status, 403);
});
