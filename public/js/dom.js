// Помощники для DOM, форматирования, окон и уведомлений

// h('div', { class: 'x', onclick }, [детские узлы или строки])
export function h(tag, attrs, children) {
  const n = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k === 'html') n.innerHTML = v; // только для своих иконок, никогда для данных
      else if (k === 'style' && typeof v === 'object') {
        // CSS-переменные (--x) задаются только через setProperty
        for (const [p, val] of Object.entries(v)) if (p.startsWith('--')) n.style.setProperty(p, val); else n.style[p] = val;
      }
      else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v;
      else if (v === true) n.setAttribute(k, '');
      else n.setAttribute(k, v);
    }
  }
  for (const c of [].concat(children ?? [])) {
    if (c == null || c === false) continue;
    n.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
  return n;
}

export const $ = (sel, root = document) => root.querySelector(sel);
export function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); return node; }

// ---------- форматирование ----------
const MONTHS = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const pad = (n) => String(n).padStart(2, '0');

function dayDiff(d) {
  const a = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const t = new Date();
  const b = new Date(t.getFullYear(), t.getMonth(), t.getDate());
  return Math.round((a - b) / 864e5);
}

export function fmtWhen(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return '';
  const diff = dayDiff(d);
  const day = diff === 0 ? 'Сегодня' : diff === 1 ? 'Завтра' : diff === -1 ? 'Вчера'
    : d.getDate() + ' ' + MONTHS[d.getMonth()] + (d.getFullYear() !== new Date().getFullYear() ? ' ' + d.getFullYear() : '');
  return `${day}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

export function fmtMoney(n) {
  if (n == null || n === '' || !isFinite(n)) return '';
  return '$' + Math.round(Number(n)).toLocaleString('ru-RU');
}

// 75 → «1:15», 3725 → «1:02:05»
export function fmtDuration(sec) {
  sec = Math.max(0, Math.round(sec || 0));
  const hh = Math.floor(sec / 3600), mm = Math.floor((sec % 3600) / 60), ss = sec % 60;
  return hh ? `${hh}:${pad(mm)}:${pad(ss)}` : `${mm}:${pad(ss)}`;
}

// Сколько прошло: «3 мин», «2 ч 5 мин», «4 дн»
export function fmtAgo(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return 'меньше минуты';
  if (m < 60) return `${m} мин`;
  const hrs = Math.floor(m / 60);
  if (hrs < 24) return `${hrs} ч ${m % 60} мин`;
  return `${Math.floor(hrs / 24)} дн`;
}

export function fmtPhone(e164) {
  if (!e164) return '';
  const m = /^\+996(\d{3})(\d{3})(\d{3})$/.exec(e164);
  return m ? `+996 ${m[1]} ${m[2]} ${m[3]}` : e164;
}

export function toLocalInput(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function initials(name) {
  return String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((s) => s[0].toUpperCase()).join('');
}

// ---------- окна ----------
export function modal({ title, body, actions = [], onClose, wide = false }) {
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey); onClose && onClose(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const box = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', style: wide ? { width: 'min(760px, 100%)' } : null }, [
    h('div', { class: 'modal-head' }, [h('h2', { text: title }), h('button', { class: 'btn ghost icon', 'aria-label': 'Закрыть', onclick: close, text: '×' })]),
    h('div', { class: 'modal-body' }, body),
    actions.length ? h('div', { class: 'modal-foot' }, actions) : null
  ]);
  const back = h('div', { class: 'modal-backdrop', onmousedown: (e) => { if (e.target === back) close(); } }, [box]);
  document.body.appendChild(back);
  document.addEventListener('keydown', onKey);
  const first = box.querySelector('input, select, textarea');
  if (first) setTimeout(() => first.focus(), 30);
  return { close, box };
}

export function confirmDialog(text, { ok = 'Да', danger = false } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const m = modal({
      title: 'Подтвердите',
      body: [h('p', { text })],
      onClose: () => { if (!done) resolve(false); },
      actions: [
        h('button', { class: 'btn', text: 'Отмена', onclick: () => m.close() }),
        h('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), text: ok, onclick: () => { done = true; m.close(); resolve(true); } })
      ]
    });
  });
}

export function toast(title, text = '', { type = '', onClick, sticky = false, timeout = 8000 } = {}) {
  const t = h('div', { class: 'toast ' + type, role: 'status' }, [h('div', { class: 't-title', text: title }), text ? h('div', { class: 't-text', text }) : null]);
  t.addEventListener('click', () => { t.remove(); onClick && onClick(); });
  document.getElementById('toasts').appendChild(t);
  if (!sticky) setTimeout(() => t.remove(), timeout);
  return t;
}

export function errorToast(err) {
  toast('Ошибка', err && err.message ? err.message : String(err), { type: 'danger' });
}

// Кнопка, которая блокируется, пока идёт запрос
export async function busy(btn, fn) {
  btn.disabled = true;
  try { return await fn(); } catch (e) { errorToast(e); } finally { btn.disabled = false; }
}
