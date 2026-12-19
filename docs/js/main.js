// Запуск интерфейса: вход, каркас (меню, верхняя панель), маршрутизация по #/адресам
import { h, clear, toast, modal, errorToast, busy, initials, fmtWhen } from './dom.js';
import { get, post, setUnauthorizedHandler, login as signIn, logout as signOut, setupAdmin, passwordKey, apiUrl, setApiUrl, startDemo, isDemo, hasToken } from './api.js';
import { store, on, emit, isManager, ROLE_NAMES } from './store.js';
import { icon } from './icons.js';
import { connectRealtime, disconnectRealtime } from './realtime.js';
import { unlockAudio, soundOn, onSoundChange, playChime, browserNotify, askNotificationPermission } from './sound.js';
import { startReminders, stopReminders } from './reminders.js';
import { openCard, closeCard } from './views/card.js';
import { VIEWS } from './views/index.js';
import './messaging.js';

const app = document.getElementById('app');
let cleanupView = null;
let unsubs = [];

// ---------- вход ----------
const input = (attrs) => h('input', { class: 'input', required: true, ...attrs });
const field = (label, node, hint) => h('div', { class: 'field' }, [h('label', { for: node.id, text: label }), node, hint ? h('div', { class: 'sm muted', text: hint }) : null]);
const link = (text, onclick) => h('button', { class: 'btn ghost sm', type: 'button', text, onclick });

// Экран с одной формой: вход, первый администратор, адрес таблицы
function authScreen({ title, text, message, fields, submit, onSubmit, links }) {
  stopApp();
  clear(app);
  const err = h('div', { class: 'alert error', role: 'alert', hidden: !message, text: message || '' });
  const btn = h('button', { class: 'btn primary', type: 'submit', text: submit, style: { width: '100%', height: '40px' } });
  const form = h('form', { class: 'card stack', novalidate: true }, [
    h('div', { class: 'brand' }, [h('span', { class: 'brand-mark', text: 'FG' }), h('div', null, ['FIRDAWS GROUP', h('small', { text: 'CRM отдела продаж' })])]),
    h('h1', { text: title, style: { fontSize: '20px', margin: '12px 0 0' } }),
    text ? h('div', { class: 'muted', text }) : null, ...fields, err, btn, h('div', { class: 'row wrap' }, links)
  ]);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.hidden = true;
    btn.disabled = true;
    btn.textContent = 'Подождите…';
    try { await onSubmit(); } catch (e2) { err.textContent = e2.message; err.hidden = false; }
    finally { btn.disabled = false; btn.textContent = submit; }
  });
  app.appendChild(h('div', { class: 'login' }, [form]));
  form.querySelector('input').focus();
}

const demoLink = () => link('Посмотреть демо', () => { startDemo(); boot(); });

function renderConnect() {
  const url = input({ id: 'url', type: 'url', placeholder: 'https://script.google.com/macros/s/…/exec' });
  authScreen({
    title: 'Подключите Google Таблицу', text: 'Вставьте ссылку веб-приложения Apps Script. Как её получить — в инструкции README на GitHub.',
    fields: [field('Ссылка', url)], submit: 'Подключить', links: [demoLink()],
    onSubmit: () => { setApiUrl(url.value); renderSetup(); }
  });
}

function renderSetup() {
  const code = input({ id: 'code', autocomplete: 'off', autocapitalize: 'characters' });
  const name = input({ id: 'name', autocomplete: 'name' });
  const login = input({ id: 'login', autocomplete: 'username', autocapitalize: 'none' });
  const password = input({ id: 'password', type: 'password', autocomplete: 'new-password' });
  authScreen({
    title: 'Создать администратора', text: 'Код показывает таблица: меню «CRM» → «Код администратора». Он же поможет, если забыли пароль: введите свой логин и новый пароль.',
    fields: [field('Код из таблицы', code), field('Ваше имя', name), field('Логин', login, 'Латиница, от 3 символов'), field('Пароль', password, 'Не короче 8 символов')],
    submit: 'Создать и войти', links: [link('У меня есть логин', () => renderLogin())],
    onSubmit: async () => { await setupAdmin({ code: code.value, name: name.value, login: login.value, password: password.value }); await boot(); }
  });
}

function renderLogin(message) {
  if (!apiUrl()) return renderConnect();
  const login = input({ id: 'login', autocomplete: 'username', autocapitalize: 'none' });
  const password = input({ id: 'password', type: 'password', autocomplete: 'current-password' });
  authScreen({
    title: 'Вход', message, fields: [field('Логин', login), field('Пароль', password)], submit: 'Войти',
    links: [link('Впервые здесь? Создать администратора', () => renderSetup()), demoLink()],
    onSubmit: async () => {
      if (!login.value.trim() || !password.value) throw new Error('Введите логин и пароль');
      await signIn(login.value, password.value);
      await boot();
    }
  });
}

setUnauthorizedHandler(() => { if (store.me) { store.me = null; renderLogin('Сессия завершилась. Войдите снова.'); } });

// ---------- запуск ----------
async function boot() {
  if (!hasToken()) return renderLogin();
  if (!app.firstChild) app.appendChild(h('div', { class: 'login' }, [h('div', { class: 'muted', text: 'Загружаем данные из таблицы…' })]));
  let data;
  try { data = await get('/api/bootstrap'); } catch (e) {
    if (e.status === 401) return renderLogin();
    clear(app).appendChild(h('div', { class: 'login' }, [h('div', { class: 'card alert error', text: 'Не удалось загрузить CRM: ' + e.message }), h('button', { class: 'btn', text: 'Повторить', onclick: () => { clear(app); boot(); } })]));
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
    h('div', { class: 'brand' }, [h('span', { class: 'brand-mark', text: 'FG' }), h('div', null, ['FIRDAWS GROUP', h('small', { text: ROLE_NAMES[store.me.role] })])]),
    navBox,
    h('div', { class: 'sidebar-foot' }, [
      h('div', { class: 'nav-item', onclick: openProfile }, [h('span', { class: 'avatar', text: initials(store.me.name) }), h('span', { class: 'grow', text: store.me.name })]),
      h('div', { class: 'nav-item', onclick: logout }, [icon('logout'), 'Выйти'])
    ])
  ]);
  viewRoot = h('div', { class: 'page' });
  const main = h('div', { class: 'main' }, [renderTopbar(), isDemo() ? h('div', { class: 'alert info demo-note', text: 'Демо: клиенты выдуманы, изменения пропадут после обновления страницы.' }) : null, viewRoot]);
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
    store.sla_minutes = (await get('/api/bootstrap')).sla_minutes;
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
  const input = h('input', { class: 'input', type: 'search', placeholder: 'Поиск: имя, телефон, модель кресла, @instagram', 'aria-label': 'Поиск' });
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
            h('div', { class: 'sm muted', text: [d.client.phones[0], d.fields.brand].filter(Boolean).join(' · ') })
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
      box.disabled = true;
      const { user } = await post('/api/users/me/online', { online: box.checked });
      Object.assign(store.me, user);
    } catch (e) { errorToast(e); }
    box.disabled = false;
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
      if (!count.hidden) { count.hidden = true; post('/api/notifications/read', {}).catch(() => {}); }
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
  const cur = h('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
  const next = h('input', { class: 'input', type: 'password', autocomplete: 'new-password' });
  const save = h('button', { class: 'btn primary', text: 'Сменить пароль' });
  const m = modal({
    title: store.me.name,
    body: [
      h('div', { class: 'muted', text: `${ROLE_NAMES[store.me.role]} · логин ${store.me.login}` }),
      h('div', { class: 'field' }, [h('label', { text: 'Текущий пароль' }), cur]),
      h('div', { class: 'field' }, [h('label', { text: 'Новый пароль (от 8 символов)' }), next])
    ],
    actions: [save]
  });
  save.addEventListener('click', () => busy(save, async () => {
    await post('/api/auth/password', { current: await passwordKey(store.me.login, cur.value), key: await passwordKey(store.me.login, next.value) });
    m.close();
    toast('Пароль изменён', 'На других устройствах нужно будет войти заново.', { type: 'success' });
  }));
}

async function logout() {
  store.me = null;
  stopApp();
  signOut().catch(() => {}); // сессия на этом устройстве уже забыта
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
  document.title = view.title + ' — FIRDAWS GROUP';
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
