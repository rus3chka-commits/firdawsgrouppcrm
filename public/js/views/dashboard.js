// Дашборд: РОП и админ — по всей команде, менеджер — своя статистика.
// Цифры — плитками, сравнение — таблицами; полосы одного цвета показывают величину и всегда подписаны.
import { h, clear, fmtMoney, fmtAgo, fmtDuration, errorToast, modal, busy, toast, initials } from '../dom.js';
import { get, put, qs } from '../api.js';
import { store, on, seesAll, managers, sourceName } from '../store.js';
import { openCard } from './card.js';

const PERIODS = [['today', 'Сегодня'], ['week', '7 дней'], ['month', 'Этот месяц'], ['prev', 'Прошлый месяц']];
let periodKey = 'month';

function range(key) {
  const n = new Date();
  const day = new Date(n.getFullYear(), n.getMonth(), n.getDate());
  const mk = (from, to) => ({ from: from.toISOString(), to: to.toISOString(), month: monthStr(from) });
  if (key === 'today') return mk(day, n);
  if (key === 'week') return mk(new Date(day.getTime() - 6 * 864e5), n);
  if (key === 'prev') return mk(new Date(n.getFullYear(), n.getMonth() - 1, 1), new Date(n.getFullYear(), n.getMonth(), 1));
  return mk(new Date(n.getFullYear(), n.getMonth(), 1), n);
}
const monthStr = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const pct = (v) => (v == null ? '—' : Math.round(v * 100) + '%');
const secs = (v) => (v == null ? '—' : v < 60 ? `${Math.round(v)} с` : fmtAgo(v * 1000));

// Горизонтальная полоса: длина = значение, подпись рядом, подсказка при наведении
function bar(value, max, label, title) {
  // Ноль — пустая полоса; иначе минимум 2%, чтобы малое значение было видно
  const w = max && value > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return h('div', { class: 'row', title: title || label, style: { gap: '8px', minWidth: '140px' } }, [
    h('div', { style: { flex: 1, height: '8px', background: 'var(--surface-3)', borderRadius: '4px', overflow: 'hidden' } }, [
      h('div', { style: { width: w + '%', height: '100%', background: 'var(--primary)', borderRadius: '4px' } })
    ]),
    h('span', { class: 'sm nowrap', style: { minWidth: '44px', textAlign: 'right' }, text: label })
  ]);
}

function tile(num, cap, cls = '', sub = '') {
  return h('div', { class: 'stat ' + cls }, [h('div', { class: 'num', text: num }), h('div', { class: 'cap', text: cap }), sub ? h('div', { class: 'sm muted', text: sub }) : null]);
}

export async function render(root) {
  const lead = seesAll();
  const tabs = h('div', { class: 'row wrap' });
  const body = h('div', { class: 'stack', style: { gap: '18px' } });
  root.append(
    h('div', { class: 'page-head' }, [h('h1', { text: lead ? 'Дашборд' : 'Моя статистика' }), tabs,
      lead ? h('button', { class: 'btn', text: 'План продаж', onclick: () => planDialog(range(periodKey).month, load) }) : null]),
    body
  );
  const paintTabs = () => {
    clear(tabs);
    for (const [k, t] of PERIODS) tabs.appendChild(h('button', { class: 'btn sm ' + (k === periodKey ? 'soft' : 'ghost'), text: t, onclick: () => { periodKey = k; paintTabs(); load(); } }));
  };
  paintTabs();

  async function load() {
    const r = range(periodKey);
    let d;
    try { d = await get('/api/stats/overview' + qs(r)); } catch (e) { return errorToast(e); }
    const t = d.totals;
    const planTeam = d.plan && d.plan.team;
    clear(body);

    body.appendChild(h('div', { class: 'stats' }, [
      tile(t.new_leads, 'Новых заявок'),
      tile(t.unprocessed, 'Необработанных', t.unprocessed ? 'alert' : '', 'без ответа или не приняты'),
      lead ? tile(t.pool, 'В общем пуле', t.pool ? 'alert' : '') : null,
      tile(t.overdue_tasks, 'Просроченных задач', t.overdue_tasks ? 'alert' : ''),
      tile(t.sold, 'Продаж', 'good', fmtMoney(t.sales_amount) || '$0'),
      tile(pct(t.conversion), 'Конверсия в продажу'),
      tile(secs(t.response_median_sec), 'Первый ответ (медиана)')
    ]));

    // План продаж
    const myPlan = !lead && d.plan.managers ? d.plan.managers[store.me.id] : null;
    const plan = lead ? planTeam : myPlan;
    if (plan && (plan.count || plan.amount)) {
      body.appendChild(h('div', { class: 'card card-pad' }, [
        h('h3', { text: `План на ${d.plan.month}` + (lead ? ' — команда' : '') }),
        h('div', { class: 'grid2' }, [
          plan.count ? h('div', { class: 'field' }, [h('span', { class: 'label', text: 'Продажи, шт.' }), bar(t.sold, Math.max(plan.count, t.sold), `${t.sold} из ${plan.count}`)]) : null,
          plan.amount ? h('div', { class: 'field' }, [h('span', { class: 'label', text: 'Сумма, $' }), bar(t.sales_amount, Math.max(plan.amount, t.sales_amount), `${Math.round((t.sales_amount / plan.amount) * 100)}%`, `${fmtMoney(t.sales_amount)} из ${fmtMoney(plan.amount)}`)]) : null
        ])
      ]));
    }

    // По менеджерам
    const maxLeads = Math.max(1, ...d.by_manager.map((m) => m.leads));
    body.appendChild(h('div', { class: 'card' }, [
      h('div', { class: 'card-pad', style: { paddingBottom: 0 } }, [h('h3', { text: lead ? 'По менеджерам' : 'Мои показатели' })]),
      h('div', { style: { overflowX: 'auto' } }, [h('table', { class: 'table' }, [
        h('thead', null, [h('tr', null, ['Менеджер', 'Заявки', 'Продажи', 'Конверсия', 'Первый ответ', 'Звонки вх / исх / пропущ.', 'Разговор', 'В работе', 'Просрочено', 'План'].map((x) => h('th', { text: x })))]),
        h('tbody', null, d.by_manager.map((m) => {
          const p = d.plan.managers && d.plan.managers[m.user_id];
          return h('tr', null, [
            h('td', null, [h('span', { class: 'row nowrap' }, [h('span', { class: 'avatar' + (m.online ? ' online' : ''), text: initials(m.name) }), m.name])]),
            h('td', null, [bar(m.leads, maxLeads, String(m.leads))]),
            h('td', { class: 'nowrap' }, [String(m.sold), m.sales_amount ? h('div', { class: 'sm muted', text: fmtMoney(m.sales_amount) }) : null]),
            h('td', { text: pct(m.conversion) }),
            h('td', { class: 'nowrap', text: secs(m.response_median_sec) }),
            h('td', { class: 'nowrap' }, [`${m.calls_in} / ${m.calls_out} / `, h('span', { class: m.calls_missed ? 'danger-text' : '', text: String(m.calls_missed) })]),
            h('td', { class: 'nowrap', text: m.talk_sec ? fmtDuration(m.talk_sec) : '—' }),
            h('td', { text: m.open_deals }),
            h('td', { class: m.overdue_tasks ? 'danger-text' : '', text: m.overdue_tasks }),
            h('td', { class: 'nowrap', text: p && (p.count || p.amount) ? [p.count ? `${m.sold}/${p.count} шт.` : '', p.amount ? `${Math.round((m.sales_amount / p.amount) * 100)}% суммы` : ''].filter(Boolean).join(' · ') : '—' })
          ]);
        }))
      ])])
    ]));

    // По источникам и воронка
    const maxSrc = Math.max(1, ...d.by_source.map((s) => s.leads));
    const maxStage = Math.max(1, ...d.funnel.filter((s) => !s.is_final).map((s) => s.count));
    body.appendChild(h('div', { class: 'grid2', style: { alignItems: 'start' } }, [
      h('div', { class: 'card card-pad' }, [
        h('h3', { text: 'Заявки по источникам' }),
        d.by_source.length ? h('table', { class: 'table', style: { minWidth: 0 } }, [
          h('thead', null, [h('tr', null, ['Источник', 'Заявки', 'Продажи', 'Конверсия'].map((x) => h('th', { text: x })))]),
          h('tbody', null, d.by_source.map((s) => h('tr', null, [
            h('td', { text: sourceName(s.source) }), h('td', null, [bar(s.leads, maxSrc, String(s.leads))]), h('td', { text: s.sold }), h('td', { text: pct(s.conversion) })
          ])))
        ]) : h('div', { class: 'muted', text: 'За период заявок нет' })
      ]),
      h('div', { class: 'card card-pad' }, [
        h('h3', { text: 'Открытые заявки по этапам' }),
        h('div', { class: 'stack', style: { gap: '8px' } }, d.funnel.filter((s) => !s.is_final).map((s) => h('div', null, [
          h('div', { class: 'sm', text: s.name }), bar(s.count, maxStage, String(s.count), `${s.name}: ${s.count}`)
        ])))
      ])
    ]));
  }

  let t;
  const unsubs = [on('rt:deal', () => { clearTimeout(t); t = setTimeout(load, 1500); })];
  await load();
  return () => unsubs.forEach((u) => u());
}

// План продаж на месяц: команда и каждый менеджер (штуки и сумма в $)
async function planDialog(month, onSaved) {
  const monthInput = h('input', { class: 'input', type: 'month', value: month, style: { width: '180px' } });
  const box = h('div', { class: 'stack' });
  const inputs = {};
  const num = (v) => h('input', { class: 'input', type: 'number', min: 0, value: v || '', style: { width: '120px' } });
  const fill = async () => {
    const { plan } = await get('/api/settings/plan?month=' + monthInput.value);
    clear(box);
    inputs.team = { count: num(plan.team && plan.team.count), amount: num(plan.team && plan.team.amount) };
    const rows = [['team', 'Вся команда']].concat(managers().map((u) => [String(u.id), u.name]));
    for (const [id, name] of rows) {
      if (id !== 'team') inputs[id] = { count: num(plan.managers[id] && plan.managers[id].count), amount: num(plan.managers[id] && plan.managers[id].amount) };
      box.appendChild(h('div', { class: 'row wrap' }, [h('span', { class: 'grow', text: name, style: { fontWeight: id === 'team' ? 600 : 400 } }), inputs[id].count, h('span', { class: 'muted sm', text: 'шт.' }), inputs[id].amount, h('span', { class: 'muted sm', text: '$' })]));
    }
  };
  monthInput.addEventListener('change', fill);
  const save = h('button', { class: 'btn primary', text: 'Сохранить' });
  const m = modal({ title: 'План продаж', wide: true, body: [h('div', { class: 'field' }, [h('label', { text: 'Месяц' }), monthInput]), box], actions: [save] });
  await fill();
  save.addEventListener('click', () => busy(save, async () => {
    const managersPlan = {};
    for (const [id, i] of Object.entries(inputs)) if (id !== 'team') managersPlan[id] = { count: Number(i.count.value) || 0, amount: Number(i.amount.value) || 0 };
    await put('/api/settings/plan', { month: monthInput.value, team: { count: Number(inputs.team.count.value) || 0, amount: Number(inputs.team.amount.value) || 0 }, managers: managersPlan });
    m.close();
    toast('План сохранён', '', { type: 'success' });
    onSaved && onSaved();
  }));
}
