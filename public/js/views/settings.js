// Настройки (админ): воронка, поля сделки, каналы. Вкладки регистрируются через addSettingsTab.
import { h, clear, errorToast, toast, busy, confirmDialog } from '../dom.js';
import { get, put } from '../api.js';
import { store, emit } from '../store.js';
import { icon } from '../icons.js';

const TABS = [
  { key: 'stages', title: 'Воронка', render: stagesTab },
  { key: 'fields', title: 'Поля сделки', render: fieldsTab },
  { key: 'channels', title: 'Каналы и телефония', render: channelsTab }
];
export function addSettingsTab(tab) { TABS.push(tab); }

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

// Номера компании: название и номер каждой SIM-карты
function linesEditor(initial) {
  const list = initial.map((l) => ({ ...l }));
  const box = h('div', { class: 'stack', style: { gap: '8px', marginTop: '10px' } });
  const repaint = () => {
    clear(box);
    list.forEach((l, i) => box.appendChild(h('div', { class: 'row' }, [
      h('input', { class: 'input', value: l.label, placeholder: 'Название, например «O!»', style: { maxWidth: '200px' }, oninput: (e) => { l.label = e.target.value; } }),
      h('input', { class: 'input', type: 'tel', value: l.phone, placeholder: '+996 …', oninput: (e) => { l.phone = e.target.value; } }),
      h('button', { class: 'btn ghost sm icon', title: 'Убрать номер', onclick: () => { list.splice(i, 1); repaint(); } }, [icon('close')])
    ])));
  };
  repaint();
  const save = h('button', { class: 'btn primary', text: 'Сохранить номера' });
  save.addEventListener('click', () => busy(save, async () => {
    const r = await put('/api/settings/phone-lines', { lines: list.filter((l) => String(l.phone).trim()) });
    store.phone_lines = r.lines;
    list.splice(0, list.length, ...r.lines.map((l) => ({ ...l })));
    repaint();
    toast('Номера сохранены', '', { type: 'success' });
  }));
  return h('div', { class: 'field', style: { marginTop: '10px' } }, [
    h('span', { class: 'label', text: 'Номера компании' }), box,
    h('div', { class: 'row', style: { marginTop: '8px' } }, [h('button', { class: 'btn sm', onclick: () => { list.push({ label: '', phone: '' }); repaint(); } }, [icon('plus'), 'Номер']), h('span', { class: 'grow' }), save])
  ]);
}

// Случайный ключ для полей, которые придумываем сами (verify token, ключ CRM)
function randomKey() {
  const a = new Uint8Array(16);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}

// Форма ключей канала. Секреты не показываются: пустое поле = «не менять». Сохраняется сразу, без перезапуска.
function keysEditor(keys, groups, { onSaved, title = 'Ключи', open = false } = {}) {
  const fields = keys.fields.filter((f) => groups.includes(f.group));
  const changes = {};
  const body = h('div', { class: 'stack', style: { gap: '10px', marginTop: '10px', display: open ? '' : 'none' } });
  const toggle = h('button', { class: 'btn sm', text: (open ? '▾ ' : '▸ ') + title });
  toggle.addEventListener('click', () => {
    const show = body.style.display === 'none';
    body.style.display = show ? '' : 'none';
    toggle.textContent = (show ? '▾ ' : '▸ ') + title;
  });
  const source = (f) => f.source === 'crm' ? 'введён в CRM' : f.source === 'env' ? 'из .env на сервере' : 'не задан';
  for (const f of fields) {
    let input;
    if (f.options) {
      input = h('select', { class: 'select', onchange: (e) => { changes[f.key] = e.target.value; } }, f.options.map((o) => h('option', { value: o, text: o })));
      input.value = f.value;
    } else {
      input = h('input', {
        class: 'input', type: f.secret ? 'password' : 'text', autocomplete: 'off', spellcheck: false,
        value: f.secret ? '' : f.value,
        placeholder: f.secret ? (f.set ? `задан (${f.value}) — оставьте пустым, чтобы не менять` : 'не задан') : (f.hint || ''),
        oninput: (e) => { changes[f.key] = e.target.value; }
      });
    }
    const extra = [];
    if (f.generate) extra.push(h('button', { class: 'btn sm', type: 'button', text: 'Сгенерировать', title: 'Случайный ключ: скопируйте его и вставьте туда же в кабинете Meta / АТС', onclick: () => {
      input.type = 'text'; input.value = randomKey(); changes[f.key] = input.value; input.select();
    } }));
    if (f.secret && f.source !== null) extra.push(h('button', { class: 'btn sm ghost', type: 'button', text: 'Показать ввод', onclick: (e) => { input.type = input.type === 'password' ? 'text' : 'password'; e.target.textContent = input.type === 'password' ? 'Показать ввод' : 'Скрыть ввод'; } }));
    if (f.source === 'crm') extra.push(h('button', { class: 'btn sm ghost', type: 'button', text: 'Убрать', title: 'Убрать значение из CRM (останется значение из .env, если есть)', onclick: () => {
      changes[f.key] = null; input.value = ''; input.placeholder = 'будет убрано после сохранения';
    } }));
    body.appendChild(h('div', { class: 'field' }, [
      h('label', null, [f.label, ' ', h('span', { class: 'muted sm', text: '· ' + source(f) })]),
      h('div', { class: 'row' }, [input, ...extra])
    ]));
  }
  const save = h('button', { class: 'btn primary', text: 'Сохранить ключи' });
  save.addEventListener('click', () => busy(save, async () => {
    const values = Object.fromEntries(Object.entries(changes).filter(([k, v]) => v === null || String(v).trim() !== '' || fields.find((f) => f.key === k && !f.secret)));
    if (!Object.keys(values).length) { toast('Нет изменений'); return; }
    await put('/api/settings/channel-keys', { values });
    toast('Ключи сохранены и уже действуют', '', { type: 'success' });
    if (onSaved) await onSaved();
  }));
  body.appendChild(h('div', { class: 'row' }, [
    h('span', { class: 'muted sm grow', text: 'Значения хранятся на сервере в зашифрованном виде и после сохранения не показываются.' }), save
  ]));
  return h('div', { style: { marginTop: '10px' } }, [toggle, body]);
}

// ---------- каналы ----------
async function channelsTab(root) {
  const c = await get('/api/settings/channels');
  const repaint = async () => { root.replaceChildren(); await channelsTab(root); };
  const keys = (groups, opts) => keysEditor(c.keys, groups, { onSaved: repaint, ...opts });
  const telephonyKeys = () => keys(['telephony', ...(c.telephony.provider === 'beeline' ? ['beeline'] : c.telephony.provider === 'pbx' ? ['pbx'] : [])], { title: 'Подключение телефонии' });
  const status = (ok, okText = 'Подключено', noText = 'Не подключено') => h('span', { class: 'badge ' + (ok ? 'success' : 'warning'), text: ok ? okText : noText });
  // Сотрудники АТС и с кем из CRM они связаны
  const pbxAccounts = () => {
    const box = h('div', { style: { marginTop: '8px' } });
    const btn = h('button', { class: 'btn sm', text: 'Показать сотрудников АТС', onclick: () => busy(btn, async () => {
      const { accounts } = await get('/api/settings/pbx-accounts');
      box.replaceChildren(h('table', { class: 'table' }, [
        h('tr', null, ['Логин в АТС', 'Имя', 'Внутр. номер', 'Сотрудник CRM'].map((t) => h('th', { text: t }))),
        ...accounts.map((a) => h('tr', null, [h('td', { text: a.login }), h('td', { text: a.name }), h('td', { text: a.ext || '—' }), h('td', { class: a.user ? '' : 'muted', text: a.user ? a.user.name : 'не связан' })]))
      ]));
    }) });
    box.append(btn);
    return box;
  };
  const copy = (text) => h('div', { class: 'row' }, [
    h('input', { class: 'input', value: text, readonly: true, onclick: (e) => e.target.select() }),
    h('button', { class: 'btn sm', text: 'Копировать', onclick: () => navigator.clipboard && navigator.clipboard.writeText(text).then(() => toast('Скопировано')) })
  ]);
  const card = (title, ic, badge, rows) => h('div', { class: 'card card-pad' }, [h('div', { class: 'row', style: { marginBottom: '10px' } }, [icon(ic), h('h3', { text: title, style: { margin: 0 } }), h('span', { class: 'grow' }), badge]), ...rows]);
  root.append(
    h('div', { class: 'alert info', style: { marginBottom: '14px' }, text: 'Ключи можно ввести здесь (кнопки «Ключи» в каждом канале) или в .env на сервере. Введённые здесь важнее и действуют сразу, без перезапуска. Сами ключи после сохранения не показываются. Пошаговая настройка — в README.' }),
    c.keys.unreadable ? h('div', { class: 'alert warn', style: { marginBottom: '14px' }, text: 'Сохранённые в CRM ключи не удалось расшифровать (сменился ключ шифрования на сервере). Сейчас действуют значения из .env — введите ключи заново.' }) : null,
    h('div', { class: 'stack' }, [
      c.telephony.provider === 'manual'
        ? card('Телефония: SIM-карты компании', 'phone', status(true, 'Ручной режим'), [
          h('div', { class: 'muted sm', text: 'Без АТС: «Позвонить» открывает набор номера на телефоне, итог отмечается в CRM. Входящие записываются кнопкой «Входящий». Когда подключите оператора с API, выберите его в «Подключение телефонии» ниже.' }),
          linesEditor(c.telephony.lines),
          telephonyKeys()
        ])
        : c.telephony.provider === 'beeline'
        ? card('Телефония: облачная АТС Билайн', 'phone', status(c.telephony.configured, 'Подключено', 'Не заданы ключи АТС'), [
          h('div', { class: 'muted sm', text: 'Звонки, записи разговоров и звонок клиенту из CRM. В веб-кабинете АТС: «Интеграция с CRM» → «Другая CRM (REST API)» — вставьте адрес ниже и «Ключ для авторизации в CRM» (тот же, что в «Подключение телефонии»). Каждому сотруднику CRM укажите его логин в АТС в поле «Внутренний номер АТС».' }),
          h('div', { class: 'field', style: { marginTop: '8px' } }, [h('label', { text: 'Адрес CRM для АТС' }), copy(c.telephony.webhook)]),
          pbxAccounts(),
          telephonyKeys()
        ])
        : c.telephony.provider === 'pbx'
        ? card('Телефония: АТС с записью разговоров', 'phone', status(c.telephony.configured, 'Подключено', 'Нет PBX_WEBHOOK_SECRET'), [
          h('div', { class: 'row wrap sm' }, [
            status(c.telephony.recordings_download, 'Записи хранятся в CRM', 'Записи — по ссылке АТС'),
            status(c.telephony.callback, 'Звонок через АТС (callback)', 'Менеджер звонит с SIP-телефона')
          ]),
          h('div', { class: 'muted sm', style: { marginTop: '8px' }, text: 'АТС отправляет события звонков (start / end / record) на этот адрес с ключом PBX_WEBHOOK_SECRET в заголовке X-Api-Key или параметре ?key=. У каждого менеджера в «Сотрудниках» укажите его внутренний номер АТС.' }),
          h('div', { class: 'field', style: { marginTop: '8px' } }, [h('label', { text: 'Адрес для событий АТС (webhook)' }), copy(c.telephony.webhook)]),
          h('div', { class: 'field' }, [h('label', { text: 'Адрес для загрузки файла записи (?call_id=…)' }), copy(c.telephony.recording_upload)]),
          telephonyKeys()
        ])
        : card('Телефония', 'phone', status(c.telephony.configured && c.telephony.provider !== 'mock', 'Подключено', c.telephony.provider === 'mock' ? 'Режим имитации' : 'Нет ключей'), [
          h('div', { class: 'muted sm', text: `Провайдер: ${c.telephony.provider}${c.telephony.company_phone ? ' · общий номер ' + c.telephony.company_phone : ''}. Меняется в «Подключение телефонии» ниже.` }),
          h('div', { class: 'field', style: { marginTop: '8px' } }, [h('label', { text: 'Адрес для уведомлений АТС (webhook)' }), copy(c.telephony.webhook)]),
          telephonyKeys()
        ]),
      card('WhatsApp Business (Cloud API)', 'whatsapp', status(c.whatsapp.configured), [
        h('div', { class: 'row wrap sm' }, [status(c.whatsapp.signature, 'Подпись проверяется', 'Нет META_APP_SECRET'), status(c.whatsapp.verify_token, 'Verify token задан', 'Нет verify token'), status(c.whatsapp.calling, 'Calling API включён', 'Звонки — через wa.me')]),
        h('div', { class: 'field', style: { marginTop: '8px' } }, [h('label', { text: 'Callback URL для Meta' }), copy(c.whatsapp.webhook)]),
        keys(['whatsapp', 'meta'], { title: 'Ключи WhatsApp', open: !c.whatsapp.configured })
      ]),
      card('Instagram Direct', 'instagram', status(c.instagram.configured), [
        h('div', { class: 'row wrap sm' }, [status(c.instagram.signature, 'Подпись проверяется', 'Нет META_APP_SECRET'), status(c.instagram.verify_token, 'Verify token задан', 'Нет verify token')]),
        h('div', { class: 'field', style: { marginTop: '8px' } }, [h('label', { text: 'Callback URL для Meta' }), copy(c.instagram.webhook)]),
        keys(['instagram', 'meta'], { title: 'Ключи Instagram' })
      ]),
      card('Заявки с сайта', 'globe', status(c.site.configured), [
        h('div', { class: 'muted sm', text: 'POST с заголовком X-Api-Key: <SITE_LEADS_SECRET>. Поля: name, phone, message, brand (модель кресла), budget, city, ключи любых полей сделки, utm_source, utm_medium, utm_campaign, page.' }),
        h('div', { class: 'field', style: { marginTop: '8px' } }, [h('label', { text: 'Адрес для формы сайта' }), copy(c.site.endpoint)]),
        keys(['site'], { title: 'Ключ сайта' })
      ])
    ])
  );
}
