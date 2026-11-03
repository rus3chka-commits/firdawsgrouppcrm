// Канбан воронки — главный экран менеджера. Карточки перетаскиваются мышью,
// на телефоне — после долгого нажатия (чтобы обычный свайп прокручивал доску).
import { h, clear, fmtMoney, fmtAgo, fmtWhen, initials, errorToast, toast } from '../dom.js';
import { get, patch, post, qs } from '../api.js';
import { store, on, seesAll, isManager, activeStages, userName, carTitle, sourceName } from '../store.js';
import { icon } from '../icons.js';
import { openCard } from './card.js';
import { filterBar, filterParams } from './filters.js';

const state = { owner: '', source: '', brand: '', budget_min: '', budget_max: '', tag: '', from: '', to: '' };
const PER_COLUMN = 60;

export async function render(root) {
  const board = h('div', { class: 'kanban' });
  const head = h('div', { class: 'page-head' }, [h('h1', { text: 'Воронка продаж' })]);
  root.append(head, filterBar(state, () => load()), board);

  let deals = [];
  let alive = true;

  async function load() {
    try {
      deals = (await get('/api/deals' + qs(filterParams(state)))).deals;
      if (alive) draw();
    } catch (e) { errorToast(e); }
  }

  function draw() {
    const scroll = board.scrollLeft;
    clear(board);
    for (const stage of activeStages()) {
      const list = deals.filter((d) => d.stage_id === stage.id);
      const sum = list.reduce((s, d) => s + (Number(d.fields.budget_usd) || 0), 0);
      const body = h('div', { class: 'kcol-body' }, list.slice(0, PER_COLUMN).map(card));
      if (list.length > PER_COLUMN) body.appendChild(h('a', { class: 'sm', href: '#/deals?stage=' + stage.id, text: `Ещё ${list.length - PER_COLUMN} — открыть списком` }));
      board.appendChild(h('section', { class: 'kcol', 'data-stage': stage.id, style: { '--stage-color': stage.color } }, [
        h('div', { class: 'kcol-head' }, [
          h('div', { class: 'name', text: stage.name }),
          h('div', { class: 'meta', text: `${list.length} · ${fmtMoney(sum) || '$0'}` })
        ]),
        body
      ]));
    }
    board.scrollLeft = scroll;
    tickTimers();
  }

  function card(d) {
    const pool = d.owner_id == null;
    const mineToAccept = d.owner_id === store.me.id && !d.accepted_at;
    const overdueTask = d.next_task && d.next_task.due_at <= new Date().toISOString();
    const car = carTitle(d.fields);
    const el = h('article', { class: 'kcard' + (pool ? ' pool' : ''), 'data-id': d.id, tabindex: 0 }, [
      h('div', { class: 'title' }, [
        h('span', { class: 'grow', text: d.client.name }),
        d.client.unread ? h('span', { class: 'count', title: 'Непрочитанные сообщения', text: d.client.unread }) : null
      ]),
      car ? h('div', { class: 'car', text: car }) : null,
      h('div', { class: 'meta' }, [
        d.fields.budget_usd ? h('span', { text: fmtMoney(d.fields.budget_usd) }) : null,
        d.source ? h('span', { class: 'badge ' + (d.source === 'whatsapp' ? 'wa' : d.source === 'instagram' ? 'ig' : ''), text: sourceName(d.source) }) : null,
        ...d.client.tags.slice(0, 2).map((t) => h('span', { class: 'badge primary', text: t }))
      ]),
      h('div', { class: 'foot' }, [
        // Таймер «время до первого ответа» — пока менеджер не ответил клиенту
        !d.first_response_at && !d.closed_at ? h('span', { class: 'timer', 'data-created': d.created_at, title: 'Время без ответа клиенту' }) : null,
        d.next_task ? h('span', { class: 'sm ' + (overdueTask ? 'danger-text' : 'muted'), title: d.next_task.title }, [fmtWhen(d.next_task.due_at)]) : null,
        h('span', { class: 'grow' }),
        pool || mineToAccept
          ? (isManager() ? h('button', { class: 'btn soft sm', text: pool ? 'Взять' : 'Принять', onclick: (e) => { e.stopPropagation(); take(d); } }) : h('span', { class: 'badge warning', text: pool ? 'Пул' : 'Ждёт' }))
          : (seesAll() ? h('span', { class: 'avatar', title: userName(d.owner_id), text: initials(userName(d.owner_id)) }) : null)
      ])
    ]);
    el.addEventListener('click', () => { if (!dragMoved) openCard(d.client_id, d.id); });
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') openCard(d.client_id, d.id); });
    const canDrag = seesAll() || d.owner_id === store.me.id;
    if (canDrag) enableDrag(el, d);
    return el;
  }

  async function take(d) {
    try {
      await post(`/api/deals/${d.id}/take`);
      toast('Заявка ваша', d.client.name, { type: 'success' });
      load();
    } catch (e) { errorToast(e); load(); }
  }

  // ---------- перетаскивание ----------
  let dragMoved = false;
  function enableDrag(el, d) {
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button')) return;
      const touch = e.pointerType !== 'mouse';
      const sx = e.clientX, sy = e.clientY;
      let ghost = null, target = null, longPress = null, started = false;
      dragMoved = false;

      const start = () => {
        started = true;
        dragMoved = true;
        const r = el.getBoundingClientRect();
        ghost = el.cloneNode(true);
        ghost.classList.add('kcard-ghost');
        ghost.style.width = r.width + 'px';
        document.body.appendChild(ghost);
        el.classList.add('dragging');
        if (navigator.vibrate && touch) navigator.vibrate(15);
      };
      const move = (ev) => {
        if (!started) {
          if (touch) { if (Math.hypot(ev.clientX - sx, ev.clientY - sy) > 10) cancel(); return; }
          if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
          start();
        }
        ev.preventDefault();
        ghost.style.left = ev.clientX - 40 + 'px';
        ghost.style.top = ev.clientY - 20 + 'px';
        const col = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.kcol');
        if (col !== target) {
          target && target.classList.remove('drop-target');
          target = col;
          target && target.classList.add('drop-target');
        }
        // Автопрокрутка доски у краёв
        const br = board.getBoundingClientRect();
        if (ev.clientX > br.right - 40) board.scrollLeft += 12;
        else if (ev.clientX < br.left + 40) board.scrollLeft -= 12;
      };
      const finish = async () => {
        cleanup();
        if (!started) return;
        setTimeout(() => { dragMoved = false; }, 50);
        const stageId = target && Number(target.dataset.stage);
        target && target.classList.remove('drop-target');
        if (!stageId || stageId === d.stage_id) return;
        const prev = d.stage_id;
        d.stage_id = stageId;
        draw();
        try { await patch(`/api/deals/${d.id}`, { stage_id: stageId }); }
        catch (err) { d.stage_id = prev; draw(); errorToast(err); }
      };
      const cancel = () => { clearTimeout(longPress); cleanup(); };
      const cleanup = () => {
        clearTimeout(longPress);
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', finish);
        document.removeEventListener('pointercancel', cancel);
        el.removeEventListener('touchmove', blockScroll);
        ghost && ghost.remove();
        el.classList.remove('dragging');
      };
      // Пока карточку тащат пальцем, страница не должна прокручиваться
      const blockScroll = (ev) => { if (started) ev.preventDefault(); };
      if (touch) {
        longPress = setTimeout(start, 350);
        el.addEventListener('touchmove', blockScroll, { passive: false });
      }
      document.addEventListener('pointermove', move, { passive: false });
      document.addEventListener('pointerup', finish);
      document.addEventListener('pointercancel', cancel);
    });
    el.addEventListener('contextmenu', (e) => { if (dragMoved) e.preventDefault(); });
  }

  // ---------- таймеры ----------
  function tickTimers() {
    const slaMs = store.sla_minutes * 60000;
    for (const t of board.querySelectorAll('.timer[data-created]')) {
      const ms = Date.now() - new Date(t.dataset.created).getTime();
      t.textContent = '⏱ ' + fmtAgo(ms);
      t.classList.toggle('late', ms > slaMs);
    }
  }
  const timer = setInterval(tickTimers, 20000);

  // Обновления от сервера: перечитываем доску (не чаще раза в 0,7 с)
  let reloadT = null;
  const reload = () => { clearTimeout(reloadT); reloadT = setTimeout(load, 700); };
  const unsubs = [on('rt:deal', reload), on('rt:client', reload), on('rt:task', reload), on('pipeline-changed', draw), on('deals-changed', load)];

  await load();
  return () => { alive = false; clearInterval(timer); unsubs.forEach((u) => u()); };
}
