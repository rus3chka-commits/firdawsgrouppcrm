// Поток событий с сервера (SSE). EventSource сам переподключается при обрыве.
import { emit } from './store.js';

let es = null;
const EVENTS = ['deal', 'client', 'task', 'notification', 'user', 'pipeline', 'call', 'after_call', 'message'];

export function connectRealtime() {
  if (es) es.close();
  es = new EventSource('/api/stream', { withCredentials: true });
  for (const name of EVENTS) {
    es.addEventListener(name, (e) => {
      let data = null;
      try { data = JSON.parse(e.data); } catch (err) { return; }
      emit('rt:' + name, data);
    });
  }
  es.onopen = () => emit('rt:open');
  es.onerror = () => emit('rt:error');
}

export function disconnectRealtime() {
  if (es) es.close();
  es = null;
}
