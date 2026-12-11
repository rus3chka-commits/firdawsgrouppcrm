// Сотрудники (только админ): добавление, роли, телефон и внутренний номер для звонков, сброс пароля, отключение
import { h, clear, errorToast, modal, busy, toast, initials, fmtPhone, confirmDialog } from '../dom.js';
import { get, post, patch } from '../api.js';
import { store, ROLE_NAMES } from '../store.js';

export async function render(root) {
  const tbody = h('tbody');
  root.append(
    h('div', { class: 'page-head' }, [h('h1', { text: 'Сотрудники' }), h('button', { class: 'btn primary', text: 'Добавить сотрудника', onclick: () => userDialog(null, load) })]),
    h('div', { class: 'alert info', style: { marginBottom: '12px' }, text: 'Удалять сотрудников нельзя — их заявки и история сохраняются. Ушедшего сотрудника отключите: он не сможет войти, а его заявки можно перераспределить.' }),
    h('div', { class: 'table-wrap' }, [h('table', { class: 'table' }, [
      h('thead', null, [h('tr', null, ['Сотрудник', 'Логин', 'Роль', 'Телефон', 'Внутр. номер', 'Статус', ''].map((t) => h('th', { text: t })))]),
      tbody
    ])])
  );

  async function load() {
    let users;
    try { users = (await get('/api/users')).users; } catch (e) { return errorToast(e); }
    store.users = users;
    clear(tbody);
    for (const u of users) {
      tbody.appendChild(h('tr', { style: { opacity: u.active ? 1 : 0.55 } }, [
        h('td', null, [h('span', { class: 'row' }, [h('span', { class: 'avatar' + (u.online ? ' online' : ''), text: initials(u.name) }), u.name])]),
        h('td', { text: u.login }),
        h('td', { text: ROLE_NAMES[u.role] }),
        h('td', { class: 'nowrap', text: fmtPhone(u.phone) || '—' }),
        h('td', { text: u.sip || '—' }),
        h('td', null, [h('span', { class: 'badge ' + (u.active ? (u.online ? 'success' : '') : 'danger'), text: !u.active ? 'Отключён' : u.online ? 'На линии' : 'Активен' })]),
        h('td', { style: { textAlign: 'right' } }, [h('button', { class: 'btn sm', text: 'Изменить', onclick: () => userDialog(u, load) })])
      ]));
    }
  }
  await load();
}

function userDialog(u, onSaved) {
  const name = h('input', { class: 'input', value: u ? u.name : '' });
  const login = h('input', { class: 'input', value: u ? u.login : '', autocapitalize: 'none' });
  const role = h('select', { class: 'select' }, Object.entries(ROLE_NAMES).map(([v, t]) => h('option', { value: v, text: t })));
  role.value = u ? u.role : 'manager';
  const phone = h('input', { class: 'input', type: 'tel', value: u ? u.phone : '', placeholder: '+996 …' });
  const sip = h('input', { class: 'input', value: u ? u.sip : '', placeholder: 'логин или внутренний номер в АТС, например 101' });
  const password = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', placeholder: u ? 'Оставьте пустым, чтобы не менять' : 'Не короче 8 символов' });
  const save = h('button', { class: 'btn primary', text: u ? 'Сохранить' : 'Добавить' });
  const toggle = u && u.id !== store.me.id ? h('button', { class: 'btn ' + (u.active ? 'danger' : ''), text: u.active ? 'Отключить' : 'Включить' }) : null;
  const m = modal({
    title: u ? u.name : 'Новый сотрудник',
    body: [
      h('div', { class: 'grid2' }, [h('div', { class: 'field' }, [h('label', { text: 'Имя' }), name]), h('div', { class: 'field' }, [h('label', { text: 'Логин' }), login])]),
      h('div', { class: 'field' }, [h('label', { text: 'Роль' }), role]),
      h('div', { class: 'grid2' }, [
        h('div', { class: 'field' }, [h('label', { text: 'Телефон для звонков' }), phone]),
        h('div', { class: 'field' }, [h('label', { text: 'Внутренний номер АТС' }), sip])
      ]),
      h('div', { class: 'sm muted', text: 'Для callback-звонка нужен телефон или внутренний номер. Внутренний номер также используется, чтобы направлять входящие звонки менеджеру клиента.' }),
      h('div', { class: 'field' }, [h('label', { text: u ? 'Новый пароль' : 'Пароль' }), password])
    ],
    actions: [toggle, h('span', { class: 'grow' }), save].filter(Boolean)
  });
  save.addEventListener('click', () => busy(save, async () => {
    const body = { name: name.value.trim(), login: login.value.trim(), role: role.value, phone: phone.value.trim(), sip: sip.value.trim() };
    if (password.value) body.password = password.value;
    if (u) await patch(`/api/users/${u.id}`, body);
    else await post('/api/users', body);
    m.close();
    toast(u ? 'Сохранено' : 'Сотрудник добавлен', password.value ? 'Передайте сотруднику логин и пароль лично.' : '', { type: 'success' });
    onSaved();
  }));
  if (toggle) toggle.addEventListener('click', async () => {
    if (u.active && !(await confirmDialog(`Отключить «${u.name}»? Он не сможет войти в CRM.`, { ok: 'Отключить', danger: true }))) return;
    try { await patch(`/api/users/${u.id}`, { active: !u.active }); m.close(); onSaved(); } catch (e) { errorToast(e); }
  });
}
