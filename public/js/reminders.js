// Напоминания по задачам: счётчики «сегодня» / «просрочено», звук и окошко, когда срок наступил
import { get } from './api.js';
import { store, on, emit } from './store.js';
import { toast } from './dom.js';
import { playChime, browserNotify } from './sound.js';
import { openCard } from './views/card.js';

let timer = null;
let lastCounts = { today: 0, overdue: 0 };

function notifiedKey() { return 'crm_notified_' + (store.me ? store.me.id : ''); }
function loadNotified() {
  try { return JSON.parse(localStorage.getItem(notifiedKey())) || {}; } catch (e) { return {}; }
}
function saveNotified(map) {
  try { localStorage.setItem(notifiedKey(), JSON.stringify(map)); } catch (e) { /* приватный режим */ }
}

function dayEnd() {
  const d = new Date();
  d.setHours(24, 0, 0, 0);
  return d.toISOString();
}

export async function checkReminders() {
  if (!store.me) return;
  let data;
  try { data = await get('/api/tasks?day_end=' + encodeURIComponent(dayEnd())); } catch (e) { return; }
  lastCounts = data.counts;
  emit('task-counts', data.counts);
  const notified = loadNotified();
  const nowIso = new Date().toISOString();
  let fired = 0;
  for (const t of data.tasks) {
    if (t.due_at > nowIso || notified[t.id] === t.due_at) continue;
    notified[t.id] = t.due_at;
    fired++;
    const title = 'Напоминание' + (t.client_name ? ': ' + t.client_name : '');
    const open = () => (t.client_id ? openCard(t.client_id, t.deal_id) : (location.hash = '#/tasks'));
    toast(title, t.title, { onClick: open, sticky: true });
    browserNotify(title, t.title, open);
  }
  // Чистим отметки задач, которых уже нет
  const ids = new Set(data.tasks.map((t) => String(t.id)));
  for (const k of Object.keys(notified)) if (!ids.has(k)) delete notified[k];
  saveNotified(notified);
  if (fired) playChime();
}

let unsub = null;
export function startReminders() {
  stopReminders();
  checkReminders();
  timer = setInterval(checkReminders, 30000);
  unsub = on('rt:task', () => checkReminders());
}

export function stopReminders() {
  if (timer) clearInterval(timer);
  if (unsub) unsub();
  timer = null;
  unsub = null;
}
export const taskCounts = () => lastCounts;
