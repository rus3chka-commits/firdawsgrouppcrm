// Настройки → Чат-бот. Сам бот пока не подключён: переключатель выключен, поля для будущего подключения.
import { h, clear, busy, toast, modal, errorToast, confirmDialog } from '../dom.js';
import { get, put, post, del } from '../api.js';
import { icon } from '../icons.js';
import { addSettingsTab } from './settings.js';

addSettingsTab({ key: 'bot', title: 'Чат-бот', render: botTab });

async function botTab(root) {
  const d = await get('/api/settings/bot');
  const serviceUrl = h('input', { class: 'input', value: d.bot.service_url || '', placeholder: 'https://… — адрес будущего сервиса бота' });
  const notes = h('textarea', { class: 'textarea', rows: 3, placeholder: 'Заметки: сценарии, кому передавать диалог, часы работы', text: d.bot.notes || '' });
  const save = h('button', { class: 'btn primary', text: 'Сохранить' });
  save.addEventListener('click', () => busy(save, async () => {
    await put('/api/settings/bot', { service_url: serviceUrl.value.trim(), notes: notes.value });
    toast('Сохранено', '', { type: 'success' });
  }));

  const subsBox = h('div', { class: 'stack', style: { gap: '8px' } });
  const paintSubs = (subs) => {
    clear(subsBox);
    if (!subs.length) subsBox.appendChild(h('div', { class: 'muted sm', text: 'Подписок нет.' }));
    for (const s of subs) {
      subsBox.appendChild(h('div', { class: 'row wrap', style: { padding: '8px 10px', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)' } }, [
        h('div', { class: 'grow' }, [h('div', { text: s.url, style: { fontWeight: 500, wordBreak: 'break-all' } }), h('div', { class: 'sm muted', text: s.events.join(', ') + (s.last_status ? ' · ' + s.last_status : '') })]),
        h('button', { class: 'btn ghost sm icon', title: 'Удалить подписку', onclick: async () => {
          if (!(await confirmDialog('Удалить подписку? Сервис перестанет получать события.', { ok: 'Удалить', danger: true }))) return;
          try { await del(`/api/settings/webhooks/${s.id}`); paintSubs((await get('/api/settings/bot')).subscriptions); } catch (e) { errorToast(e); }
        } }, [icon('close')])
      ]));
    }
  };
  paintSubs(d.subscriptions);

  const addSub = () => {
    const url = h('input', { class: 'input', placeholder: 'https://…' });
    const checks = d.events.map((e) => h('label', { class: 'row sm' }, [h('input', { type: 'checkbox', value: e, checked: true }), e]));
    const ok = h('button', { class: 'btn primary', text: 'Добавить' });
    const m = modal({ title: 'Подписка на события', body: [h('div', { class: 'field' }, [h('label', { text: 'Адрес (webhook)' }), url]), h('div', { class: 'field' }, [h('span', { class: 'label', text: 'События' }), ...checks])], actions: [ok] });
    ok.addEventListener('click', () => busy(ok, async () => {
      const events = checks.map((c) => c.querySelector('input')).filter((i) => i.checked).map((i) => i.value);
      const r = await post('/api/settings/webhooks', { url: url.value.trim(), events });
      m.close();
      paintSubs((await get('/api/settings/bot')).subscriptions);
      modal({ title: 'Секрет подписки', body: [
        h('p', { text: 'Сохраните секрет — он показывается один раз. Им проверяется заголовок X-CRM-Signature (sha256=HMAC тела запроса).' }),
        h('input', { class: 'input', value: r.secret, readonly: true, onclick: (e) => e.target.select() })
      ] });
    }));
  };

  const code = (t) => h('code', { text: t, style: { background: 'var(--surface-3)', padding: '1px 6px', borderRadius: '4px', fontSize: '12.5px' } });
  root.append(h('div', { class: 'stack' }, [
    h('div', { class: 'card card-pad' }, [
      h('div', { class: 'row' }, [icon('bot'), h('h3', { text: 'Чат-бот', style: { margin: 0 } }), h('span', { class: 'grow' }),
        h('label', { class: 'switch', title: 'Включится, когда бот будет подключён' }, [h('input', { type: 'checkbox', disabled: true }), h('span', { class: 'muted', text: 'Выключен' })])]),
      h('p', { class: 'muted sm', style: { margin: '8px 0 14px' }, text: 'Бот пока не подключён. Когда он появится, он будет отвечать клиентам в диалогах с режимом «бот» и передавать диалог менеджеру с причиной. Сейчас все диалоги ведут менеджеры.' }),
      h('div', { class: 'field' }, [h('label', { text: 'Адрес сервиса бота' }), serviceUrl]),
      h('div', { class: 'field', style: { marginTop: '10px' } }, [h('label', { text: 'Заметки' }), notes]),
      h('div', { class: 'field', style: { marginTop: '10px' } }, [h('label', { text: 'Ключ API бота' }),
        h('div', { class: 'row' }, [h('span', { class: 'badge ' + (d.api_key_configured ? 'success' : 'warning'), text: d.api_key_configured ? 'Задан в .env' : 'Не задан' }), h('span', { class: 'sm muted', text: 'Хранится только в .env (BOT_API_KEY), здесь не показывается.' })])]),
      h('div', { class: 'row', style: { marginTop: '14px' } }, [save])
    ]),
    h('div', { class: 'card card-pad' }, [
      h('h3', { text: 'API для бота' }),
      h('div', { class: 'sm stack', style: { gap: '6px' } }, [
        h('div', null, ['Авторизация: ', code('Authorization: Bearer <BOT_API_KEY>')]),
        h('div', null, [code('POST ' + d.api_base + '/messages'), ' — сообщение клиенту от имени бота { conversation_id, text }']),
        h('div', null, [code('POST ' + d.api_base + '/handoff'), ' — передать диалог менеджеру { conversation_id, reason }']),
        h('div', null, [code('GET ' + d.api_base + '/conversations/:id/messages'), ' — история диалога'])
      ])
    ]),
    h('div', { class: 'card card-pad' }, [
      h('div', { class: 'row', style: { marginBottom: '10px' } }, [h('h3', { text: 'Подписки на события', style: { margin: 0 } }), h('span', { class: 'grow' }), h('button', { class: 'btn sm', onclick: addSub }, [icon('plus'), 'Подписка'])]),
      h('p', { class: 'sm muted', style: { marginBottom: '10px' }, text: 'События: ' + d.events.join(', ') + '. CRM отправляет POST с JSON { event, data, sent_at }.' }),
      subsBox
    ])
  ]));
}
