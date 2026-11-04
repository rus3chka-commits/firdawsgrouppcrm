// Запуск интерфейса: вход, каркас (меню, верхняя панель), маршрутизация по #/адресам
import { h, clear, toast, modal, errorToast, busy, initials, fmtWhen } from './dom.js';
import { get, post, setUnauthorizedHandler } from './api.js';
import { store, on, emit, isManager, ROLE_NAMES } from './store.js';
import { icon } from './icons.js';
import { connectRealtime, disconnectRealtime } from './realtime.js';
import { unlockAudio, soundOn, onSoundChange, playChime, browserNotify, askNotificationPermission } from './sound.js';
import { startReminders, stopReminders } from './reminders.js';
import { openCard, closeCard } from './views/card.js';
import { VIEWS } from './views/index.js';
import { openIncomingCall } from './calls.js';
import './messaging.js';

const app = document.getElementById('app');
let cleanupView = null;
let unsubs = [];

// ---------- вход ----------
function renderLogin(message) {
  stopApp();
  clear(app);
  const err = h('div', { class: 'alert error', hidden: !message, text: message || '' });
  const login = h('input', { class: 'input', id: 'login', autocomplete: 'username', autocapitalize: 'none', required: true });
  const password = h('input', { class: 'input', id: 'password', type: 'password', autocomplete: 'current-password', required: true });
  const btn = h('button', { class: 'btn primary', type: 'submit', text: 'Войти', style: { width: '100%', height: '40px' } });
  const form = h('form', { class: 'card stack', novalidate: true }, [
    h('div', { class: 'brand' }, [h('span', { class: 'brand-mark', text: 'ДЧ' }), h('div', null, ['Дастан Чайна', h('small', { text: 'CRM отдела продаж' })])]),
    h('h1', { text: 'Вход', style: { fontSize: '20px', margin: '12px 0 0' } }),
    h('div', { class: 'field' }, [h('label', { for: 'login', text: 'Логин' }), login]),
    h('div', { class: 'field' }, [h('label', { for: 'password', text: 'Пароль' }), password]),
    err,
    btn
  ]);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.hidden = true;
    if (!login.value.trim() || !password.value) { err.textContent = 'Введите логин и пароль'; err.hidden = false; return; }
    btn.disabled = true;
    try {
      await post('/api/auth/login', { login: login.value.trim(), password: password.value });
      await boot();
    } catch (e2) {
      err.textContent = e2.message;
      err.hidden = false;
    } finally { btn.disabled = false; }
  });
  app.appendChild(h('div', { class: 'login' }, [form]));
  login.focus();
}

setUnauthorizedHandler(() => { if (store.me) { store.me = null; renderLogin('Сессия завершилась. Войдите снова.'); } });

// ---------- запуск ----------
async function boot() {
  let data;
  try { data = await get('/api/bootstrap'); } catch (e) {
    if (e.status === 401) return renderLogin();
    clear(app).appendChild(h('div', { class: 'login' }, [h('div', { class: 'card alert error', text: 'Не удалось загрузить CRM: ' + e.message })]));
    return;
  }
  Object.assign(store, data);
  renderShell();
  connectRealtime();
  startReminders();
  askNotificationPermission();
  if (!soundOn()) {
    const t = toast('Включите звук уведомлений', 'Нажмите сюда, иначе заявки и напоминания придут без звука.', { sticky: true, onClick: () => unlockAudio().then(playChime) });
    onSoundChange((ok) => ok && t.remove());
  }
  route();
}

function stopApp() {
  disconnectRealtime();
  stopReminders();
  closeCard();
  if (cleanupView) cleanupView();
  cleanupView = null;
  unsubs.forEach((u) => u());
  unsubs = [];
}

// ---------- каркас ----------
let viewRoot, navBox;

function renderShell() {
  clear(app);
  navBox = h('nav', { class: 'stack', style: { gap: '2px' } });
  const sidebar = h('aside', { class: 'sidebar' }, [
    h('div', { class: 'brand' }, [h('span', { class: 'brand-mark', text: 'ДЧ' }), h('div', null, ['Дастан Чайна', h('small', { text: ROLE_NAMES[store.me.role] })])]),
    navBox,
    h('div', { class: 'sidebar-foot' }, [
      h('div', { class: 'nav-item', onclick: openProfile }, [h('span', { class: 'avatar', text: initials(store.me.name) }), h('span', { class: 'grow', text: store.me.name })]),
      h('div', { class: 'nav-item', onclick: logout }, [icon('logout'), 'Выйти'])
    ])
  ]);
  viewRoot = h('div', { class: 'page' });
  const main = h('div', { class: 'main' }, [renderTopbar(), viewRoot]);
  app.appendChild(h('div', { class: 'layout' }, [sidebar, main]));
  renderNav();
  // Клик по пункту меню на телефоне закрывает меню
  sidebar.addEventListener('click', (e) => { if (e.target.closest('.nav-item')) document.body.classList.remove('nav-open'); });
  document.body.addEventListener('click', (e) => {
    if (document.body.classList.contains('nav-open') && !e.target.closest('.sidebar') && !e.target.closest('.burger')) document.body.classList.remove('nav-open');
  });
  unsubs.push(on('task-counts', renderNav));
  unsubs.push(on('rt:user', (u) => {
    const i = store.users.findIndex((x) => x.id === u.id);
    if (i >= 0) store.users[i] = u; else store.users.push(u);
    if (u.id === store.me.id) { Object.assign(store.me, u); emit('me-changed'); }
  }));
  unsubs.push(on('rt:pipeline', async () => {
    const d = await get('/api/pipeline?all=1');
    store.stages = d.stages;
    store.fields = d.fields;
    emit('pipeline-changed');
  }));
  unsubs.push(on('rt:notification', onNotification));
}

// Счётчики в меню: emit('badge', { name, n }) из любого модуля
const badges = {};
on('badge', ({ name, n }) => { badges[name] = n; renderNav(); });
on('task-counts', (c) => { badges.tasks = c.overdue + c.today; });

function renderNav() {
  if (!navBox) return;
  const current = (location.hash.slice(2).split('?')[0]) || defaultView();
  clear(navBox);
  let group = null;
  for (const v of VIEWS.filter((x) => x.roles.includes(store.me.role) && !x.hidden)) {
    if (v.group && v.group !== group) {
      group = v.group;
      navBox.appendChild(h('div', { class: 'nav-title', text: v.group }));
    }
    const n = badges[v.badge];
    navBox.appendChild(h('a', { class: 'nav-item' + (current === v.path ? ' active' : ''), href: '#/' + v.path }, [
      icon(v.icon), h('span', { class: 'grow', text: v.title }), n ? h('span', { class: 'count', text: n > 99 ? '99+' : n }) : null
    ]));
  }
}

function renderTopbar() {
  const results = h('div', { class: 'dropdown', hidden: true, style: { left: 0, right: 'auto', width: '100%' } });
  const input = h('input', { class: 'input', type: 'search', placeholder: 'Поиск: имя, телефон, марка, @instagram', 'aria-label': 'Поиск' });
  let t = null;
  input.addEventListener('input', () => {
    clearTimeout(t);
    const q = input.value.trim();
    if (q.length < 2) { results.hidden = true; return; }
    t = setTimeout(async () => {
      try {
        const { deals } = await get('/api/deals?q=' + encodeURIComponent(q));
        clear(results);
        if (!deals.length) results.appendChild(h('div', { class: 'item muted', text: 'Ничего не нашлось' }));
        for (const d of deals.slice(0, 8)) {
          results.appendChild(h('div', { class: 'item', onclick: () => { results.hidden = true; openCard(d.client_id, d.id); } }, [
            h('div', { text: d.client.name, style: { fontWeight: 600 } }),
            h('div', { class: 'sm muted', text: [d.client.phones[0], [d.fields.brand, d.fields.model].filter(Boolean).join(' ')].filter(Boolean).join(' · ') })
          ]));
        }
        if (deals.length > 8) results.appendChild(h('a', { class: 'item', href: '#/deals?q=' + encodeURIComponent(q), text: `Все результаты (${deals.length})`, onclick: () => { results.hidden = true; } }));
        results.hidden = false;
      } catch (e) { /* поиск не критичен */ }
    }, 250);
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { results.hidden = true; location.hash = '#/deals?q=' + encodeURIComponent(input.value.trim()); } });
  document.addEventListener('click', (e) => { if (!e.target.closest('.search')) results.hidden = true; });

  const soundBtn = h('button', { class: 'btn ghost icon', title: 'Звук уведомлений', onclick: () => unlockAudio().then(playChime) });
  const renderSound = () => { clear(soundBtn).appendChild(icon(soundOn() ? 'sound' : 'mute')); soundBtn.style.color = soundOn() ? '' : 'var(--danger)'; };
  onSoundChange(renderSound);
  renderSound();

  return h('header', { class: 'topbar' }, [
    h('button', { class: 'btn ghost icon burger', 'aria-label': 'Меню', onclick: () => document.body.classList.toggle('nav-open') }, [icon('menu')]),
    h('div', { class: 'search' }, [icon('search'), input, results]),
    h('div', { class: 'spacer' }),
    isManager() ? renderOnlineToggle() : null,
    store.features.telephony === 'manual' ? h('button', { class: 'btn', title: 'Записать входящий звонок на номер компании', onclick: openIncomingCall }, [icon('arrowIn'), h('span', { class: 'hide-mobile', text: 'Входящий' })]) : null,
    soundBtn,
    renderBell(),
    h('button', { class: 'btn primary', onclick: () => import('./views/newdeal.js').then((m) => m.openNewDeal()) }, [icon('plus'), h('span', { class: 'hide-mobile', text: 'Заявка' })])
  ]);
}

// «На линии»: менеджер получает новые заявки, только когда включено
function renderOnlineToggle() {
  const box = h('input', { type: 'checkbox' });
  const label = h('span', { class: 'label' });
  const wrap = h('label', { class: 'switch online-toggle', title: 'Заявки раздаются только тем, кто на линии' }, [box, label]);
  const paint = () => {
    box.checked = !!store.me.online;
    label.textContent = store.me.online ? 'На линии' : 'Не на линии';
    wrap.classList.toggle('on', !!store.me.online);
  };
  box.addEventListener('change', async () => {
    try {
      const { user } = await post('/api/users/me/online', { online: box.checked });
      Object.assign(store.me, user);
    } catch (e) { errorToast(e); }
    paint();
  });
  unsubs.push(on('me-changed', paint));
  paint();
  return wrap;
}

function renderBell() {
  const count = h('span', { class: 'count', hidden: true });
  const list = h('div', { class: 'dropdown', hidden: true });
  const btn = h('button', { class: 'btn ghost icon', 'aria-label': 'Уведомления' }, [icon('bell')]);
  const wrap = h('div', { class: 'bell', style: { position: 'relative' } }, [btn, count, list]);
  const load = async () => {
    const d = await get('/api/notifications');
    count.textContent = d.unread;
    count.hidden = !d.unread;
    clear(list);
    if (!d.notifications.length) list.appendChild(h('div', { class: 'item muted', text: 'Уведомлений пока нет' }));
    for (const n of d.notifications) {
      list.appendChild(h('div', { class: 'item' + (n.read_at ? '' : ' unread'), onclick: () => { list.hidden = true; if (n.link && n.link.clientId) openCard(n.link.clientId, n.link.dealId); } }, [
        h('div', { text: n.title, style: { fontWeight: 600 } }),
        n.body ? h('div', { class: 'sm', text: n.body }) : null,
        h('div', { class: 'sm faint', text: fmtWhen(n.created_at) })
      ]));
    }
  };
  btn.addEventListener('click', async () => {
    list.hidden = !list.hidden;
    if (!list.hidden) {
      await load();
      if (!count.hidden) { await post('/api/notifications/read', {}); count.hidden = true; }
    }
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('.bell')) list.hidden = true; });
  unsubs.push(on('rt:notification', () => load().catch(() => {})));
  load().catch(() => {});
  return wrap;
}

// Новая заявка, передача, SLA: окошко, звук, уведомление браузера
function onNotification(n) {
  const open = () => { if (n.link && n.link.clientId) openCard(n.link.clientId, n.link.dealId); };
  const urgent = ['lead.new', 'lead.offered', 'deal.assigned', 'sla.missed', 'call.missed'].includes(n.type);
  toast(n.title, n.body, { onClick: open, sticky: urgent, type: n.type === 'sla.missed' ? 'danger' : '' });
  if (n.sound !== false) playChime();
  browserNotify(n.title, n.body, open);
}

// ---------- профиль ----------
function openProfile() {
  const phone = h('input', { class: 'input', type: 'tel', value: store.me.phone || '', placeholder: '+996 …' });
  const savePhone = h('button', { class: 'btn', text: 'Сохранить' });
  savePhone.addEventListener('click', () => busy(savePhone, async () => {
    const { user } = await post('/api/users/me/phone', { phone: phone.value.trim() });
    Object.assign(store.me, user);
    phone.value = user.phone || '';
    toast('Телефон сохранён', 'На него будут приходить звонки из CRM.', { type: 'success' });
  }));
  const cur = h('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
  const next = h('input', { class: 'input', type: 'password', autocomplete: 'new-password' });
  const save = h('button', { class: 'btn primary', text: 'Сменить пароль' });
  const m = modal({
    title: store.me.name,
    body: [
      h('div', { class: 'muted', text: `${ROLE_NAMES[store.me.role]} · логин ${store.me.login}` }),
      h('div', { class: 'field' }, [h('label', { text: 'Мой телефон для звонков из CRM' }), h('div', { class: 'row' }, [phone, savePhone]),
        h('div', { class: 'sm muted', text: 'Кнопка «Позвонить» сначала звонит вам на этот номер, потом соединяет с клиентом.' })]),
      h('div', { class: 'nav-sep' }),
      h('div', { class: 'field' }, [h('label', { text: 'Текущий пароль' }), cur]),
      h('div', { class: 'field' }, [h('label', { text: 'Новый пароль (от 8 символов)' }), next])
    ],
    actions: [save]
  });
  save.addEventListener('click', () => busy(save, async () => {
    await post('/api/auth/password', { current: cur.value, password: next.value });
    m.close();
    toast('Пароль изменён', 'На других устройствах нужно будет войти заново.', { type: 'success' });
  }));
}

async function logout() {
  try { await post('/api/auth/logout'); } catch (e) { /* всё равно выходим */ }
  store.me = null;
  renderLogin();
}

// ---------- маршруты ----------
function defaultView() { return 'kanban'; }

async function route() {
  if (!store.me || !viewRoot) return;
  const [path, query] = location.hash.slice(2).split('?');
  const view = VIEWS.find((v) => v.path === (path || defaultView()) && v.roles.includes(store.me.role));
  if (!view) { location.hash = '#/' + defaultView(); return; }
  if (cleanupView) cleanupView();
  cleanupView = null;
  closeCard();
  clear(viewRoot);
  renderNav();
  document.title = view.title + ' — Дастан Чайна';
  try {
    const mod = await view.load();
    cleanupView = (await mod.render(viewRoot, Object.fromEntries(new URLSearchParams(query || '')))) || null;
  } catch (e) {
    console.error(e);
    viewRoot.appendChild(h('div', { class: 'alert error', text: 'Не удалось открыть раздел: ' + e.message }));
  }
}

window.addEventListener('hashchange', route);
boot();
