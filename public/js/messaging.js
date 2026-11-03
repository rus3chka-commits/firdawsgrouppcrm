// Переписка в карточке клиента: вкладки WhatsApp / Instagram в ленте, отметка о прочтении, счётчик в меню
import { h, busy } from './dom.js';
import { get, post } from './api.js';
import { store, on, emit, seesAll } from './store.js';
import { icon } from './icons.js';
import { addComposerTabs, addCardActions } from './views/card.js';

const TITLES = { whatsapp: 'WhatsApp', instagram: 'Instagram' };
const WA_WINDOW = 24 * 3600 * 1000;

addComposerTabs(({ client, deal }) => client.conversations
  .filter((c) => TITLES[c.channel])
  .map((conv) => ({
    key: 'conv-' + conv.id,
    title: TITLES[conv.channel] + (conv.unread ? ` (${conv.unread})` : ''),
    render: ({ refresh }) => composer(conv, client, deal, refresh)
  })));

function composer(conv, client, deal, refresh) {
  const configured = conv.channel === 'whatsapp' ? store.features.whatsapp : store.features.instagram;
  const canWrite = seesAll() || (deal && deal.owner_id === store.me.id);
  const expired = conv.channel === 'whatsapp' && (!conv.last_inbound_at || Date.now() - new Date(conv.last_inbound_at) > WA_WINDOW);
  const ta = h('textarea', { class: 'textarea', rows: 3, placeholder: `Сообщение в ${TITLES[conv.channel]}`, 'data-draft': 'conv-' + conv.id, disabled: !canWrite || !configured });
  const btn = h('button', { class: 'btn primary sm', disabled: !canWrite || !configured }, [icon(conv.channel === 'whatsapp' ? 'whatsapp' : 'instagram'), 'Отправить']);
  const send = () => busy(btn, async () => {
    if (!ta.value.trim()) return;
    await post(`/api/conversations/${conv.id}/messages`, { text: ta.value.trim() });
    ta.value = '';
    refresh();
  });
  btn.addEventListener('click', send);
  // Ctrl/Cmd+Enter — отправить
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(); });
  const notes = [];
  if (!configured) notes.push(h('div', { class: 'alert warn', text: `${TITLES[conv.channel]} не подключён — отправка недоступна. Админ подключает каналы в .env.` }));
  else if (!canWrite) notes.push(h('div', { class: 'alert info', text: 'Отвечать может менеджер, который ведёт заявку. Возьмите её в работу.' }));
  else if (expired) notes.push(h('div', { class: 'alert warn', text: 'Клиент писал больше 24 часов назад. WhatsApp не даст отправить обычное сообщение — позвоните или дождитесь, пока клиент напишет.' }));
  if (conv.mode === 'bot') {
    notes.push(h('div', { class: 'alert info row' }, [
      icon('bot'), h('span', { class: 'grow', text: 'Диалог ведёт бот.' }),
      h('button', { class: 'btn sm', text: 'Забрать у бота', onclick: (e) => busy(e.target, async () => { await post(`/api/conversations/${conv.id}/handoff`, { reason: 'Менеджер забрал диалог' }); refresh(); }) })
    ]));
  }
  return h('div', { class: 'stack', style: { gap: '8px' } }, [...notes, ta, h('div', { class: 'row' }, [h('span', { class: 'sm faint grow', text: 'Ctrl+Enter — отправить' }), btn])]);
}

// Ответственный открыл карточку — сообщения клиента прочитаны.
// Если карточку смотрит РОП, счётчик у менеджера не сбрасываем.
addCardActions(({ client, deal }) => {
  if (deal && deal.owner_id === store.me.id && client.conversations.some((c) => c.unread)) {
    post('/api/conversations/read', { client_id: client.id }).then(updateUnread).catch(() => {});
  }
  return null;
});

// Счётчик непрочитанных в пункте «Входящие»
let t = null;
async function updateUnread() {
  try {
    const { conversations } = await get('/api/conversations?unread=1');
    emit('badge', { name: 'inbox', n: conversations.reduce((s, c) => s + c.unread, 0) });
  } catch (e) { /* не критично */ }
}
on('rt:client', () => { clearTimeout(t); t = setTimeout(updateUnread, 800); });
on('rt:open', updateUnread);
