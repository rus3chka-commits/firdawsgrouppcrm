// Внутренняя шина событий CRM: message.received, lead.created, lead.status_changed и др.
// На неё подписаны realtime-рассылка (SSE) и внешние webhook-подписки.
// on(name, fn) — fn(payload); onAny(fn) — fn(name, payload).
const handlers = new Map();
const anyHandlers = [];

function on(name, fn) {
  if (!handlers.has(name)) handlers.set(name, []);
  handlers.get(name).push(fn);
}

function onAny(fn) { anyHandlers.push(fn); }

// Обработчики выполняются асинхронно и не роняют того, кто публикует событие
function publish(name, payload) {
  const calls = (handlers.get(name) || []).map((fn) => () => fn(payload))
    .concat(anyHandlers.map((fn) => () => fn(name, payload)));
  for (const call of calls) {
    Promise.resolve().then(call).catch((err) => console.error(`Ошибка обработчика события ${name}:`, err));
  }
}

module.exports = { on, onAny, publish };
