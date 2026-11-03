// Фоновые задачи сервера
const distribution = require('./services/distribution');

function every(ms, name, fn) {
  let running = false;
  const t = setInterval(async () => {
    if (running) return; // предыдущий запуск ещё не закончился
    running = true;
    try { await fn(); } catch (err) { console.error(`Фоновая задача «${name}»:`, err); } finally { running = false; }
  }, ms);
  t.unref();
  return t;
}

function startJobs() {
  every(15000, 'SLA заявок', distribution.checkSla);
}

module.exports = { startJobs };
