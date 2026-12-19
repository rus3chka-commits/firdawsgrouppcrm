// Настройки (админ): воронка, поля сделки, каналы.
import { h, clear, errorToast, toast, busy, confirmDialog, fmtWhen } from '../dom.js';
import { get, put, post, apiUrl } from '../api.js';
import { store, emit } from '../store.js';
import { icon } from '../icons.js';
import { openCard } from './card.js';

const TABS = [
  { key: 'stages', title: 'Воронка', render: stagesTab },
  { key: 'fields', title: 'Поля сделки', render: fieldsTab },
  { key: 'channels', title: 'Каналы', render: channelsTab }
];

export async function render(root, params) {
  let current = TABS.some((t) => t.key === params.tab) ? params.tab : TABS[0].key;
  const bar = h('div', { class: 'tabs' });
  const body = h('div');
  root.append(h('div', { class: 'page-head' }, [h('h1', { text: 'Настройки' })]), bar, body);
  const paint = async () => {
    clear(bar);
    for (const t of TABS) bar.appendChild(h('button', { class: 'tab' + (t.key === current ? ' active' : ''), text: t.title, onclick: () => { current = t.key; paint(); } }));
    clear(body);
    try { await TABS.find((t) => t.key === current).render(body); } catch (e) { errorToast(e); }
  };
  await paint();
}

// Строка списка с кнопками «выше / ниже / убрать»
function moveControls(list, i, repaint) {
  const swap = (j) => { [list[i], list[j]] = [list[j], list[i]]; repaint(); };
  return [
    h('button', { class: 'btn ghost sm icon', title: 'Выше', disabled: i === 0, onclick: () => swap(i - 1), text: '↑' }),
    h('button', { class: 'btn ghost sm icon', title: 'Ниже', disabled: i === list.length - 1, onclick: () => swap(i + 1), text: '↓' })
  ];
}

// ---------- воронка ----------
async function stagesTab(root) {
  const { stages } = await get('/api/pipeline?all=1');
  const list = stages.map((s) => ({ ...s }));
  const box = h('div', { class: 'stack', style: { gap: '8px' } });
  const repaint = () => {
    clear(box);
    list.forEach((s, i) => {
      const name = h('input', { class: 'input', value: s.name, oninput: (e) => { s.name = e.target.value; } });
      const color = h('input', { type: 'color', value: s.color, title: 'Цвет', style: { width: '40px', height: '36px', border: 0, background: 'none' }, oninput: (e) => { s.color = e.target.value; } });
      const kind = h('select', { class: 'select', style: { width: '150px' }, onchange: (e) => { s.kind = e.target.value; } }, [['open', 'Рабочий'], ['lost', 'Отказ'], ['hold', 'Отложено']].map(([v, t]) => h('option', { value: v, text: t })));
      kind.value = s.kind;
      const chk = (key, label, title) => h('label', { class: 'row sm nowrap', title }, [h('input', { type: 'checkbox', checked: !!s[key], onchange: (e) => { s[key] = e.target.checked; } }), label]);
      box.appendChild(h('div', { class: 'card', style: { padding: '10px 12px', opacity: s.active === false ? 0.5 : 1 } }, [h('div', { class: 'row wrap' }, [
        ...moveControls(list, i, repaint), color, h('div', { class: 'grow', style: { minWidth: '160px' } }, [name]), kind,
        chk('is_sale', 'продажа', 'Попадание на этот этап считается продажей (для конверсии и плана)'),
        chk('is_final', 'финал', 'Сделка на этом этапе закрыта'),
        h('label', { class: 'row sm nowrap' }, [h('input', { type: 'checkbox', checked: s.active !== false, onchange: (e) => { s.active = e.target.checked; repaint(); } }), 'включён']),
        h('button', { class: 'btn ghost sm icon', title: 'Убрать этап', onclick: async () => {
          if (s.id && !(await confirmDialog(`Убрать этап «${s.name}»? Если на нём есть заявки, этап будет скрыт, а не удалён.`, { ok: 'Убрать', danger: true }))) return;
          list.splice(i, 1); repaint();
        } }, [icon('close')])
      ])]));
    });
  };
  repaint();
  const save = h('button', { class: 'btn primary', text: 'Сохранить воронку' });
  save.addEventListener('click', () => busy(save, async () => {
    const r = await put('/api/pipeline/stages', { stages: list });
    store.stages = r.stages;
    emit('pipeline-changed');
    toast('Воронка сохранена', '', { type: 'success' });
    root.replaceChildren();
    await stagesTab(root);
  }));
  root.append(
    h('p', { class: 'muted', style: { marginBottom: '12px' }, text: 'Порядок этапов — порядок колонок на канбане. «Продажа» — с этого этапа сделка считается проданной.' }),
    box,
    h('div', { class: 'row', style: { marginTop: '12px' } }, [
      h('button', { class: 'btn', onclick: () => { list.splice(list.findIndex((s) => s.kind !== 'open') >= 0 ? list.findIndex((s) => s.kind !== 'open') : list.length, 0, { name: 'Новый этап', color: '#8fb8e8', kind: 'open', active: true }); repaint(); } }, [icon('plus'), 'Добавить этап']),
      h('span', { class: 'grow' }), save
    ])
  );
}

// ---------- поля сделки ----------
async function fieldsTab(root) {
  const { fields } = await get('/api/pipeline?all=1');
  const list = fields.map((f) => ({ ...f, options: (f.options || []).join(', ') }));
  const box = h('div', { class: 'stack', style: { gap: '8px' } });
  const repaint = () => {
    clear(box);
    list.forEach((f, i) => {
      const type = h('select', { class: 'select', style: { width: '150px' }, onchange: (e) => { f.type = e.target.value; repaint(); } }, [['text', 'Строка'], ['number', 'Число'], ['select', 'Список'], ['textarea', 'Текст']].map(([v, t]) => h('option', { value: v, text: t })));
      type.value = f.type;
      box.appendChild(h('div', { class: 'card', style: { padding: '10px 12px', opacity: f.active === false ? 0.5 : 1 } }, [
        h('div', { class: 'row wrap' }, [
          ...moveControls(list, i, repaint),
          h('div', { class: 'grow', style: { minWidth: '160px' } }, [h('input', { class: 'input', value: f.label, placeholder: 'Название', oninput: (e) => { f.label = e.target.value; } })]),
          h('input', { class: 'input', value: f.key, placeholder: 'ключ (латиница)', disabled: !!f.id, style: { width: '160px' }, oninput: (e) => { f.key = e.target.value; } }),
          type,
          h('label', { class: 'row sm nowrap' }, [h('input', { type: 'checkbox', checked: f.active !== false, onchange: (e) => { f.active = e.target.checked; repaint(); } }), 'включено'])
        ]),
        f.type === 'select' ? h('input', { class: 'input', style: { marginTop: '8px' }, value: f.options, placeholder: 'Варианты через запятую', oninput: (e) => { f.options = e.target.value; } }) : null
      ]));
    });
  };
  repaint();
  const save = h('button', { class: 'btn primary', text: 'Сохранить поля' });
  save.addEventListener('click', () => busy(save, async () => {
    const r = await put('/api/pipeline/fields', { fields: list.map((f) => ({ ...f, options: String(f.options || '').split(',').map((x) => x.trim()).filter(Boolean) })) });
    store.fields = r.fields;
    emit('pipeline-changed');
    toast('Поля сохранены', '', { type: 'success' });
    root.replaceChildren();
    await fieldsTab(root);
  }));
  root.append(
    h('p', { class: 'muted', style: { marginBottom: '12px' }, text: 'Поля карточки сделки. Выключенное поле скрывается, но данные в старых заявках сохраняются. Поля «Модель кресла» (brand) и «Бюджет» (budget_usd) используются в фильтрах.' }),
    box,
    h('div', { class: 'row', style: { marginTop: '12px' } }, [
      h('button', { class: 'btn', onclick: () => { list.push({ key: '', label: '', type: 'text', active: true, options: '' }); repaint(); } }, [icon('plus'), 'Добавить поле']),
      h('span', { class: 'grow' }), save
    ])
  );
}

// ---------- каналы ----------
async function channelsTab(root) {
  const wait = h('div', { class: 'muted', text: 'Загрузка…' });
  root.append(wait);
  let c;
  try { c = await get('/api/settings/channels'); } finally { wait.remove(); }
  const repaint = async () => { root.replaceChildren(); await channelsTab(root); };
  const base = apiUrl() || 'https://script.google.com/macros/s/…/exec';
  const hook = base + '?hook=' + encodeURIComponent(c.hook_key);
  const status = (ok) => h('span', { class: 'badge ' + (ok ? 'success' : 'warning'), text: ok ? 'Подключено' : 'Не подключено' });
  const copy = (label, text) => h('div', { class: 'field' }, [h('label', { text: label }), h('div', { class: 'row' }, [
    h('input', { class: 'input', value: text, readonly: true, 'aria-label': label, onclick: (e) => e.target.select() }),
    h('button', { class: 'btn sm', text: 'Копировать', onclick: () => navigator.clipboard.writeText(text).then(() => toast('Скопировано')).catch(errorToast) })
  ])]);
  const card = (title, ic, badge, rows) => h('div', { class: 'card card-pad stack', style: { gap: '10px' } }, [h('div', { class: 'row' }, [icon(ic), h('h3', { text: title, style: { margin: 0 } }), h('span', { class: 'grow' }), badge]), ...rows]);

  // Ключи проверяются в Meta до сохранения. Токен после сохранения не показывается: пустое поле — «не менять».
  const keys = (channel) => {
    const list = c.keys.filter((k) => k.channel === channel);
    const inputs = list.map((k) => h('input', {
      class: 'input', type: k.secret ? 'password' : 'text', autocomplete: 'off', value: k.secret ? '' : k.value, 'aria-label': k.label,
      placeholder: k.secret && k.set ? `задан (${k.value}) — оставьте пустым, чтобы не менять` : ''
    }));
    const save = h('button', { class: 'btn primary', text: 'Проверить и сохранить' });
    save.addEventListener('click', () => busy(save, async () => {
      const values = {};
      list.forEach((k, i) => { const v = inputs[i].value.trim(); if (v && v !== k.value) values[k.key] = v; else if (!v && !k.set) throw new Error('Заполните: ' + k.label); });
      const r = await put('/api/settings/channels', { channel, values });
      toast('Канал подключён', r.info, { type: 'success' });
      store.features = (await get('/api/bootstrap')).features;
      await repaint();
    }));
    const off = h('button', { class: 'btn ghost danger', text: 'Отключить', onclick: async () => {
      if (!(await confirmDialog('Отключить канал? Отвечать клиентам из CRM станет нельзя, пока не введёте ключи снова.', { ok: 'Отключить', danger: true }))) return;
      await busy(off, async () => {
        await put('/api/settings/channels', { channel, values: Object.fromEntries(list.map((k) => [k.key, null])) });
        store.features = (await get('/api/bootstrap')).features;
        await repaint();
      });
    } });
    return [...list.map((k, i) => h('div', { class: 'field' }, [h('label', { text: k.label }), inputs[i]])), h('div', { class: 'row' }, [h('span', { class: 'grow' }), c[channel] ? off : null, save])];
  };
  const test = h('button', { class: 'btn', text: 'Прислать тестовую заявку', onclick: () => busy(test, async () => {
    const r = await post('/api/settings/test-message');
    emit('deals-changed');
    openCard(r.client_id, r.deal_id);
  }) });

  root.append(h('div', { class: 'stack' }, [
    c.demo ? h('div', { class: 'alert info', text: 'Это демо. Настоящие адреса и ключи появятся здесь, когда подключите свою Google Таблицу.' }) : null,
    h('div', { class: 'alert info row wrap' }, [h('span', { class: 'grow', text: 'Клиент пишет в WhatsApp или Instagram — в CRM сразу появляется заявка с перепиской. Проверьте, как это выглядит, ещё до подключения.' }), test]),
    card('Адрес для Meta', 'globe', c.last_hook ? h('span', { class: 'badge success', text: 'Последнее событие: ' + fmtWhen(c.last_hook) }) : h('span', { class: 'badge', text: 'Событий ещё не было' }), [
      h('div', { class: 'muted sm', text: 'Один и тот же для WhatsApp и Instagram: вставьте в приложении Meta в раздел Webhooks и подпишитесь на поле messages. Адрес содержит секретный ключ — не публикуйте его.' }),
      copy('Callback URL', hook), copy('Verify token', c.hook_key)
    ]),
    card('WhatsApp Business (Cloud API)', 'whatsapp', status(c.whatsapp), keys('whatsapp')),
    card('Instagram Direct', 'instagram', status(c.instagram), keys('instagram')),
    card('Заявки с сайта', 'globe', h('span', { class: 'badge success', text: 'Готово к работе' }), [
      h('div', { class: 'muted sm', text: 'Форма сайта отправляет POST на этот адрес. Поля: phone (обязательно), name, message, brand, budget, city, utm_source, utm_medium, utm_campaign, page.' }),
      copy('Адрес для формы', base + '?site=' + encodeURIComponent(c.site_key))
    ])
  ]));
}
