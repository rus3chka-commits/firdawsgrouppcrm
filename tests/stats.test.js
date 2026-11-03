const test = require('node:test');
const assert = require('node:assert/strict');
const { setupTeam, db } = require('./helpers');

let team, stages;
test.before(async () => {
  team = await setupTeam();
  stages = (await team.admin.get('/api/pipeline')).body.stages;
  const sale = stages.find((s) => s.name === 'Договор и предоплата').id;
  // m1: 2 заявки, одна продана; m2: 1 заявка; одна в пуле из Instagram
  const a = await team.m1.post('/api/deals').send({ name: 'А', phones: ['0700 100 001'], source: 'whatsapp', fields: { budget_usd: 30000 } });
  await team.m1.post('/api/deals').send({ name: 'Б', phones: ['0700 100 002'], source: 'site' });
  await team.m2.post('/api/deals').send({ name: 'В', phones: ['0700 100 003'], source: 'whatsapp' });
  await team.admin.post('/api/deals').send({ name: 'Г', phones: ['0700 100 004'], source: 'instagram', owner_id: null });
  await team.m1.patch(`/api/deals/${a.body.deal.id}`).send({ stage_id: sale });
  await db('deals').where({ id: a.body.deal.id }).update({ first_response_at: new Date(new Date(a.body.deal.created_at).getTime() + 120000).toISOString() });
  await team.m1.post('/api/tasks').send({ title: 'Просрочено', due_at: new Date(Date.now() - 60000).toISOString() });
});

test('сводка РОПа: заявки, продажи, конверсия, пул, скорость ответа', async () => {
  const r = (await team.rop.get('/api/stats/overview')).body;
  assert.equal(r.totals.new_leads, 4);
  assert.equal(r.totals.sold, 1);
  assert.equal(r.totals.sales_amount, 30000);
  assert.equal(r.totals.conversion, 0.25);
  assert.equal(r.totals.pool, 1);
  assert.equal(r.totals.overdue_tasks, 1);
  assert.equal(r.totals.response_median_sec, 120);
  const m1 = r.by_manager.find((x) => x.user_id === team.m1.user.id);
  assert.equal(m1.leads, 2);
  assert.equal(m1.sold, 1);
  assert.equal(m1.conversion, 0.5);
  assert.equal(m1.overdue_tasks, 1);
  const wa = r.by_source.find((x) => x.source === 'whatsapp');
  assert.equal(wa.leads, 2);
  assert.equal(wa.sold, 1);
  assert.ok(r.funnel.length >= 9);
});

test('менеджер видит только свою статистику', async () => {
  const r = (await team.m2.get('/api/stats/overview')).body;
  assert.equal(r.totals.new_leads, 1);
  assert.equal(r.by_manager.length, 1);
  assert.equal(r.by_manager[0].user_id, team.m2.user.id);
  assert.equal(r.totals.pool, null);
});

test('план продаж: задаёт РОП, менеджер не может', async () => {
  const month = new Date().toISOString().slice(0, 7);
  const body = { month, team: { count: 10, amount: 300000 }, managers: { [team.m1.user.id]: { count: 4, amount: 120000 } } };
  assert.equal((await team.m1.put('/api/settings/plan').send(body)).status, 403);
  const r = await team.rop.put('/api/settings/plan').send(body);
  assert.equal(r.body.plan.team.count, 10);
  const s = (await team.rop.get('/api/stats/overview')).body;
  assert.equal(s.plan.team.amount, 300000);
  const mine = (await team.m1.get('/api/stats/overview')).body;
  assert.deepEqual(Object.keys(mine.plan.managers), [String(team.m1.user.id)]);
});

test('статус каналов виден только админу', async () => {
  assert.equal((await team.rop.get('/api/settings/channels')).status, 403);
  const r = (await team.admin.get('/api/settings/channels')).body;
  assert.match(r.whatsapp.webhook, /\/api\/webhooks\/whatsapp$/);
  assert.equal(r.telephony.provider, 'mock');
});
