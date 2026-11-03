// Задачи и напоминания: просроченные, на сегодня, позже. РОП и админ могут смотреть задачи сотрудников.
import { h, clear, fmtWhen, fmtPhone, toLocalInput, errorToast, modal, busy } from '../dom.js';
import { get, patch, post, del } from '../api.js';
import { store, on, seesAll, managers } from '../store.js';
import { icon } from '../icons.js';
import { openCard } from './card.js';
import { checkReminders } from '../reminders.js';

export async function render(root) {
  let who = '';
  let showDone = false;
  const statsBox = h('div', { class: 'stats' });
  const list = h('div', { class: 'stack' });
  const whoSel = seesAll() ? h('select', { class: 'select', style: { width: 'auto' } }, [
    h('option', { value: '', text: 'Мои задачи' }), h('option', { value: 'all', text: 'Все сотрудники' }),
    ...store.users.filter((u) => u.active && u.id !== store.me.id).map((u) => h('option', { value: u.id, text: u.name }))
  ]) : null;
  if (whoSel) whoSel.addEventListener('change', () => { who = whoSel.value; load(); });
  const doneBtn = h('button', { class: 'btn ghost', text: 'Выполненные', onclick: () => { showDone = !showDone; doneBtn.textContent = showDone ? 'Текущие' : 'Выполненные'; load(); } });
  root.append(
    h('div', { class: 'page-head' }, [h('h1', { text: 'Задачи и напоминания' }), whoSel, doneBtn,
      h('button', { class: 'btn primary', onclick: () => taskDialog({}, load) }, [icon('plus'), 'Задача'])]),
    statsBox,
    list
  );

  async function load() {
    const dayEnd = new Date(); dayEnd.setHours(24, 0, 0, 0);
    let data;
    try { data = await get(`/api/tasks?day_end=${encodeURIComponent(dayEnd.toISOString())}${who ? '&user=' + who : ''}${showDone ? '&done=1' : ''}`); }
    catch (e) { return errorToast(e); }
    clear(statsBox).append(
      h('div', { class: 'stat' + (data.counts.overdue ? ' alert' : '') }, [h('div', { class: 'num', text: data.counts.overdue }), h('div', { class: 'cap', text: 'Просрочено' })]),
      h('div', { class: 'stat' }, [h('div', { class: 'num', text: data.counts.today }), h('div', { class: 'cap', text: 'На сегодня' })]),
      h('div', { class: 'stat' }, [h('div', { class: 'num', text: data.tasks.filter((t) => !t.done_at).length }), h('div', { class: 'cap', text: 'Всего открытых' })])
    );
    clear(list);
    if (!data.tasks.length) {
      list.appendChild(h('div', { class: 'empty', text: showDone ? 'Выполненных задач пока нет.' : 'Задач нет. Их можно ставить из карточки клиента или кнопкой «Задача».' }));
      return;
    }
    const nowIso = new Date().toISOString();
    for (const t of data.tasks) {
      const st = t.done_at ? '' : t.due_at <= nowIso ? 'overdue' : t.due_at < dayEnd.toISOString() ? 'today' : '';
      const assignee = store.users.find((u) => u.id === t.user_id);
      list.appendChild(h('div', { class: 'task ' + st }, [
        h('input', { type: 'checkbox', checked: !!t.done_at, title: 'Выполнено', onchange: async (e) => {
          try { await patch(`/api/tasks/${t.id}`, { done: e.target.checked }); load(); checkReminders(); } catch (err) { errorToast(err); }
        } }),
        h('div', { class: 'when', text: (st === 'overdue' ? 'Просрочено · ' : '') + fmtWhen(t.due_at) }),
        h('div', { class: 'grow' }, [
          h('div', { text: t.title, style: { fontWeight: 500, textDecoration: t.done_at ? 'line-through' : '' } }),
          t.client_name ? h('a', { href: '#', class: 'sm', onclick: (e) => { e.preventDefault(); openCard(t.client_id, t.deal_id); } }, [t.client_name + (t.client_phone ? ' · ' + fmtPhone(t.client_phone) : '')]) : null,
          who && assignee ? h('div', { class: 'sm muted', text: assignee.name }) : null
        ]),
        t.done_at ? null : h('div', { class: 'row' }, [
          h('button', { class: 'btn sm', text: 'Перенести', onclick: () => taskDialog(t, load) }),
          h('button', { class: 'btn ghost sm icon', title: 'Удалить', onclick: async () => { try { await del(`/api/tasks/${t.id}`); load(); } catch (e) { errorToast(e); } } }, [icon('close')])
        ])
      ]));
    }
  }

  const unsubs = [on('rt:task', load)];
  await load();
  return () => unsubs.forEach((u) => u());
}

// Быстрые сроки, как в старой CRM
export function quickDates(onPick) {
  const mk = (label, fn) => h('button', { type: 'button', class: 'btn sm', text: label, onclick: () => { const d = new Date(); fn(d); onPick(d); } });
  return h('div', { class: 'row wrap' }, [
    mk('Через час', (d) => d.setHours(d.getHours() + 1)),
    mk('Завтра в 10:00', (d) => { d.setDate(d.getDate() + 1); d.setHours(10, 0, 0, 0); }),
    mk('Через 3 дня', (d) => { d.setDate(d.getDate() + 3); d.setHours(10, 0, 0, 0); }),
    mk('Через неделю', (d) => { d.setDate(d.getDate() + 7); d.setHours(10, 0, 0, 0); })
  ]);
}

// Создание или перенос задачи. task: { id?, title, due_at, client_id, deal_id }
export function taskDialog(task, onSaved) {
  const title = h('input', { class: 'input', value: task.title || '', placeholder: 'Перезвонить, отправить варианты…' });
  const due = h('input', { class: 'input', type: 'datetime-local', value: toLocalInput(task.due_at ? new Date(task.due_at) : new Date(Date.now() + 3600e3)) });
  const assignee = seesAll() && !task.id ? h('select', { class: 'select' }, [
    h('option', { value: store.me.id, text: 'Себе' }), ...managers().filter((u) => u.id !== store.me.id).map((u) => h('option', { value: u.id, text: u.name }))
  ]) : null;
  const save = h('button', { class: 'btn primary', text: task.id ? 'Сохранить' : 'Поставить задачу' });
  const m = modal({
    title: task.id ? 'Задача' : 'Новая задача',
    body: [
      h('div', { class: 'field' }, [h('label', { text: 'Что сделать' }), title]),
      h('div', { class: 'field' }, [h('label', { text: 'Когда напомнить' }), due, quickDates((d) => { due.value = toLocalInput(d); })]),
      assignee ? h('div', { class: 'field' }, [h('label', { text: 'Исполнитель' }), assignee]) : null
    ],
    actions: [save]
  });
  save.addEventListener('click', () => busy(save, async () => {
    if (!title.value.trim()) throw new Error('Напишите, что нужно сделать');
    const body = { title: title.value.trim(), due_at: new Date(due.value).toISOString() };
    if (task.id) await patch(`/api/tasks/${task.id}`, body);
    else await post('/api/tasks', { ...body, client_id: task.client_id || null, deal_id: task.deal_id || null, user_id: assignee ? Number(assignee.value) : undefined });
    m.close();
    onSaved && onSaved();
    checkReminders();
  }));
}
