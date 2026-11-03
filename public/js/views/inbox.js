// Входящие: единый поток сообщений из WhatsApp, Instagram и с сайта
import { h, clear, fmtWhen, fmtAgo, errorToast } from '../dom.js';
import { get, qs } from '../api.js';
import { store, on, seesAll, userName } from '../store.js';
import { icon } from '../icons.js';
import { openCard } from './card.js';

const CH = { whatsapp: ['whatsapp', 'wa', 'WhatsApp'], instagram: ['instagram', 'ig', 'Instagram'], site: ['globe', '', 'Сайт'] };
const state = { channel: '', unread: '' };

export async function render(root) {
  const list = h('div', { class: 'stack', style: { gap: '8px' } });
  const sel = (key, options) => {
    const s = h('select', { class: 'select' }, options.map(([v, t]) => h('option', { value: v, text: t })));
    s.value = state[key];
    s.addEventListener('change', () => { state[key] = s.value; load(); });
    return s;
  };
  root.append(
    h('div', { class: 'page-head' }, [h('h1', { text: 'Входящие' })]),
    h('div', { class: 'filters' }, [
      sel('channel', [['', 'Все каналы'], ['whatsapp', 'WhatsApp'], ['instagram', 'Instagram'], ['site', 'Сайт']]),
      sel('unread', [['', 'Все диалоги'], ['1', 'Только непрочитанные']])
    ]),
    !store.features.whatsapp || !store.features.instagram
      ? h('div', { class: 'alert info', style: { marginBottom: '12px' }, text: `Не подключено: ${[!store.features.whatsapp && 'WhatsApp', !store.features.instagram && 'Instagram'].filter(Boolean).join(', ')}. Сообщения из этих каналов появятся после настройки (см. README).` })
      : null,
    list
  );

  async function load() {
    let data;
    try { data = await get('/api/conversations' + qs(state)); } catch (e) { return errorToast(e); }
    clear(list);
    if (!data.conversations.length) {
      list.appendChild(h('div', { class: 'empty', text: 'Сообщений пока нет. Здесь появятся обращения из WhatsApp, Instagram и с сайта.' }));
      return;
    }
    for (const c of data.conversations) {
      const [ic, cls, name] = CH[c.channel] || ['chat', '', c.channel];
      const waiting = c.deal && !c.deal.first_response_at;
      const snippet = c.last ? (c.last.direction === 'out' ? (c.last.author_type === 'bot' ? 'Бот: ' : 'Вы: ') : '') + (c.last.text || (c.last.has_attachments ? '📎 вложение' : '')) : '';
      list.appendChild(h('div', { class: 'task', style: { cursor: 'pointer', alignItems: 'center', background: c.unread ? 'var(--primary-softer)' : '' }, onclick: () => openCard(c.client_id, c.deal && c.deal.id) }, [
        h('span', { class: 'tl-icon ' + cls, title: name }, [icon(ic)]),
        h('div', { class: 'grow' }, [
          h('div', { class: 'row' }, [
            h('span', { text: c.client_name, style: { fontWeight: c.unread ? 700 : 600 } }),
            c.mode === 'bot' ? h('span', { class: 'badge warning' }, [icon('bot'), 'бот']) : null,
            seesAll() && c.deal ? h('span', { class: 'sm muted', text: '· ' + userName(c.deal.owner_id) }) : null
          ]),
          h('div', { class: 'sm muted', style: { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }, text: snippet })
        ]),
        h('div', { style: { textAlign: 'right' } }, [
          h('div', { class: 'sm faint nowrap', text: fmtWhen(c.last_message_at) }),
          waiting ? h('div', { class: 'timer' + (Date.now() - new Date(c.deal.created_at) > store.sla_minutes * 60000 ? ' late' : ''), text: '⏱ ' + fmtAgo(Date.now() - new Date(c.deal.created_at)) }) : null,
          c.unread ? h('span', { class: 'count', text: c.unread }) : null
        ])
      ]));
    }
  }

  let t;
  const unsubs = [on('rt:client', () => { clearTimeout(t); t = setTimeout(load, 600); })];
  await load();
  return () => unsubs.forEach((u) => u());
}
