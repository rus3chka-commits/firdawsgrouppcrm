// Журнал звонков: менеджер — свои, РОП и админ — все, с прослушиванием записей
import { h, clear, fmtWhen, fmtPhone, fmtDuration, errorToast } from '../dom.js';
import { get, qs } from '../api.js';
import { store, on, seesAll, managers, userName, lineName } from '../store.js';
import { icon } from '../icons.js';
import { openCard } from './card.js';
import { openIncomingCall } from '../calls.js';

const STATUS = { answered: ['Отвечен', 'success'], missed: ['Пропущен', 'danger'], busy: ['Занято', 'warning'], failed: ['Не удался', 'danger'], initiated: ['Соединение', 'primary'] };
const state = { user: '', direction: '', status: '' };

export async function render(root) {
  const tbody = h('tbody');
  const sel = (key, options) => {
    const s = h('select', { class: 'select' }, options.map(([v, t]) => h('option', { value: v, text: t })));
    s.value = state[key];
    s.addEventListener('change', () => { state[key] = s.value; load(); });
    return s;
  };
  root.append(
    h('div', { class: 'page-head' }, [h('h1', { text: 'Звонки' }),
      store.features.telephony === 'manual' ? h('button', { class: 'btn', onclick: openIncomingCall }, [icon('arrowIn'), 'Записать входящий']) : null]),
    h('div', { class: 'filters' }, [
      seesAll() ? sel('user', [['', 'Все менеджеры'], ...managers().map((u) => [String(u.id), u.name])]) : null,
      sel('direction', [['', 'Все направления'], ['in', 'Входящие'], ['out', 'Исходящие']]),
      sel('status', [['', 'Любой статус'], ['answered', 'Отвеченные'], ['missed', 'Пропущенные']])
    ]),
    h('div', { class: 'table-wrap' }, [h('table', { class: 'table' }, [
      h('thead', null, [h('tr', null, ['Когда', '', 'Клиент', seesAll() ? 'Менеджер' : null, 'Статус', 'Длительность', 'Итог', 'Запись'].filter((x) => x !== null).map((t) => h('th', { text: t })))]),
      tbody
    ])])
  );

  async function load() {
    let data;
    try { data = await get('/api/calls' + qs(state)); } catch (e) { return errorToast(e); }
    clear(tbody);
    if (!data.calls.length) tbody.appendChild(h('tr', null, [h('td', { colspan: 8, class: 'muted', text: 'Звонков пока нет' })]));
    for (const c of data.calls) {
      const [st, cls] = c.status === 'initiated' && c.provider === 'manual' ? ['Итог не отмечен', 'warning'] : STATUS[c.status] || [c.status, ''];
      tbody.appendChild(h('tr', { class: c.client_id ? 'click' : '', onclick: (e) => { if (c.client_id && !e.target.closest('audio')) openCard(c.client_id, c.deal_id); } }, [
        h('td', { class: 'nowrap', text: fmtWhen(c.started_at || c.created_at) }),
        h('td', { title: c.direction === 'in' ? 'Входящий' : 'Исходящий' }, [icon(c.direction === 'in' ? 'arrowIn' : 'arrowOut')]),
        h('td', null, [h('div', { text: c.client_name || '—', style: { fontWeight: 500 } }), h('div', { class: 'sm muted', text: fmtPhone(c.client_phone) + (c.line ? ' · линия ' + lineName(c.line) : '') })]),
        seesAll() ? h('td', { text: c.user_id ? userName(c.user_id) : '—' }) : null,
        h('td', null, [h('span', { class: 'badge ' + cls, text: st })]),
        h('td', { text: c.duration ? fmtDuration(c.duration) : '—' }),
        h('td', { class: 'sm' }, [c.result || '—', c.comment ? h('div', { class: 'muted', text: c.comment }) : null]),
        h('td', null, [c.has_recording ? h('audio', { controls: true, preload: 'none', src: `/api/calls/${c.id}/recording`, style: { width: '220px', height: '32px' } }) : h('span', { class: 'muted', text: '—' })])
      ]));
    }
  }

  let t;
  const unsubs = [on('rt:client', () => { clearTimeout(t); t = setTimeout(load, 800); })];
  await load();
  return () => unsubs.forEach((u) => u());
}
