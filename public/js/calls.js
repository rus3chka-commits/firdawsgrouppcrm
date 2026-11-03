// Звонки в интерфейсе: кнопки в карточке клиента и форма «итог звонка»
import { h, modal, busy, toast, errorToast, fmtPhone, fmtDuration, toLocalInput } from './dom.js';
import { post } from './api.js';
import { store, on, emit, activeStages } from './store.js';
import { icon } from './icons.js';
import { addCardActions, refresh as refreshCard } from './views/card.js';
import { quickDates } from './views/tasks.js';

export const CALL_RESULTS = ['Дозвонился, договорились', 'Дозвонился, думает', 'Перезвонить позже', 'Не дозвонился', 'Не интересно', 'Другое'];

async function call(client, deal, phone, btn) {
  await busy(btn, async () => {
    const r = await post('/api/calls', { client_id: client.id, deal_id: deal ? deal.id : null, phone });
    toast('Соединяем…', r.message, { type: 'success', timeout: 10000 });
  });
}

// Выбор номера, если их несколько
function phoneMenu(client, deal, anchor) {
  const m = modal({
    title: 'Какой номер набрать?',
    body: client.phones.map((p) => h('button', { class: 'btn', style: { justifyContent: 'flex-start' }, onclick: (e) => { m.close(); call(client, deal, p, anchor); } }, [icon('phone'), fmtPhone(p)]))
  });
}

addCardActions(({ client, deal }) => {
  if (!client.phones.length) return null;
  const callBtn = h('button', { class: 'btn primary', onclick: () => (client.phones.length > 1 ? phoneMenu(client, deal, callBtn) : call(client, deal, client.phones[0], callBtn)) }, [icon('phone'), 'Позвонить']);
  // Чат WhatsApp открывается сразу (ссылка), событие записывается в ленту
  const wa = h('a', {
    class: 'btn wa', href: 'https://wa.me/' + client.phones[0].replace(/\D/g, ''), target: '_blank', rel: 'noopener',
    onclick: () => { post('/api/calls/whatsapp', { client_id: client.id, deal_id: deal ? deal.id : null, phone: client.phones[0] }).catch(() => {}); }
  }, [icon('whatsapp'), 'WhatsApp']);
  return [callBtn, wa];
});

// После звонка — короткая форма: результат, комментарий, следующий шаг, напоминание
on('rt:after_call', (d) => {
  const result = h('select', { class: 'select' }, [h('option', { value: '', text: 'Выберите…' }), ...CALL_RESULTS.map((r) => h('option', { value: r, text: r }))]);
  if (d.status !== 'answered') result.value = 'Не дозвонился';
  const comment = h('textarea', { class: 'textarea', rows: 2, placeholder: 'О чём договорились' });
  const stage = h('select', { class: 'select' }, [h('option', { value: '', text: 'Оставить как есть' }), ...activeStages().map((s) => h('option', { value: s.id, text: s.name }))]);
  const taskTitle = h('input', { class: 'input', placeholder: 'Например: перезвонить, отправить варианты' });
  const due = h('input', { class: 'input', type: 'datetime-local' });
  const save = h('button', { class: 'btn primary', text: 'Сохранить' });
  const m = modal({
    title: 'Итог звонка: ' + (d.client_name || ''),
    body: [
      h('div', { class: 'muted sm', text: d.status === 'answered' ? `Разговор ${fmtDuration(d.duration)}` : 'Клиент не ответил' }),
      h('div', { class: 'field' }, [h('label', { text: 'Результат' }), result]),
      h('div', { class: 'field' }, [h('label', { text: 'Комментарий' }), comment]),
      d.deal_id ? h('div', { class: 'field' }, [h('label', { text: 'Следующий этап' }), stage]) : null,
      h('div', { class: 'field' }, [h('label', { text: 'Напоминание (необязательно)' }), taskTitle, due, quickDates((dt) => { due.value = toLocalInput(dt); if (!taskTitle.value) taskTitle.value = 'Перезвонить'; })])
    ],
    actions: [h('button', { class: 'btn', text: 'Пропустить', onclick: () => m.close() }), save]
  });
  save.addEventListener('click', () => busy(save, async () => {
    const body = { result: result.value, comment: comment.value.trim() };
    if (stage.value) body.stage_id = Number(stage.value);
    if (taskTitle.value.trim() && due.value) body.task = { title: taskTitle.value.trim(), due_at: new Date(due.value).toISOString() };
    await post(`/api/calls/${d.call_id}/result`, body);
    m.close();
    emit('deals-changed');
    refreshCard();
  }));
});
