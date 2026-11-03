// Распределение заявок (РОП и админ): правило, SLA, кто на линии и сколько у кого заявок
import { h, clear, fmtWhen, errorToast, toast, busy, initials } from '../dom.js';
import { get, put } from '../api.js';
import { store, on } from '../store.js';

const MODES = [
  ['round_robin', 'По очереди', 'Заявки по кругу между менеджерами на линии.'],
  ['least_loaded', 'По наименьшей загрузке', 'Тому, у кого меньше всего открытых заявок.'],
  ['sticky', 'Закрепление за знакомым менеджером', 'Повторное обращение — тому, кто уже вёл клиента. Если он не на линии — по очереди.']
];

export async function render(root) {
  const box = h('div', { class: 'stack' });
  root.append(h('div', { class: 'page-head' }, [h('h1', { text: 'Распределение заявок' })]), box);

  async function load() {
    let d;
    try { d = await get('/api/settings/distribution'); } catch (e) { return errorToast(e); }
    const mode = d.distribution.mode;
    const radios = MODES.map(([v, title, hint]) => h('label', { class: 'row', style: { alignItems: 'flex-start', cursor: 'pointer', padding: '8px 0' } }, [
      h('input', { type: 'radio', name: 'mode', value: v, checked: v === mode, style: { marginTop: '4px' } }),
      h('div', null, [h('div', { text: title, style: { fontWeight: 500 } }), h('div', { class: 'sm muted', text: hint })])
    ]));
    const sla = h('input', { class: 'input', type: 'number', min: 1, max: 240, value: d.distribution.sla_minutes, style: { width: '120px' } });
    const save = h('button', { class: 'btn primary', text: 'Сохранить' });
    save.addEventListener('click', () => busy(save, async () => {
      const m = radios.map((r) => r.querySelector('input')).find((i) => i.checked).value;
      const r = await put('/api/settings/distribution', { mode: m, sla_minutes: Number(sla.value) });
      store.sla_minutes = r.distribution.sla_minutes;
      toast('Сохранено', 'Новые заявки распределяются по новым правилам.', { type: 'success' });
    }));

    const online = d.managers.filter((m) => m.online).length;
    clear(box).append(
      h('div', { class: 'stats' }, [
        h('div', { class: 'stat good' }, [h('div', { class: 'num', text: `${online} из ${d.managers.length}` }), h('div', { class: 'cap', text: 'Менеджеров на линии' })]),
        h('div', { class: 'stat' + (d.pool ? ' alert' : '') }, [h('div', { class: 'num', text: d.pool }), h('div', { class: 'cap', text: 'Заявок в общем пуле' })]),
        h('div', { class: 'stat' }, [h('div', { class: 'num', text: d.managers.reduce((s, m) => s + m.pending, 0) }), h('div', { class: 'cap', text: 'Ждут подтверждения' })])
      ]),
      h('div', { class: 'card card-pad' }, [
        h('h3', { text: 'Правило' }), ...radios,
        h('div', { class: 'field', style: { marginTop: '12px' } }, [
          h('label', { text: 'SLA: сколько минут менеджер может не принимать заявку' }),
          h('div', { class: 'row' }, [sla, h('span', { class: 'muted sm', text: 'Потом заявка уходит следующему, а РОП получает уведомление.' })])
        ]),
        h('div', { class: 'row', style: { marginTop: '14px' } }, [save])
      ]),
      h('div', { class: 'table-wrap' }, [h('table', { class: 'table', style: { minWidth: '520px' } }, [
        h('thead', null, [h('tr', null, ['Менеджер', 'Статус', 'В работе', 'Ждут подтверждения'].map((t) => h('th', { text: t })))]),
        h('tbody', null, d.managers.map((m) => h('tr', null, [
          h('td', null, [h('span', { class: 'row' }, [h('span', { class: 'avatar' + (m.online ? ' online' : ''), text: initials(m.name) }), m.name])]),
          h('td', null, [h('span', { class: 'badge ' + (m.online ? 'success' : ''), text: m.online ? 'На линии' : 'Не на линии' }), m.online_at ? h('div', { class: 'sm faint', text: 'с ' + fmtWhen(m.online_at) }) : null]),
          h('td', { text: m.open_deals }),
          h('td', { class: m.pending ? 'danger-text' : '', text: m.pending })
        ])))
      ])])
    );
  }

  let t;
  const reload = () => { clearTimeout(t); t = setTimeout(load, 600); };
  const unsubs = [on('rt:user', reload), on('rt:deal', reload)];
  await load();
  return () => unsubs.forEach((u) => u());
}
