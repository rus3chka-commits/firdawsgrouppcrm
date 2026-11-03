// Обновления в реальном времени через Server-Sent Events.
// Браузер держит GET /api/stream, сервер шлёт события только тем, кому их положено видеть.
const { db } = require('../db');
const bus = require('./bus');
const { seesAll } = require('./auth');

const conns = new Set(); // { res, user }

function connect(req, res) {
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no' // nginx не должен буферизовать поток
  });
  res.flushHeaders();
  res.write('retry: 3000\n\n');
  const conn = { res, user: req.user };
  conns.add(conn);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => { clearInterval(ping); conns.delete(conn); });
}

function send(filter, event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const c of conns) if (filter(c.user)) c.res.write(msg);
}

const everyone = () => true;

// Заявку видят РОП/админ, её ответственный, прошлый ответственный, а заявку из пула — все менеджеры
function dealAudience(ownerIds) {
  return (u) => seesAll(u) || ownerIds.includes(u.id) || (ownerIds.includes(null) && u.role === 'manager');
}

bus.on('deal.changed', ({ deal, previous_owner_id }) => {
  const owners = [deal.owner_id ?? null];
  if (previous_owner_id !== undefined) owners.push(previous_owner_id ?? null);
  send(dealAudience(owners), 'deal', { id: deal.id, client_id: deal.client_id });
});

bus.on('deal.removed', ({ dealId }) => send(everyone, 'deal', { id: dealId, removed: true }));

bus.on('client.changed', async ({ clientId }) => {
  const [deals, client] = await Promise.all([
    db('deals').where({ client_id: clientId }).pluck('owner_id'),
    db('clients').where({ id: clientId }).first('owner_id')
  ]);
  const owners = deals.map((x) => x ?? null).concat(client ? [client.owner_id] : []);
  send(dealAudience(owners), 'client', { id: clientId });
});

bus.on('notification', ({ userId, notification }) => send((u) => u.id === userId, 'notification', notification));

bus.on('task.changed', ({ task }) => send((u) => seesAll(u) || u.id === task.user_id, 'task', { id: task.id }));

for (const name of ['user.online', 'user.updated']) {
  bus.on(name, ({ user }) => send(everyone, 'user', user));
}

bus.on('pipeline.changed', () => send(everyone, 'pipeline', {}));

// Адресное событие одному сотруднику (например, форма после звонка)
bus.on('user.event', ({ userId, event, data }) => send((u) => u.id === userId, event, data));

module.exports = { connect, send, connections: () => conns.size };
