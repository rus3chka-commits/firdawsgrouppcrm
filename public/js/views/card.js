// Карточка клиента — панель справа: заявки и их поля, контакты, теги, задачи, общая лента событий.
import { h, clear, fmtWhen, fmtMoney, fmtAgo, fmtPhone, fmtDuration, errorToast, toast, busy, confirmDialog } from '../dom.js';
import { get, patch, post, del } from '../api.js';
import { store, on, emit, seesAll, isAdmin, isManager, activeStages, activeFields, stageById, userName, managers, sourceName, carTitle } from '../store.js';
import { icon } from '../icons.js';
import { taskDialog } from './tasks.js';

let cur = null; // { clientId, dealId, data, panel, backdrop, unsubs, composer }
// Дополнительные кнопки действий (звонок, WhatsApp) регистрируются из других модулей
const actionProviders = [];
export function addCardActions(fn) { actionProviders.push(fn); }
// Дополнительные вкладки поля ввода в ленте (сообщения в каналы)
const composerProviders = [];
export function addComposerTabs(fn) { composerProviders.push(fn); }

export async function openCard(clientId, dealId) {
  if (cur && cur.clientId === clientId) {
    if (dealId) cur.dealId = dealId;
    return refresh();
  }
  closeCard();
  const panel = h('aside', { class: 'panel', role: 'dialog', 'aria-label': 'Карточка клиента' }, [h('div', { class: 'panel-body' }, [h('div', { class: 'muted', text: 'Загрузка…' })])]);
  const backdrop = h('div', { class: 'panel-backdrop', onclick: closeCard });
  document.body.append(backdrop, panel);
  cur = { clientId, dealId, panel, backdrop, unsubs: [], drafts: {} };
  const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('.modal-backdrop')) closeCard(); };
  document.addEventListener('keydown', onKey);
  cur.unsubs.push(() => document.removeEventListener('keydown', onKey));
  // Изменения с сервера. Пока в карточке что-то печатают, перерисовку откладываем.
  let t;
  const soon = () => {
    clearTimeout(t);
    t = setTimeout(() => {
      const a = document.activeElement;
      if (cur && a && cur.panel.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return soon();
      refresh();
    }, 500);
  };
  cur.unsubs.push(
    on('rt:client', (d) => d.id === cur?.clientId && soon()),
    on('rt:deal', (d) => d.client_id === cur?.clientId && soon()),
    on('rt:task', soon),
    () => clearTimeout(t)
  );
  await refresh();
}

export function closeCard() {
  if (!cur) return;
  cur.unsubs.forEach((u) => u());
  cur.panel.remove();
  cur.backdrop.remove();
  cur = null;
}

export function currentCard() { return cur; }

export async function refresh() {
  if (!cur) return;
  const me = cur;
  let data;
  try { data = await get(`/api/clients/${me.clientId}`); } catch (e) {
    errorToast(e);
    if (e.status === 403 || e.status === 404) closeCard();
    return;
  }
  if (cur !== me) return;
  me.data = data;
  const deals = data.client.deals;
  if (!me.dealId || !deals.some((d) => d.id === me.dealId)) me.dealId = (deals.find((d) => !d.closed_at) || deals[0] || {}).id;
  // Сохраняем прокрутку и черновики при перерисовке
  const body = me.panel.querySelector('.panel-body');
  const scroll = body ? body.scrollTop : 0;
  saveDrafts();
  clear(me.panel).append(renderHead(data), h('div', { class: 'panel-body' }, renderBody(data)));
  me.panel.querySelector('.panel-body').scrollTop = scroll;
  restoreDrafts();
}

function saveDrafts() {
  if (!cur) return;
  for (const el of cur.panel.querySelectorAll('[data-draft]')) cur.drafts[el.dataset.draft] = el.value;
}
function restoreDrafts() {
  for (const el of cur.panel.querySelectorAll('[data-draft]')) if (cur.drafts[el.dataset.draft]) el.value = cur.drafts[el.dataset.draft];
}

const deal = () => cur.data.client.deals.find((d) => d.id === cur.dealId) || null;
// Менеджер редактирует только свои заявки; РОП и админ — любые
export function canEdit(d = deal()) { return seesAll() || (d && d.owner_id === store.me.id); }
function canEditClient() {
  const c = cur.data.client;
  return seesAll() || c.owner_id === store.me.id || c.deals.some((d) => d.owner_id === store.me.id);
}

// ---------- шапка ----------
function renderHead(data) {
  const c = data.client;
  const sd = c.source_details || {};
  const actions = h('div', { class: 'row wrap', style: { marginTop: '10px' } });
  for (const fn of actionProviders) {
    const nodes = fn({ client: c, deal: deal(), canEdit: canEdit() });
    for (const n of [].concat(nodes || [])) if (n) actions.appendChild(n);
  }
  actions.appendChild(h('button', { class: 'btn', onclick: () => taskDialog({ client_id: c.id, deal_id: cur.dealId, title: 'Перезвонить' }, refresh) }, [icon('tasks'), 'Задача']));
  return h('div', { class: 'panel-head' }, [
    h('div', { class: 'row' }, [
      h('div', { class: 'grow' }, [
        h('h2', { text: c.name }),
        h('div', { class: 'sm muted' }, [
          [c.city, sourceName(c.source), sd.campaign || sd.ad_title || null, 'клиент с ' + fmtWhen(c.created_at).toLowerCase()].filter(Boolean).join(' · ')
        ])
      ]),
      h('button', { class: 'btn ghost icon', 'aria-label': 'Закрыть', onclick: closeCard }, [icon('close')])
    ]),
    actions
  ]);
}

// ---------- тело ----------
function renderBody(data) {
  return [renderDeal(data), renderClient(data), renderTasks(data), renderTimeline(data)].filter(Boolean);
}

function renderDeal(data) {
  const deals = data.client.deals;
  const sec = h('div', { class: 'section' });
  const tabs = h('div', { class: 'tabs' }, deals.map((d) => h('button', {
    class: 'tab' + (d.id === cur.dealId ? ' active' : ''),
    text: `№${d.id} ${carTitle(d.fields) || stageById(d.stage_id)?.name || ''}`.trim(),
    onclick: () => { cur.dealId = d.id; refresh(); }
  })));
  tabs.appendChild(h('button', { class: 'tab', title: 'Новая заявка этого клиента', onclick: addDeal }, ['+ заявка']));
  sec.appendChild(tabs);
  const d = deal();
  if (!d) { sec.appendChild(h('div', { class: 'muted', text: 'У клиента нет заявок, доступных вам.' })); return sec; }

  const editable = canEdit(d);
  // Заявка из пула или ещё не принятая — сначала «Взять»
  if (d.owner_id == null || (d.owner_id === store.me.id && !d.accepted_at)) {
    sec.appendChild(h('div', { class: 'alert warn row', style: { marginBottom: '10px' } }, [
      h('span', { class: 'grow', text: d.owner_id == null ? 'Заявка в общем пуле.' : 'Заявка назначена вам и ждёт подтверждения.' }),
      isManager() ? h('button', { class: 'btn primary sm', text: d.owner_id == null ? 'Взять в работу' : 'Принять', onclick: (e) => busy(e.target, async () => { await post(`/api/deals/${d.id}/take`); emit('deals-changed'); refresh(); }) }) : null
    ]));
  }

  const stageSel = h('select', { class: 'select', disabled: !editable }, activeStages().map((s) => h('option', { value: s.id, text: s.name })));
  stageSel.value = d.stage_id;
  stageSel.addEventListener('change', () => save({ stage_id: Number(stageSel.value) }));
  const st = stageById(d.stage_id);
  const ownerCtl = seesAll()
    ? (() => {
      const s = h('select', { class: 'select' }, [h('option', { value: 'pool', text: 'Общий пул' }), ...store.users.filter((u) => u.active && u.role !== 'admin' || u.id === d.owner_id).map((u) => h('option', { value: u.id, text: u.name + (u.online ? ' · на линии' : '') }))]);
      s.value = d.owner_id ?? 'pool';
      s.addEventListener('change', () => save({ owner_id: s.value === 'pool' ? null : Number(s.value) }));
      return s;
    })()
    : h('div', { class: 'input', style: { display: 'flex', alignItems: 'center', background: 'var(--surface-2)' }, text: userName(d.owner_id) });

  const info = [];
  if (!d.first_response_at && !d.closed_at) info.push(h('span', { class: 'timer' + (Date.now() - new Date(d.created_at) > store.sla_minutes * 60000 ? ' late' : '') }, ['⏱ без ответа ' + fmtAgo(Date.now() - new Date(d.created_at))]));
  else if (d.first_response_at) info.push(h('span', { class: 'badge success', text: 'Ответ через ' + fmtAgo(new Date(d.first_response_at) - new Date(d.created_at)) }));
  if (d.sold_at) info.push(h('span', { class: 'badge success', text: 'Продажа ' + fmtWhen(d.sold_at) }));
  if (d.source_details) info.push(...renderSource(d.source_details));

  sec.append(
    h('div', { class: 'grid2' }, [
      h('div', { class: 'field' }, [h('label', null, [h('span', { class: 'dot', style: { background: st?.color, marginRight: '6px' } }), 'Этап']), stageSel]),
      h('div', { class: 'field' }, [h('label', { text: 'Ответственный' }), ownerCtl])
    ]),
    info.length ? h('div', { class: 'row wrap', style: { margin: '10px 0' } }, info) : null,
    h('div', { class: 'grid2', style: { marginTop: '10px' } }, activeFields().map((f) => fieldInput(f, d, editable)))
  );
  return sec;

  async function save(body) {
    try { await patch(`/api/deals/${d.id}`, body); emit('deals-changed'); refresh(); }
    catch (e) { errorToast(e); refresh(); }
  }
}

function renderSource(sd) {
  const out = [];
  if (sd.utm) for (const [k, v] of Object.entries(sd.utm)) if (v) out.push(h('span', { class: 'badge', title: k, text: `${k.replace('utm_', '')}: ${v}` }));
  if (sd.post_url) out.push(h('a', { class: 'badge primary', href: sd.post_url, target: '_blank', rel: 'noopener', text: sd.post_type === 'reel' ? 'Рилс' : 'Пост' }));
  if (sd.ad_title || sd.ad_id) out.push(h('span', { class: 'badge primary', text: 'Реклама: ' + (sd.ad_title || sd.ad_id) }));
  if (sd.page) out.push(h('span', { class: 'badge', title: sd.page, text: 'Страница сайта' }));
  return out;
}

function fieldInput(f, d, editable) {
  const v = d.fields[f.key] ?? '';
  let input;
  if (f.type === 'select') {
    input = h('select', { class: 'select' }, [h('option', { value: '', text: '—' }), ...f.options.map((o) => h('option', { value: o, text: o }))]);
    input.value = v;
  } else if (f.type === 'textarea') {
    input = h('textarea', { class: 'textarea', rows: 2, text: v });
  } else {
    input = h('input', { class: 'input', type: f.type === 'number' ? 'number' : 'text', min: f.type === 'number' ? 0 : null, value: v });
  }
  input.disabled = !editable;
  input.addEventListener('change', async () => {
    try { await patch(`/api/deals/${d.id}`, { fields: { [f.key]: input.value } }); emit('deals-changed'); }
    catch (e) { errorToast(e); input.value = v; }
  });
  const wide = f.type === 'textarea';
  return h('div', { class: 'field', style: wide ? { gridColumn: '1 / -1' } : null }, [
    h('label', { text: f.label + (f.key === 'budget_usd' && v ? ` · ${fmtMoney(v)}` : '') }), input
  ]);
}

async function addDeal() {
  try {
    const r = await post('/api/deals', { client_id: cur.clientId, owner_id: seesAll() ? null : undefined });
    cur.dealId = r.deal.id;
    emit('deals-changed');
    refresh();
  } catch (e) { errorToast(e); }
}

// ---------- клиент ----------
function renderClient(data) {
  const c = data.client;
  const editable = canEditClient();
  const saveClient = async (body) => {
    try { await patch(`/api/clients/${c.id}`, body); refresh(); emit('deals-changed'); }
    catch (e) { errorToast(e); refresh(); }
  };
  const name = h('input', { class: 'input', value: c.name, disabled: !editable, onchange: (e) => saveClient({ name: e.target.value }) });
  const city = h('input', { class: 'input', value: c.city || '', disabled: !editable, onchange: (e) => saveClient({ city: e.target.value }) });
  const ig = h('input', { class: 'input', value: c.instagram_username ? '@' + c.instagram_username : '', placeholder: '@username', disabled: !editable, onchange: (e) => saveClient({ instagram_username: e.target.value.replace(/^@/, '') }) });

  const phoneInput = h('input', { class: 'input', placeholder: '+996 …', type: 'tel', style: { flex: 1 } });
  const phones = h('div', { class: 'row wrap' }, [
    ...c.phones.map((p) => h('span', { class: 'chip' }, [h('a', { href: 'tel:' + p, text: fmtPhone(p) }), editable ? h('button', { 'aria-label': 'Убрать номер', text: '×', onclick: () => saveClient({ phones: c.phones.filter((x) => x !== p) }) }) : null])),
    !c.phones.length ? h('span', { class: 'muted sm', text: 'Номера нет' }) : null
  ]);
  const addPhone = () => { if (phoneInput.value.trim()) saveClient({ phones: [...c.phones, phoneInput.value.trim()] }); };
  phoneInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') addPhone(); });

  const tagInput = h('input', { class: 'input', placeholder: 'Новый тег', maxlength: 40, style: { flex: 1 } });
  const addTag = () => { if (tagInput.value.trim()) saveClient({ tags: [...c.tags, tagInput.value.trim()] }); };
  tagInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') addTag(); });
  const tags = h('div', { class: 'row wrap' }, [
    ...c.tags.map((t) => h('span', { class: 'chip' }, [t, editable ? h('button', { 'aria-label': 'Убрать тег', text: '×', onclick: () => saveClient({ tags: c.tags.filter((x) => x !== t) }) }) : null])),
    !c.tags.length ? h('span', { class: 'muted sm', text: 'Тегов нет' }) : null
  ]);
  const comment = h('textarea', { class: 'textarea', rows: 2, disabled: !editable, placeholder: 'Комментарий о клиенте', text: c.comment || '', onchange: (e) => saveClient({ comment: e.target.value }) });

  return h('div', { class: 'section' }, [
    h('div', { class: 'sec-title' }, ['Клиент', h('span', { class: 'grow' }), isAdmin() ? h('button', { class: 'btn ghost sm danger', text: 'Удалить клиента', onclick: removeClient }) : null]),
    h('div', { class: 'grid2' }, [
      h('div', { class: 'field' }, [h('label', { text: 'Имя' }), name]),
      h('div', { class: 'field' }, [h('label', { text: 'Город' }), city])
    ]),
    h('div', { class: 'field', style: { marginTop: '10px' } }, [h('label', { text: 'Телефоны' }), phones,
      editable ? h('div', { class: 'row', style: { marginTop: '6px' } }, [phoneInput, h('button', { class: 'btn sm', text: 'Добавить', onclick: addPhone })]) : null]),
    h('div', { class: 'field', style: { marginTop: '10px' } }, [h('label', { text: 'Instagram' }), ig]),
    h('div', { class: 'field', style: { marginTop: '10px' } }, [h('label', { text: 'Теги' }), tags,
      editable ? h('div', { class: 'row', style: { marginTop: '6px' } }, [tagInput, h('button', { class: 'btn sm', text: 'Добавить', onclick: addTag })]) : null]),
    h('div', { class: 'field', style: { marginTop: '10px' } }, [h('label', { text: 'Комментарий' }), comment])
  ]);
}

async function removeClient() {
  const c = cur.data.client;
  if (!(await confirmDialog(`Удалить клиента «${c.name}» вместе с заявками, сообщениями и задачами? Вернуть будет нельзя.`, { ok: 'Удалить', danger: true }))) return;
  try { await del(`/api/clients/${c.id}`); closeCard(); emit('deals-changed'); toast('Клиент удалён'); } catch (e) { errorToast(e); }
}

// ---------- задачи ----------
function renderTasks(data) {
  const open = data.tasks.filter((t) => !t.done_at);
  const nowIso = new Date().toISOString();
  return h('div', { class: 'section' }, [
    h('div', { class: 'sec-title' }, ['Задачи', open.length ? h('span', { class: 'badge', text: open.length }) : null]),
    open.length ? h('div', { class: 'stack', style: { gap: '6px' } }, open.map((t) => h('label', { class: 'row', style: { cursor: 'pointer' } }, [
      h('input', { type: 'checkbox', style: { width: '16px', height: '16px', accentColor: 'var(--success)' }, onchange: async () => { try { await patch(`/api/tasks/${t.id}`, { done: true }); refresh(); } catch (e) { errorToast(e); } } }),
      h('span', { class: 'grow', text: t.title }),
      h('span', { class: 'sm ' + (t.due_at <= nowIso ? 'danger-text' : 'muted'), text: fmtWhen(t.due_at) })
    ]))) : h('div', { class: 'muted sm', text: 'Открытых задач нет' })
  ]);
}

// ---------- лента ----------
function renderTimeline(data) {
  const tabs = [{ key: 'note', title: 'Заметка', render: noteComposer }];
  for (const fn of composerProviders) tabs.push(...[].concat(fn({ client: data.client, deal: deal() }) || []));
  cur.composerTab = tabs.some((t) => t.key === cur.composerTab) ? cur.composerTab : tabs[0].key;
  const area = h('div');
  const tabBar = h('div', { class: 'tabs' });
  const paint = () => {
    clear(tabBar);
    for (const t of tabs) tabBar.appendChild(h('button', { class: 'tab' + (t.key === cur.composerTab ? ' active' : ''), text: t.title, onclick: () => { saveDrafts(); cur.composerTab = t.key; paint(); restoreDrafts(); } }));
    clear(area).appendChild(tabs.find((t) => t.key === cur.composerTab).render({ client: data.client, deal: deal(), refresh }));
  };
  paint();
  return h('div', { class: 'section' }, [
    h('div', { class: 'sec-title', text: 'Лента' }),
    tabBar, area,
    h('div', { class: 'timeline', style: { marginTop: '14px' } }, data.timeline.length ? data.timeline.map(timelineItem) : [h('div', { class: 'muted sm', text: 'Событий пока нет' })])
  ]);
}

function noteComposer({ client, deal: d }) {
  const ta = h('textarea', { class: 'textarea', rows: 2, placeholder: 'Заметка видна только сотрудникам', 'data-draft': 'note' });
  const btn = h('button', { class: 'btn primary sm', text: 'Сохранить заметку' });
  btn.addEventListener('click', () => busy(btn, async () => {
    if (!ta.value.trim()) return;
    await post(`/api/clients/${client.id}/notes`, { text: ta.value.trim(), deal_id: d ? d.id : null });
    ta.value = '';
    cur.drafts.note = '';
    refresh();
  }));
  return h('div', { class: 'stack', style: { gap: '8px' } }, [ta, h('div', { class: 'row' }, [h('span', { class: 'grow' }), btn])]);
}

const CHANNEL = { whatsapp: ['whatsapp', 'wa', 'WhatsApp'], instagram: ['instagram', 'ig', 'Instagram'], site: ['globe', '', 'Сайт'], call: ['phone', 'call', 'Звонок'] };
const ATTACH_NAMES = { image: 'фото', video: 'видео', audio: 'аудио', voice: 'голосовое', document: 'документ', sticker: 'стикер', ig_reel: 'рилс', share: 'публикация', story_mention: 'упоминание в сторис' };
const CALL_STATUS = { answered: 'Отвечен', missed: 'Пропущен', busy: 'Занято', failed: 'Не удался', initiated: 'Соединение…' };

function timelineItem(it) {
  const who = it.user_id ? userName(it.user_id) : '';
  const meta = (extra) => h('div', { class: 'tl-meta', text: [fmtWhen(it.at), extra].filter(Boolean).join(' · ') });
  if (it.kind === 'message') {
    const [ic, cls, chName] = CHANNEL[it.channel] || ['chat', '', it.channel];
    const author = it.author_type === 'client' ? 'Клиент' : it.author_type === 'bot' ? 'Бот' : who || 'Менеджер';
    return h('div', { class: 'tl' }, [
      h('span', { class: 'tl-icon ' + cls }, [icon(ic)]),
      h('div', { class: 'tl-body' }, [
        meta(`${chName} · ${author}${it.status === 'failed' ? ' · не доставлено' : ''}`),
        h('div', { class: 'bubble' + (it.direction === 'out' ? (it.author_type === 'bot' ? ' bot' : ' out') : '') }, [
          it.text || '',
          ...it.attachments.map((a, i) => {
            const href = a.media_id ? `/api/conversations/media/${it.id}/${i}` : a.url;
            const label = '📎 ' + (a.name || ATTACH_NAMES[a.type] || a.type || 'вложение');
            if (href && a.type === 'image') return h('a', { href, target: '_blank', rel: 'noopener' }, [h('img', { src: href, alt: 'Фото', style: { maxWidth: '220px', borderRadius: '8px', marginTop: '4px', display: 'block' } })]);
            return h('div', null, [href ? h('a', { href, target: '_blank', rel: 'noopener', text: label }) : h('span', { class: 'muted', text: label })]);
          })
        ])
      ])
    ]);
  }
  if (it.kind === 'call') {
    const missed = it.status !== 'answered' && it.status !== 'initiated';
    const dir = it.direction === 'in' ? 'Входящий' : 'Исходящий';
    return h('div', { class: 'tl' }, [
      h('span', { class: 'tl-icon ' + (missed ? 'missed' : 'call') }, [icon(missed ? 'missed' : it.direction === 'in' ? 'arrowIn' : 'arrowOut')]),
      h('div', { class: 'tl-body' }, [
        meta(who),
        h('div', null, [`${dir} ${it.channel === 'whatsapp' ? 'WhatsApp-звонок' : 'звонок'} · ${CALL_STATUS[it.status] || it.status}${it.duration ? ' · ' + fmtDuration(it.duration) : ''}`]),
        it.result ? h('div', { class: 'sm' }, [h('b', { text: 'Итог: ' }), it.result]) : null,
        it.comment ? h('div', { class: 'sm muted', text: it.comment }) : null,
        it.has_recording && (seesAll() || it.user_id === store.me.id) ? h('audio', { controls: true, preload: 'none', src: `/api/calls/${it.id}/recording` }) : null
      ])
    ]);
  }
  const p = it.payload || {};
  const map = {
    note: ['note', p.text],
    status: ['swap', `Этап: ${p.from || '—'} → ${p.to}`],
    assign: ['user', `Ответственный: ${p.to_name}${p.reason ? ' (' + p.reason + ')' : ''}`],
    fields: ['car', 'Изменено: ' + (p.changed || []).map((c) => `${fieldLabel(c.key)}: ${c.from ?? '—'} → ${c.to ?? '—'}`).join('; ')],
    task: ['tasks', p.action === 'done' ? `Задача выполнена: ${p.title}` : `Поставлена задача: ${p.title} (${fmtWhen(p.due_at)})`],
    wa_link: ['whatsapp', 'Открыт чат WhatsApp'],
    handoff: ['bot', `Диалог передан менеджеру${p.reason ? ': ' + p.reason : ''}`],
    system: ['info', p.text || 'Событие']
  };
  const [ic, text] = map[it.type] || ['info', p.text || it.type];
  return h('div', { class: 'tl' }, [
    h('span', { class: 'tl-icon' }, [icon(ic)]),
    h('div', { class: 'tl-body' }, [meta(who), h('div', { style: { whiteSpace: 'pre-wrap' }, text })])
  ]);
}

function fieldLabel(key) {
  const f = store.fields.find((x) => x.key === key);
  return f ? f.label : key;
}
