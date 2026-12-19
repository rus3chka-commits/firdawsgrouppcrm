// Обновления: раз в несколько секунд спрашиваем Google, не изменилось ли что-то. Данные применяет api.js.
import { emit } from './store.js';
import { sync } from './api.js';
import { toast } from './dom.js';

const ACTIVE_MS = 12000, HIDDEN_MS = 45000;
let timer = null;
let running = false;
let fails = 0;
let notice = null;

async function tick() {
  clearTimeout(timer);
  try {
    await sync();
    fails = 0;
    if (notice) { notice.remove(); notice = null; }
  } catch (e) {
    if (++fails === 3 && running) notice = toast('Нет связи с Google', 'Новые сообщения появятся, когда связь вернётся.', { sticky: true, type: 'danger' });
  }
  if (running) { clearTimeout(timer); timer = setTimeout(tick, document.hidden ? HIDDEN_MS : Math.min(ACTIVE_MS * (fails + 1), 60000)); }
}
document.addEventListener('visibilitychange', () => { if (running && !document.hidden) tick(); });

export function connectRealtime() {
  running = true;
  fails = 0;
  emit('rt:open');
  clearTimeout(timer);
  timer = setTimeout(tick, ACTIVE_MS);
}
export function disconnectRealtime() { running = false; clearTimeout(timer); }
