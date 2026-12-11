// Звонки в интерфейсе: кнопки в карточке клиента и форма «итог звонка»
import { h, modal, busy, toast, errorToast, fmtPhone, fmtDuration, toLocalInput } from './dom.js';
import { post } from './api.js';
import { store, on, emit, activeStages, lineName } from './store.js';
import { icon } from './icons.js';
import { addCardActions, refresh as refreshCard, openCard } from './views/card.js';
import { quickDates } from './views/tasks.js';

export const CALL_RESULTS = ['Дозвонился, договорились', 'Дозвонился, думает', 'Перезвонить позже', 'Не дозвонился', 'Не интересно', 'Другое'];

async function call(client, deal, phone, btn) {
  await busy(btn, async () => {
    const r = await post('/api/calls', { client_id: client.id, deal_id: deal ? deal.id : null, phone });
    if (r.mode === 'manual') return manualCall(client, r);
    if (r.mode === 'dial') return pbxDial(client, r);
    toast('Соединяем…', r.message, { type: 'success', timeout: 10000 });
  });
}

// ---------- АТС: менеджер набирает номер с рабочего SIP-телефона ----------
// Ссылка tel: открывает софтфон (MicroSIP, Zoiper и т. п.) или набор на телефоне. Итог, длительность
// и запись разговора CRM получит от АТС сама — после звонка появится форма итога.
function pbxDial(client, r) {
  modal({
    title: 'Звонок: ' + client.name,
    body: [
      h('a', { href: r.dial, class: 'call-number', text: fmtPhone(r.call.client_phone) }),
      h('div', { class: 'muted sm', text: 'Наберите номер с рабочего телефона АТС (нажмите на номер — откроется софтфон). Разговор запишется, итог и запись появятся в карточке автоматически.' })
    ]
  });
  if (isPhoneDevice()) location.href = r.dial;
}

// ---------- ручной режим: звонки с SIM-карт компании ----------
const LINE_KEY = 'crm_line';
const isPhoneDevice = () => matchMedia('(pointer: coarse)').matches;

// Выбор номера компании; последний выбранный запоминается на этом устройстве
function lineSelect() {
  if (!store.phone_lines.length) return null;
  const s = h('select', { class: 'select' }, store.phone_lines.map((l) => h('option', { value: l.phone, text: (l.label ? l.label + ' · ' : '') + fmtPhone(l.phone) })));
  try { const saved = localStorage.getItem(LINE_KEY); if (saved && store.phone_lines.some((l) => l.phone === saved)) s.value = saved; } catch (e) { /* приватный режим */ }
  s.addEventListener('change', () => { try { localStorage.setItem(LINE_KEY, s.value); } catch (e) { /* приватный режим */ } });
  return s;
}

const minutesInput = () => h('input', { class: 'input', type: 'number', min: 0, step: 1, inputmode: 'numeric', placeholder: 'Сколько минут (необязательно)' });

function manualCall(client, r) {
  const line = lineSelect();
  const minutes = minutesInput();
  const finish = (status, btn) => busy(btn, async () => {
    await post(`/api/calls/${r.call.id}/finish`, { status, duration: minutes.value, line: line ? line.value : null });
    m.close();
  });
  const talked = h('button', { class: 'btn primary', text: 'Поговорили' });
  const noAnswer = h('button', { class: 'btn', text: 'Не дозвонился' });
  talked.addEventListener('click', () => finish('answered', talked));
  noAnswer.addEventListener('click', () => finish('missed', noAnswer));
  const m = modal({
    title: 'Звонок: ' + client.name,
    body: [
      h('a', { href: r.dial, class: 'call-number', text: fmtPhone(r.call.client_phone) }),
      h('div', { class: 'muted sm', text: isPhoneDevice() ? 'Набор номера открылся на телефоне. После разговора вернитесь сюда и отметьте итог.' : 'Наберите этот номер с телефона компании, а после разговора отметьте итог.' }),
      line ? h('div', { class: 'field' }, [h('label', { text: 'С какого номера звоните' }), line]) : null,
      h('div', { class: 'field' }, [h('label', { text: 'Длительность разговора' }), minutes])
    ],
    actions: [noAnswer, talked]
  });
  if (isPhoneDevice()) location.href = r.dial;
}

// Входящий на SIM-карту компании: новый номер станет заявкой, известный откроет карточку клиента
export function openIncomingCall() {
  const phone = h('input', { class: 'input', type: 'tel', inputmode: 'tel', placeholder: '+996 … или 0…' });
  const line = lineSelect();
  const minutes = minutesInput();
  const save = (status, btn) => busy(btn, async () => {
    if (!phone.value.trim()) { phone.focus(); throw new Error('Введите номер клиента'); }
    const { call: c } = await post('/api/calls/incoming', { phone: phone.value, status, duration: minutes.value, line: line ? line.value : null });
    m.close();
    toast(status === 'answered' ? 'Звонок записан' : 'Пропущенный записан', status === 'answered' ? 'Заполните итог разговора.' : 'Задача «перезвонить» поставлена ответственному.', { type: 'success' });
    emit('deals-changed');
    if (c && c.client_id) openCard(c.client_id, c.deal_id);
  });
  const answered = h('button', { class: 'btn primary', text: 'Поговорили' });
  const missed = h('button', { class: 'btn', text: 'Пропущенный' });
  answered.addEventListener('click', () => save('answered', answered));
  missed.addEventListener('click', () => save('missed', missed));
  const m = modal({
    title: 'Входящий звонок',
    body: [
      h('div', { class: 'field' }, [h('label', { text: 'Номер клиента' }), phone]),
      line ? h('div', { class: 'field' }, [h('label', { text: 'На какой номер компании звонили' }), line]) : null,
      h('div', { class: 'field' }, [h('label', { text: 'Длительность разговора' }), minutes])
    ],
    actions: [missed, answered]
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
  // WhatsApp подключён и клиент уже писал — переписка прямо в CRM, без перехода в WhatsApp
  if (store.features.whatsapp && client.conversations.some((c) => c.channel === 'whatsapp')) {
    const open = h('button', { class: 'btn wa', onclick: () => {
      const tab = [...document.querySelectorAll('.tabs .tab')].find((t) => t.textContent.startsWith('WhatsApp'));
      if (tab) tab.click();
      const ta = document.querySelector('textarea[data-draft^="conv-"]');
      if (ta) { ta.scrollIntoView({ behavior: 'smooth', block: 'center' }); ta.focus(); }
    } }, [icon('whatsapp'), 'WhatsApp']);
    return [callBtn, open];
  }
  // Иначе — чат WhatsApp на телефоне (ссылка wa.me), событие записывается в ленту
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
  // Не дозвонились — сразу предлагаем этап «Недозвон», если он есть в воронке
  const noAnswerStage = activeStages().find((s) => s.name.trim().toLowerCase() === 'недозвон');
  if (d.status !== 'answered' && noAnswerStage) stage.value = String(noAnswerStage.id);
  result.addEventListener('change', () => { if (noAnswerStage && result.value === 'Не дозвонился' && !stage.value) stage.value = String(noAnswerStage.id); });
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
