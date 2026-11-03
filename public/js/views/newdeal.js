// Новая заявка вручную (клиент позвонил на личный номер, пришёл в офис и т. п.)
import { h, modal, busy, toast } from '../dom.js';
import { post } from '../api.js';
import { store, emit, seesAll, managers, activeFields, SOURCE_NAMES } from '../store.js';
import { openCard } from './card.js';

export function openNewDeal() {
  const name = h('input', { class: 'input', placeholder: 'Имя клиента' });
  const phone = h('input', { class: 'input', type: 'tel', placeholder: '+996 555 123 456' });
  const city = h('input', { class: 'input', placeholder: 'Бишкек' });
  const source = h('select', { class: 'select' }, Object.entries(SOURCE_NAMES).map(([v, t]) => h('option', { value: v, text: t })));
  source.value = 'manual';
  const owner = seesAll() ? h('select', { class: 'select' }, [
    h('option', { value: 'auto', text: 'По правилам распределения' }),
    h('option', { value: 'pool', text: 'Общий пул' }), h('option', { value: store.me.id, text: 'Себе' }),
    ...managers().map((u) => h('option', { value: u.id, text: u.name + (u.online ? ' · на линии' : '') }))
  ]) : null;
  const quick = ['brand', 'model', 'budget_usd'].map((k) => activeFields().find((f) => f.key === k)).filter(Boolean);
  const inputs = Object.fromEntries(quick.map((f) => [f.key, h('input', { class: 'input', type: f.type === 'number' ? 'number' : 'text', min: 0 })]));
  const comment = h('textarea', { class: 'textarea', rows: 2, placeholder: 'Что хочет клиент' });
  const save = h('button', { class: 'btn primary', text: 'Создать заявку' });
  const m = modal({
    title: 'Новая заявка',
    body: [
      h('div', { class: 'grid2' }, [
        h('div', { class: 'field' }, [h('label', { text: 'Имя' }), name]),
        h('div', { class: 'field' }, [h('label', { text: 'Телефон' }), phone])
      ]),
      h('div', { class: 'grid2' }, [
        h('div', { class: 'field' }, [h('label', { text: 'Город' }), city]),
        h('div', { class: 'field' }, [h('label', { text: 'Источник' }), source])
      ]),
      h('div', { class: 'grid3' }, quick.map((f) => h('div', { class: 'field' }, [h('label', { text: f.label }), inputs[f.key]]))),
      h('div', { class: 'field' }, [h('label', { text: 'Комментарий' }), comment]),
      owner ? h('div', { class: 'field' }, [h('label', { text: 'Ответственный' }), owner]) : null
    ],
    actions: [save]
  });
  save.addEventListener('click', () => busy(save, async () => {
    if (!name.value.trim() && !phone.value.trim()) throw new Error('Укажите имя или телефон');
    const fields = {};
    for (const [k, i] of Object.entries(inputs)) if (i.value.trim()) fields[k] = i.value.trim();
    const body = {
      name: name.value.trim() || 'Без имени', phones: phone.value.trim() ? [phone.value.trim()] : [], city: city.value.trim(),
      source: source.value, comment: comment.value.trim(), fields
    };
    if (owner) body.owner_id = owner.value === 'pool' ? null : owner.value === 'auto' ? 'auto' : Number(owner.value);
    try {
      const r = await post('/api/deals', body);
      m.close();
      emit('deals-changed');
      openCard(r.client_id, r.deal.id);
    } catch (e) {
      if (e.existingClient) {
        m.close();
        toast('Такой клиент уже есть', 'Открываю его карточку — добавьте заявку там.');
        openCard(Number(e.existingClient));
        return;
      }
      throw e;
    }
  }));
}
