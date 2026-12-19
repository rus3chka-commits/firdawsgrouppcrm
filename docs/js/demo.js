// Демо-режим: та же логика, но данные выдуманные и живут только в памяти вкладки
const CRM = globalThis.CRM;
let state = null;
let userId = null;

const ctx = {
  features: () => ({ whatsapp: true, instagram: true }), send: () => 'demo-' + Math.random(), igProfile: () => null, ownIds: () => [], random: () => String(Math.random()).slice(2), sha256: (x) => x,
  media() { throw CRM.HttpError(400, 'В демо вложений нет'); },
  channels: () => ({ demo: true, hook_key: 'ключ-из-вашей-таблицы', site_key: 'ключ-сайта', whatsapp: false, instagram: false, last_hook: '', keys: [] }),
  saveChannels() { throw CRM.HttpError(400, 'В демо каналы не подключаются'); }
};

// Изменения применяются, только если запрос прошёл без ошибки — как в таблице
function run(fn) {
  const s = new CRM.Store((t) => JSON.parse(JSON.stringify(state.tables[t] || [])), state.meta);
  const r = fn(s);
  for (const t of s.finish()) state.tables[t] = s.rows(t);
  state.meta = s.meta;
  return r;
}

function seed() {
  state = { tables: {}, meta: null };
  const ago = (min) => new Date(Date.now() - min * 60000).toISOString();
  run((s) => {
    CRM.ensureDefaults(s);
    s.insert('users', { login: 'demo', name: 'Демо-администратор', role: 'admin', active: true });
    for (const [login, name] of [['aibek', 'Айбек'], ['aizhan', 'Айжан'], ['nurlan', 'Нурлан']]) s.insert('users', { login, name, role: 'manager', active: true, online: login !== 'nurlan', online_at: ago(120) });
  });
  userId = 1;
  const list = [
    ['whatsapp', 'Азамат', '+996555010101', 'Здравствуйте! Сколько стоит массажное кресло?', 'iRest A306', 1800, 1, 12],
    ['instagram', 'Мээрим', null, 'Есть рассрочка?', 'Bodo Palladium', 2500, 2, 60],
    ['whatsapp', 'Бакыт', '+996700020202', 'Можно посмотреть в шоуруме?', 'iRest A306', 1900, 4, 300],
    ['site', 'Гульнара', '+996777030303', 'Нужно кресло для мамы', '', null, 3, 900],
    ['instagram', 'Эрлан', null, 'Беру, куда перевести оплату?', 'Bodo Excellence', 3200, 5, 2000],
    ['whatsapp', 'Самара', '+996550040404', 'Добрый день, какие есть модели?', '', null, 1, 3]
  ];
  list.forEach(([channel, name, phone, text, brand, budget, stage, min], i) => {
    const r = run((s) => {
      const x = CRM.receive(s, { channel, name, phone, text, externalConvId: phone || 'ig-' + i, instagramId: phone ? null : 'ig-' + i, instagramUsername: phone ? null : 'client_' + i, fields: brand ? { brand, budget_usd: budget } : {} });
      return x.deal.id;
    });
    const admin = state.tables.users[0];
    if (stage > 1) run((s) => { const d = s.rows('deals').find((x) => x.id === r); CRM.handle(s, ctx, s.rows('users').find((u) => u.id === d.owner_id) || admin, 'POST', `/api/deals/${r}/take`); CRM.handle(s, ctx, admin, 'PATCH', '/api/deals/' + r, { stage_id: stage }); });
    // Сдвигаем время, чтобы заявки выглядели поступившими раньше
    run((s) => {
      const d = s.rows('deals').find((x) => x.id === r);
      s.update('deals', d, { created_at: ago(min), first_response_at: d.first_response_at ? ago(min - Math.min(2, min / 2)) : null });
      for (const m of s.rows('messages')) if (m.client_id === d.client_id) s.update('messages', m, { created_at: ago(min) });
      for (const c of s.rows('conversations')) if (c.client_id === d.client_id) s.update('conversations', c, { last_inbound_at: ago(min), last_message_at: ago(min), unread: stage > 1 ? 0 : 1 });
    });
  });
  run((s) => CRM.handle(s, ctx, state.tables.users[0], 'POST', '/api/tasks', { title: 'Перезвонить по рассрочке', client_id: 2, deal_id: 2, due_at: new Date(Date.now() + 3600e3).toISOString() }));
}

export function demoRequest(req) {
  if (!state) seed();
  let data = null, fail = null;
  const me = (s) => s.rows('users').find((u) => u.id === userId);
  if (req.action === 'api') {
    try { data = run((s) => CRM.handle(s, ctx, me(s), req.method, req.path, JSON.parse(JSON.stringify(req.body || {})))); } catch (e) { fail = e; }
  }
  const s = { rows: (t) => JSON.parse(JSON.stringify(state.tables[t] || [])) };
  return { status: fail ? fail.status || 500 : 200, error: fail && fail.message, existingClient: fail && fail.existingClient, data, user_id: userId, features: ctx.features(), sync: CRM.sync(s, me(s), req.since || 0, state.meta) };
}
