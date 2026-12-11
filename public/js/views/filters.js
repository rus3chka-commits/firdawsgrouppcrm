// Панель фильтров: менеджер, источник, модель кресла, бюджет, тег, период, этап.
// Значения хранятся в объекте state, при изменении вызывается onChange.
import { h } from '../dom.js';
import { get } from '../api.js';
import { store, seesAll, managers, activeStages, SOURCE_NAMES } from '../store.js';

let tagsCache = null;

export function filterBar(state, onChange, { stage = false } = {}) {
  const changed = () => onChange(state);
  const sel = (key, options, label) => {
    const s = h('select', { class: 'select', 'aria-label': label }, options.map(([v, t]) => h('option', { value: v, text: t })));
    s.value = state[key] || '';
    s.addEventListener('change', () => { state[key] = s.value; changed(); });
    return s;
  };
  const inp = (key, attrs) => {
    const i = h('input', { class: 'input', ...attrs });
    i.value = state[key] || '';
    let t;
    i.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { state[key] = i.value.trim(); changed(); }, 350); });
    return i;
  };

  const owners = seesAll()
    ? [['', 'Все менеджеры'], ['pool', 'Общий пул'], ...managers().map((u) => [String(u.id), u.name])]
    : [['', 'Мои и пул'], [String(store.me.id), 'Только мои'], ['pool', 'Общий пул']];

  const tagSel = sel('tag', [['', 'Любой тег']], 'Тег');
  const loadTags = async () => {
    if (!tagsCache) tagsCache = (await get('/api/clients?tags=1')).tags;
    for (const t of tagsCache) tagSel.appendChild(h('option', { value: t, text: t }));
    tagSel.value = state.tag || '';
  };
  loadTags().catch(() => {});

  // Даты из полей ввода переводим в границы суток по местному времени
  const dateInput = (key, label) => {
    const i = h('input', { class: 'input', type: 'date', 'aria-label': label, title: label });
    i.value = state[key + '_date'] || '';
    i.addEventListener('change', () => {
      state[key + '_date'] = i.value;
      if (!i.value) state[key] = '';
      else {
        const d = new Date(i.value + 'T00:00:00');
        if (key === 'to') d.setDate(d.getDate() + 1);
        state[key] = d.toISOString();
      }
      changed();
    });
    return i;
  };

  const reset = h('button', { class: 'btn ghost sm', text: 'Сбросить', onclick: () => {
    for (const k of Object.keys(state)) state[k] = '';
    bar.replaceWith(filterBar(state, onChange, { stage }));
    changed();
  } });

  // На телефоне фильтры свёрнуты под кнопку, чтобы доска была видна сразу
  const active = () => Object.entries(state).filter(([k, v]) => v && !k.endsWith('_date') && k !== 'q').length;
  const toggle = h('button', { class: 'btn sm show-mobile filters-toggle', onclick: () => bar.classList.toggle('collapsed') },
    ['Фильтры' + (active() ? ` (${active()})` : '')]);
  const bar = h('div', { class: 'filters collapsed' }, [
    toggle,
    stage ? sel('stage', [['', 'Все этапы'], ...activeStages().map((s) => [String(s.id), s.name])], 'Этап') : null,
    sel('owner', owners, 'Ответственный'),
    sel('source', [['', 'Все источники'], ...Object.entries(SOURCE_NAMES)], 'Источник'),
    inp('brand', { placeholder: 'Модель кресла', 'aria-label': 'Модель кресла', style: { width: '120px', minWidth: 0 } }),
    inp('budget_min', { class: 'input num', type: 'number', min: 0, placeholder: 'Бюджет от $', 'aria-label': 'Бюджет от' }),
    inp('budget_max', { class: 'input num', type: 'number', min: 0, placeholder: 'до $', 'aria-label': 'Бюджет до' }),
    tagSel,
    dateInput('from', 'Создана с'),
    dateInput('to', 'Создана по'),
    reset
  ]);
  return bar;
}

// Параметры для API без служебных полей
export function filterParams(state) {
  const out = {};
  for (const [k, v] of Object.entries(state)) if (v && !k.endsWith('_date')) out[k] = v;
  return out;
}

export function resetTagsCache() { tagsCache = null; }
