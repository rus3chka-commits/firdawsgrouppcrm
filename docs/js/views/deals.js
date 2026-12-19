// Список заявок: поиск, фильтры, экспорт в CSV
import { h, clear, fmtMoney, fmtWhen, fmtDate, fmtPhone, errorToast } from '../dom.js';
import { get, qs, exportDeals } from '../api.js';
import { on, seesAll, stageById, userName, carTitle, sourceName } from '../store.js';
import { icon } from '../icons.js';
import { openCard } from './card.js';
import { filterBar, filterParams } from './filters.js';

const state = { stage: '', owner: '', source: '', brand: '', budget_min: '', budget_max: '', tag: '', from: '', to: '', q: '' };

export async function render(root, params) {
  if (params.q !== undefined) state.q = params.q;
  if (params.stage !== undefined) state.stage = params.stage;
  const tbody = h('tbody');
  const total = h('span', { class: 'muted' });
  const empty = h('div', { class: 'empty', hidden: true });
  const table = h('div', { class: 'table-wrap' }, [h('table', { class: 'table' }, [
    h('thead', null, [h('tr', null, ['№', 'Клиент', 'Услуга', 'Бюджет', 'Этап', seesAll() ? 'Менеджер' : null, 'Источник', 'Создана', 'Ближайшая задача']
      .filter(Boolean).map((t) => h('th', { text: t })))]),
    tbody
  ])]);
  const search = h('input', { class: 'input', type: 'search', placeholder: 'Поиск по заявкам', value: state.q, style: { maxWidth: '260px' } });
  let t;
  search.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { state.q = search.value.trim(); load(); }, 300); });
  const csv = h('button', { class: 'btn', title: 'Скачать список для Excel', onclick: () => {
    const cell = (v) => { let s = String(v); if (/^[=@\t\r-]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
    const rows = exportDeals(filterParams(state), (iso) => new Date(iso).toLocaleString('ru-RU'));
    const href = URL.createObjectURL(new Blob(['\ufeff' + rows.map((r) => r.map(cell).join(';')).join('\r\n')], { type: 'text/csv' }));
    h('a', { href, download: `Заявки ${new Date().toISOString().slice(0, 10)}.csv` }).click();
    setTimeout(() => URL.revokeObjectURL(href), 10000);
  } }, [icon('download'), 'CSV']);
  root.append(
    h('div', { class: 'page-head' }, [h('h1', { text: 'Заявки' }), total, search, csv]),
    filterBar(state, () => load(), { stage: true }),
    table,
    empty
  );

  async function load() {
    const p = filterParams(state);
    let deals;
    try { deals = (await get('/api/deals' + qs(p))).deals; } catch (e) { return errorToast(e); }
    total.textContent = `${deals.length} шт.`;
    clear(tbody);
    table.hidden = !deals.length;
    empty.hidden = !!deals.length;
    empty.textContent = 'Заявок по этим условиям нет.';
    const nowIso = new Date().toISOString();
    for (const d of deals) {
      const st = stageById(d.stage_id);
      tbody.appendChild(h('tr', { class: 'click', onclick: () => openCard(d.client_id, d.id) }, [
        h('td', { class: 'muted', text: d.id }),
        h('td', null, [h('div', { text: d.client.name, style: { fontWeight: 600 } }), h('div', { class: 'sm muted', text: fmtPhone(d.client.phones[0]) || (d.client.instagram_username ? '@' + d.client.instagram_username : '') })]),
        h('td', { text: carTitle(d.fields) || '—' }),
        h('td', { class: 'nowrap', text: fmtMoney(d.fields.budget_usd) || '—' }),
        h('td', null, [st ? h('span', { class: 'row nowrap' }, [h('span', { class: 'dot', style: { background: st.color } }), st.name]) : '—']),
        seesAll() ? h('td', { class: d.owner_id ? '' : 'muted', text: userName(d.owner_id) }) : null,
        h('td', { text: sourceName(d.source) }),
        h('td', { class: 'nowrap', text: fmtDate(d.created_at) }),
        h('td', { class: 'sm ' + (d.next_task && d.next_task.due_at <= nowIso ? 'danger-text' : '') }, d.next_task ? [fmtWhen(d.next_task.due_at), h('div', { class: 'muted', text: d.next_task.title })] : ['—'])
      ]));
    }
  }

  let rt;
  const reload = () => { clearTimeout(rt); rt = setTimeout(load, 800); };
  const unsubs = [on('rt:deal', reload), on('rt:client', reload), on('deals-changed', load)];
  await load();
  return () => unsubs.forEach((u) => u());
}
