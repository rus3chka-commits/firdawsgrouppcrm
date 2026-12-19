// СОБРАНО АВТОМАТИЧЕСКИ (npm run build:google). Правьте docs/js/core.js и google/adapter.js.

// Логика CRM: права, заявки, распределение, переписка, отчёты.
// Этот файл работает в двух местах: в Google Apps Script (там он главный, меняет таблицу)
// и в браузере (считает списки и отчёты по уже загруженным данным, поэтому экраны открываются сразу).
// После правок соберите google/Code.gs: npm run build:google
var CRM = (function () {
  'use strict';

  // ---------- таблицы ----------
  // Тип колонки: n — число, s — строка, b — да/нет, j — JSON, l — список через запятую
  const SCHEMA = {
    users: { sheet: 'Сотрудники', cols: { id: ['n', 'ID'], name: ['s', 'Имя'], login: ['s', 'Логин'], role: ['s', 'Роль'], phone: ['s', 'Телефон'], active: ['b', 'Активен'], online: ['b', 'На линии'], online_at: ['s', 'На линии с'], password_hash: ['s', 'Хэш пароля'], created_at: ['s', 'Создан'] } },
    clients: { sheet: 'Клиенты', cols: { id: ['n', 'ID'], name: ['s', 'Имя'], phones: ['l', 'Телефоны'], instagram_username: ['s', 'Instagram'], city: ['s', 'Город'], tags: ['l', 'Теги'], comment: ['s', 'Комментарий'], source: ['s', 'Источник'], owner_id: ['n', 'ID менеджера'], source_details: ['j', 'Детали источника'], instagram_id: ['s', 'Instagram ID'], created_at: ['s', 'Создан'], updated_at: ['s', 'Изменён'] } },
    deals: { sheet: 'Заявки', cols: { id: ['n', 'ID'], client_id: ['n', 'ID клиента'], stage_id: ['n', 'ID этапа'], owner_id: ['n', 'ID менеджера'], fields: ['j', 'Поля'], source: ['s', 'Источник'], source_details: ['j', 'Детали источника'], created_at: ['s', 'Создана'], updated_at: ['s', 'Изменена'], stage_changed_at: ['s', 'Смена этапа'], assigned_at: ['s', 'Назначена'], accepted_at: ['s', 'Принята'], sla_deadline: ['s', 'Принять до'], assign_tries: ['j', 'Кому предлагали'], first_response_at: ['s', 'Первый ответ'], sold_at: ['s', 'Продажа'], closed_at: ['s', 'Закрыта'] } },
    conversations: { sheet: 'Диалоги', cols: { id: ['n', 'ID'], client_id: ['n', 'ID клиента'], channel: ['s', 'Канал'], external_id: ['s', 'ID в канале'], last_inbound_at: ['s', 'Клиент писал'], last_message_at: ['s', 'Последнее сообщение'], unread: ['n', 'Непрочитано'] } },
    messages: { sheet: 'Сообщения', cols: { id: ['n', 'ID'], client_id: ['n', 'ID клиента'], conversation_id: ['n', 'ID диалога'], channel: ['s', 'Канал'], direction: ['s', 'Направление'], text: ['s', 'Текст'], author_type: ['s', 'Автор'], author_user_id: ['n', 'ID сотрудника'], attachments: ['j', 'Вложения'], external_id: ['s', 'ID в канале'], status: ['s', 'Статус'], created_at: ['s', 'Время'] } },
    tasks: { sheet: 'Задачи', cols: { id: ['n', 'ID'], title: ['s', 'Задача'], due_at: ['s', 'Срок'], done_at: ['s', 'Выполнена'], client_id: ['n', 'ID клиента'], deal_id: ['n', 'ID заявки'], user_id: ['n', 'ID исполнителя'], created_by: ['n', 'ID автора'], created_at: ['s', 'Создана'] } },
    events: { sheet: 'История', cols: { id: ['n', 'ID'], client_id: ['n', 'ID клиента'], deal_id: ['n', 'ID заявки'], type: ['s', 'Тип'], user_id: ['n', 'ID сотрудника'], payload: ['j', 'Данные'], created_at: ['s', 'Время'] } },
    notifications: { sheet: 'Уведомления', cols: { id: ['n', 'ID'], user_id: ['n', 'ID сотрудника'], type: ['s', 'Тип'], title: ['s', 'Заголовок'], body: ['s', 'Текст'], link: ['j', 'Ссылка'], sound: ['b', 'Звук'], read_at: ['s', 'Прочитано'], created_at: ['s', 'Время'] } },
    stages: { sheet: 'Этапы', cols: { id: ['n', 'ID'], name: ['s', 'Название'], position: ['n', 'Порядок'], color: ['s', 'Цвет'], kind: ['s', 'Вид'], is_sale: ['b', 'Продажа'], is_final: ['b', 'Финал'], active: ['b', 'Включён'] } },
    deal_fields: { sheet: 'Поля сделки', cols: { id: ['n', 'ID'], key: ['s', 'Ключ'], label: ['s', 'Название'], type: ['s', 'Тип'], options: ['j', 'Варианты'], position: ['n', 'Порядок'], active: ['b', 'Включено'] } },
    settings: { sheet: 'Настройки', cols: { id: ['n', 'ID'], key: ['s', 'Ключ'], value: ['j', 'Значение'] } },
    sessions: { sheet: 'Сессии', cols: { id: ['s', 'Хэш'], user_id: ['n', 'ID сотрудника'], created_at: ['s', 'Создана'], expires_at: ['s', 'Истекает'] } }
  };
  const TABLES = Object.keys(SCHEMA);
  const SYNCED = TABLES.filter((t) => t !== 'sessions');

  const STAGES = [
    { name: 'Необработанные', color: '#6aa9f0' }, { name: 'В работе', color: '#8bb8f5' }, { name: 'Недозвон', color: '#e0b25c' },
    { name: 'Показ', color: '#a3a8f0' }, { name: 'Сделка', color: '#4fb37d', is_sale: true, is_final: true }, { name: 'Долговой ящик', color: '#a8b3c2', kind: 'hold' }
  ];
  const DEAL_FIELDS = [
    { key: 'brand', label: 'Модель кресла', type: 'text' },
    { key: 'budget_usd', label: 'Бюджет, $', type: 'number' },
    { key: 'payment', label: 'Оплата', type: 'select', options: ['Наличные', 'Перевод', 'Рассрочка', 'Кредит'] },
    { key: 'show_type', label: 'Формат показа', type: 'select', options: ['В шоуруме', 'Выезд к клиенту', 'Видео онлайн'] },
    { key: 'show_at', label: 'Дата и время показа', type: 'text' },
    { key: 'address', label: 'Адрес доставки / показа', type: 'text' },
    { key: 'for_whom', label: 'Для кого кресло', type: 'text' },
    { key: 'requirements', label: 'Пожелания (спина, шея, рост и т. п.)', type: 'textarea' }
  ];
  const SOURCES = { whatsapp: 'WhatsApp', instagram: 'Instagram', call: 'Звонок', site: 'Сайт', manual: 'Вручную' };
  const ROLES = ['manager', 'rop', 'admin'];
  const MODES = ['round_robin', 'least_loaded', 'sticky'];
  const SETTINGS = { distribution: { mode: 'round_robin', sla_minutes: 5 }, distribution_state: { last_user_id: null } };
  const WINDOW_MS = 24 * 3600 * 1000; // сколько Meta разрешает отвечать после сообщения клиента
  const SESSION_DAYS = 30;
  const SNAPSHOT_LIMIT = 6000; // сколько последних сообщений и событий истории грузит браузер

  // ---------- мелочи ----------
  function HttpError(status, message, extra) {
    const e = new Error(message);
    e.status = status;
    return Object.assign(e, extra || {});
  }
  const now = () => new Date().toISOString();
  const str = (v, max) => (v == null ? '' : String(v).trim().slice(0, max || 1000));
  const intOrNull = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
  const seesAll = (u) => u.role === 'rop' || u.role === 'admin';
  const byId = (s, t, id) => s.rows(t).find((r) => r.id === id) || null;
  const need = (user, ...roles) => { if (!roles.includes(user.role)) throw HttpError(403, 'Недостаточно прав'); };
  const safeUrl = (u) => (/^https?:\/\//i.test(String(u || '')) ? String(u) : undefined);

  // Номер в международном виде. Страна по умолчанию — Кыргызстан: 0555 123 456 → +996555123456
  function normalizePhone(raw) {
    if (raw == null) return null;
    const src = String(raw).trim();
    let d = src.replace(/\D/g, '');
    if (!d) return null;
    const plus = src.startsWith('+') || d.startsWith('00');
    if (d.startsWith('00')) d = d.slice(2);
    if (!plus) {
      if (/^996\d{9}$/.test(d)) return '+' + d;
      if (/^0\d{9}$/.test(d)) return '+996' + d.slice(1);
      if (/^[1-9]\d{8}$/.test(d)) return '+996' + d;
      if (/^8\d{10}$/.test(d)) return '+7' + d.slice(1);
      if (!/^[1-9]\d{10,14}$/.test(d)) return null;
    }
    if (d.startsWith('996') && d.length !== 12) return null;
    return /^[1-9]\d{7,14}$/.test(d) ? '+' + d : null;
  }

  // ---------- хранилище: читает таблицы по мере надобности, копит изменения до конца запроса ----------
  // Если запрос закончился ошибкой, накопленное просто не записывается.
  class Store {
    constructor(load, meta) {
      this.load = load;
      this.meta = Object.assign({ rev: 0, full_rev: 0, access_rev: 0, table_rev: {}, seq: {}, next_sla: null }, meta ? JSON.parse(JSON.stringify(meta)) : {});
      this.rev = this.meta.rev + 1;
      this.data = {};
      this.inserted = {};
      this.updated = {};
      this.removed = {};
      this.newClients = {};
    }

    rows(t) {
      if (!this.data[t]) this.data[t] = this.load(t).concat(this.inserted[t] || []);
      return this.data[t];
    }

    insert(t, values) {
      const row = {};
      for (const c of Object.keys(SCHEMA[t].cols)) row[c] = values[c] === undefined ? null : values[c];
      if (t !== 'sessions') {
        let last = this.meta.seq[t] || 0;
        if (this.data[t]) for (const r of this.data[t]) if (r.id > last) last = r.id;
        row.id = last + 1;
        this.meta.seq[t] = row.id;
      }
      row._rev = this.rev;
      (this.inserted[t] = this.inserted[t] || []).push(row);
      if (this.data[t]) this.data[t].push(row);
      if (t === 'clients') this.newClients[row.id] = true;
      if (t === 'deals' && !this.newClients[row.client_id]) this.access = true;
      return row;
    }

    update(t, row, patch) {
      // Сменился ответственный или роль — менеджерам нужно перечитать, что им доступно
      if ((t === 'deals' || t === 'clients') && patch.owner_id !== undefined && patch.owner_id !== row.owner_id &&
        !this.newClients[t === 'clients' ? row.id : row.client_id]) this.access = true;
      if (t === 'users' && patch.role !== undefined && patch.role !== row.role) this.access = true;
      Object.assign(row, patch);
      row._rev = this.rev;
      if (!(this.inserted[t] || []).includes(row)) (this.updated[t] = this.updated[t] || new Set()).add(row);
      return row;
    }

    remove(t, row) {
      this.data[t] = this.rows(t).filter((r) => r !== row);
      if (this.updated[t]) this.updated[t].delete(row);
      if ((this.inserted[t] || []).includes(row)) this.inserted[t] = this.inserted[t].filter((r) => r !== row);
      else (this.removed[t] = this.removed[t] || []).push(row);
    }

    // Итог для записи. meta.rev растёт, только если изменилось то, что видят сотрудники.
    finish() {
      const touched = TABLES.filter((t) => (this.inserted[t] || []).length || (this.updated[t] && this.updated[t].size) || (this.removed[t] || []).length);
      const synced = touched.filter((t) => t !== 'sessions');
      const m = this.meta;
      if (synced.length) {
        m.rev = this.rev;
        for (const t of synced) m.table_rev[t] = this.rev;
        if (this.access) m.access_rev = this.rev;
        if (synced.some((t) => (this.removed[t] || []).length)) m.full_rev = this.rev;
      }
      if (this.data.deals) {
        m.next_sla = this.data.deals.filter((d) => d.owner_id && !d.accepted_at && d.sla_deadline && !d.closed_at)
          .map((d) => d.sla_deadline).sort()[0] || null;
      }
      return touched;
    }
  }

  function getSetting(s, key) {
    const row = s.rows('settings').find((r) => r.key === key);
    const def = SETTINGS[key] || null;
    if (!row) return def && Object.assign({}, def);
    return def ? Object.assign({}, def, row.value) : row.value;
  }
  function setSetting(s, key, value) {
    const row = s.rows('settings').find((r) => r.key === key);
    if (row) s.update('settings', row, { value }); else s.insert('settings', { key, value });
    return value;
  }

  function ensureDefaults(s) {
    if (!s.rows('stages').length) STAGES.forEach((x, i) => s.insert('stages', { name: x.name, color: x.color, position: i, kind: x.kind || 'open', is_sale: !!x.is_sale, is_final: !!x.is_final, active: true }));
    if (!s.rows('deal_fields').length) DEAL_FIELDS.forEach((x, i) => s.insert('deal_fields', { key: x.key, label: x.label, type: x.type, options: x.options || null, position: i, active: true }));
  }

  // ---------- доступ ----------
  const canSeeDeal = (u, d) => seesAll(u) || d.owner_id === u.id || d.owner_id == null;
  function canSeeClient(s, u, c) {
    return seesAll(u) || c.owner_id === u.id || s.rows('deals').some((d) => d.client_id === c.id && canSeeDeal(u, d));
  }
  function getClient(s, u, id) {
    const c = byId(s, 'clients', id);
    if (!c) throw HttpError(404, 'Клиент не найден');
    if (!canSeeClient(s, u, c)) throw HttpError(403, 'Это клиент другого менеджера');
    return c;
  }
  const worksWith = (s, u, c) => seesAll(u) || c.owner_id === u.id || s.rows('deals').some((d) => d.client_id === c.id && d.owner_id === u.id);
  function getTask(s, user, id) {
    const t = byId(s, 'tasks', id);
    if (!t) throw HttpError(404, 'Задача не найдена');
    if (!seesAll(user) && t.user_id !== user.id) throw HttpError(403, 'Это задача другого сотрудника');
    return t;
  }
  function activeUser(s, id) {
    if (id && !s.rows('users').some((u) => u.id === id && u.active)) throw HttpError(400, 'Такого сотрудника нет');
    return id;
  }

  // ---------- справочники и представления ----------
  const publicUser = (u) => ({ id: u.id, login: u.login, name: u.name, role: u.role, phone: u.phone || '', active: !!u.active, online: !!u.online, online_at: u.online_at });
  const sorted = (list, key) => list.slice().sort((a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0));
  const getStages = (s, all) => sorted(s.rows('stages'), 'position').filter((x) => all || x.active).map((x) => ({
    id: x.id, name: x.name, position: x.position, color: x.color, kind: x.kind || 'open', is_sale: !!x.is_sale, is_final: !!x.is_final, active: !!x.active
  }));
  const getFields = (s, all) => sorted(s.rows('deal_fields'), 'position').filter((x) => all || x.active).map((x) => ({
    id: x.id, key: x.key, label: x.label, type: x.type, options: x.options || [], position: x.position, active: !!x.active
  }));
  function firstStage(s) {
    const st = getStages(s).find((x) => x.kind === 'open') || getStages(s)[0];
    if (!st) throw HttpError(500, 'В воронке нет рабочих этапов');
    return st;
  }
  const dealView = (d) => ({
    id: d.id, client_id: d.client_id, stage_id: d.stage_id, owner_id: d.owner_id, fields: Object.assign({}, d.fields), source: d.source, source_details: d.source_details,
    created_at: d.created_at, updated_at: d.updated_at, stage_changed_at: d.stage_changed_at, assigned_at: d.assigned_at, accepted_at: d.accepted_at,
    sla_deadline: d.sla_deadline, first_response_at: d.first_response_at, sold_at: d.sold_at, closed_at: d.closed_at
  });

  // ---------- журнал и уведомления ----------
  const addEvent = (s, clientId, dealId, type, userId, payload) =>
    s.insert('events', { client_id: clientId, deal_id: dealId || null, type, user_id: userId || null, payload, created_at: now() });
  function notify(s, userIds, n) {
    for (const id of new Set(userIds.filter(Boolean))) {
      s.insert('notifications', { user_id: id, type: n.type, title: n.title, body: str(n.body, 500), link: n.link || null, sound: n.sound !== false, created_at: now() });
    }
  }
  const usersWithRole = (s, role) => s.rows('users').filter((u) => u.role === role && u.active).map((u) => u.id);

  // ---------- клиенты и заявки ----------
  function cleanPhones(list) {
    const out = [];
    for (const raw of [].concat(list || [])) {
      if (!raw) continue;
      const p = normalizePhone(raw);
      if (!p) throw HttpError(400, `Номер «${raw}» указан неверно`);
      if (!out.includes(p)) out.push(p);
    }
    return out;
  }
  function cleanTags(list) {
    const out = [];
    for (const t of [].concat(list || [])) {
      const v = str(str(t, 40).replace(/[,;\n]/g, ' '), 40);
      if (v && !out.some((x) => x.toLowerCase() === v.toLowerCase())) out.push(v);
    }
    return out;
  }
  const clientByPhone = (s, phone) => (phone ? s.rows('clients').find((c) => (c.phones || []).includes(phone)) || null : null);

  // Значения проверяются по настройкам полей, неизвестные ключи отбрасываются
  function cleanFields(s, input, existing) {
    const out = Object.assign({}, existing);
    for (const f of getFields(s, true)) {
      if (!input || input[f.key] === undefined) continue;
      const v = input[f.key];
      if (v === null || v === '') { delete out[f.key]; continue; }
      if (f.type === 'number') {
        const n = Number(String(v).replace(/\s/g, '').replace(',', '.'));
        if (!Number.isFinite(n) || n < 0) throw HttpError(400, `Поле «${f.label}» должно быть числом`);
        out[f.key] = n;
      } else if (f.type === 'select') {
        const t = str(v, 100);
        if (f.options.length && !f.options.includes(t)) throw HttpError(400, `В поле «${f.label}» нет варианта «${t}»`);
        out[f.key] = t;
      } else out[f.key] = str(v, f.type === 'textarea' ? 4000 : 300);
    }
    return out;
  }

  function createClient(s, data, userId) {
    const phones = cleanPhones(data.phones);
    for (const p of phones) {
      const other = clientByPhone(s, p);
      if (other) throw HttpError(409, `Клиент с номером ${p} уже есть`, { existingClient: other.id });
    }
    const t = now();
    const c = s.insert('clients', {
      name: str(data.name, 200) || 'Без имени', phones, tags: cleanTags(data.tags), city: str(data.city, 100) || null, source: str(data.source, 32) || null,
      source_details: data.source_details || null, owner_id: data.owner_id || null, instagram_id: data.instagram_id ? String(data.instagram_id) : null,
      instagram_username: str(data.instagram_username, 64).replace(/^@/, '') || null, comment: str(data.comment, 4000) || null, created_at: t, updated_at: t
    });
    addEvent(s, c.id, null, 'system', userId, { text: 'Клиент создан' });
    return c;
  }

  function createDeal(s, clientId, data, userId) {
    const t = now();
    const d = s.insert('deals', {
      client_id: clientId, stage_id: firstStage(s).id, owner_id: data.owner_id || null, fields: cleanFields(s, data.fields || {}, {}),
      source: str(data.source, 32) || null, source_details: data.source_details || null, created_at: t, updated_at: t, stage_changed_at: t,
      assigned_at: data.owner_id ? t : null, accepted_at: data.owner_id ? t : null, assign_tries: data.owner_id ? [data.owner_id] : []
    });
    addEvent(s, clientId, d.id, 'system', userId, { text: 'Создана заявка' });
    return d;
  }

  function setStage(s, d, stageId, user) {
    const stage = getStages(s).find((x) => x.id === stageId);
    if (!stage) throw HttpError(400, 'Такого этапа воронки нет');
    if (d.stage_id === stage.id) return;
    const from = byId(s, 'stages', d.stage_id);
    const t = now();
    const patch = { stage_id: stage.id, stage_changed_at: t, updated_at: t, closed_at: stage.is_final ? t : null };
    if (stage.is_sale && !d.sold_at) patch.sold_at = t;
    if (!stage.is_sale && stage.kind === 'open') patch.sold_at = null; // вернули из продажи в работу
    // Менеджер сдвинул заявку с первого этапа — значит, уже занялся клиентом (например, позвонил)
    if (!d.first_response_at && d.stage_id === firstStage(s).id) patch.first_response_at = t;
    s.update('deals', d, patch);
    addEvent(s, d.client_id, d.id, 'status', user && user.id, { from: from && from.name, to: stage.name });
  }

  function assignDeal(s, d, ownerId, opts) {
    const prev = d.owner_id;
    const t = now();
    const tries = (d.assign_tries || []).slice();
    if (ownerId && !tries.includes(ownerId)) tries.push(ownerId);
    s.update('deals', d, {
      owner_id: ownerId || null, assigned_at: ownerId ? t : null, accepted_at: ownerId && opts.accepted ? t : null,
      sla_deadline: opts.sla_deadline || null, assign_tries: tries, updated_at: t
    });
    const c = byId(s, 'clients', d.client_id);
    if (ownerId && c) s.update('clients', c, { owner_id: ownerId, updated_at: t });
    // Открытые задачи по заявке переходят к новому ответственному
    for (const task of s.rows('tasks')) {
      if (task.deal_id === d.id && !task.done_at && (task.user_id == null || task.user_id === prev)) s.update('tasks', task, { user_id: ownerId || null });
    }
    const owner = ownerId && byId(s, 'users', ownerId);
    addEvent(s, d.client_id, d.id, 'assign', opts.by, { to: ownerId || null, to_name: owner ? owner.name : 'Общий пул', from: prev, reason: opts.reason || '' });
  }

  // ---------- распределение ----------
  function pickManager(s, d, exclude) {
    const cfg = getSetting(s, 'distribution');
    const all = sorted(s.rows('users').filter((u) => u.role === 'manager' && u.active && u.online && !exclude.includes(u.id)), 'id');
    if (!all.length) return null;
    const next = (list) => {
      const last = getSetting(s, 'distribution_state').last_user_id || 0;
      return list.find((u) => u.id > last) || list[0];
    };
    if (cfg.mode === 'sticky') {
      const c = byId(s, 'clients', d.client_id);
      const known = c && all.find((u) => u.id === c.owner_id);
      if (known) return known;
    }
    if (cfg.mode === 'least_loaded') {
      const open = new Set(getStages(s, true).filter((x) => x.kind === 'open').map((x) => x.id));
      const load = (u) => s.rows('deals').filter((x) => x.owner_id === u.id && !x.closed_at && open.has(x.stage_id)).length;
      const min = Math.min(...all.map(load));
      return next(all.filter((u) => load(u) === min));
    }
    return next(all);
  }
  const clientName = (s, d) => { const c = byId(s, 'clients', d.client_id); return c ? c.name : 'Клиент'; };
  const linkTo = (d) => ({ clientId: d.client_id, dealId: d.id });

  // Предложить заявку менеджеру: назначена, но ждёт «Принять» до sla_deadline
  function offer(s, d, user, reason) {
    const sla = getSetting(s, 'distribution').sla_minutes;
    assignDeal(s, d, user.id, { reason, sla_deadline: new Date(Date.now() + sla * 60000).toISOString() });
    setSetting(s, 'distribution_state', { last_user_id: user.id });
    notify(s, [user.id], { type: 'lead.offered', title: 'Новая заявка: ' + clientName(s, d), body: `Примите её в течение ${sla} мин, иначе она уйдёт другому менеджеру.`, link: linkTo(d) });
  }
  function distributeDeal(s, d, reason, quiet) {
    if (d.closed_at) return false;
    const user = pickManager(s, d, []);
    if (user) { offer(s, d, user, reason); return true; }
    if (!quiet) {
      notify(s, usersWithRole(s, 'manager'), { type: 'lead.new', title: 'Новая заявка в общем пуле', body: clientName(s, d), link: linkTo(d) });
      notify(s, usersWithRole(s, 'rop'), { type: 'lead.unassigned', title: 'Нет менеджеров на линии', body: `Заявка «${clientName(s, d)}» ждёт в общем пуле.`, link: linkTo(d), sound: false });
    }
    return false;
  }
  function reassign(s, d, reason, notifyRop) {
    const prev = byId(s, 'users', d.owner_id);
    const prevName = prev ? prev.name : 'Менеджер';
    const name = clientName(s, d);
    const next = pickManager(s, d, (d.assign_tries || []).concat(d.owner_id));
    const rops = notifyRop ? usersWithRole(s, 'rop') : [];
    if (next) {
      offer(s, d, next, `${prevName}: ${reason}`);
      notify(s, rops, { type: 'sla.missed', title: 'Заявку не взяли вовремя', body: `${prevName}: ${reason} — «${name}». Передана: ${next.name}.`, link: linkTo(d) });
    } else {
      assignDeal(s, d, null, { reason: `${prevName}: ${reason}, свободных менеджеров нет` });
      notify(s, rops, { type: 'sla.missed', title: 'Заявку не взяли вовремя', body: `«${name}» никто не принял. Она вернулась в общий пул.`, link: linkTo(d) });
    }
    if (prev) notify(s, [prev.id], { type: 'lead.lost', title: 'Заявка ушла другому', body: `«${name}» передана: ${reason}.`, sound: false });
  }
  function checkSla(s) {
    const t = now();
    const late = s.rows('deals').filter((d) => d.owner_id && !d.accepted_at && d.sla_deadline && d.sla_deadline < t && !d.closed_at);
    const sla = getSetting(s, 'distribution').sla_minutes;
    for (const d of late) reassign(s, d, `не принял за ${sla} мин`, true);
    return late.length;
  }
  function distributePool(s) {
    const first = firstStage(s).id;
    const waiting = sorted(s.rows('deals').filter((x) => x.owner_id == null && !x.closed_at && x.stage_id === first), 'created_at').slice(0, 50);
    for (const d of waiting) distributeDeal(s, d, 'Раздача из пула', true);
  }
  function releaseOffers(s, userId) {
    for (const d of s.rows('deals').filter((x) => x.owner_id === userId && !x.accepted_at && !x.closed_at && x.sla_deadline)) reassign(s, d, 'ушёл с линии', false);
  }

  // ---------- обращения и переписка ----------
  const openDeal = (s, clientId) => s.rows('deals').filter((d) => d.client_id === clientId && !d.closed_at).sort((a, b) => b.id - a.id)[0] || null;
  function markFirstResponse(s, d) { if (d && !d.first_response_at) s.update('deals', d, { first_response_at: now() }); }
  const findConversation = (s, channel, externalId) => s.rows('conversations').find((c) => c.channel === channel && c.external_id === String(externalId)) || null;

  // Новое обращение из любого канала. Клиент ищется по диалогу, номеру и Instagram — дублей не будет.
  function intake(s, m) {
    const phone = normalizePhone(m.phone);
    const conv = findConversation(s, m.channel, m.externalConvId);
    const username = str(m.instagramUsername, 64).replace(/^@/, '');
    let client = (conv && byId(s, 'clients', conv.client_id)) || clientByPhone(s, phone) ||
      (m.instagramId && s.rows('clients').find((c) => c.instagram_id === String(m.instagramId))) ||
      (username && s.rows('clients').find((c) => !c.instagram_id && String(c.instagram_username || '').toLowerCase() === username.toLowerCase())) || null;
    if (!client) {
      client = createClient(s, {
        name: str(m.name, 200) || (username ? '@' + username : phone) || 'Новый клиент', phones: phone ? [phone] : [], city: m.city, source: m.channel,
        source_details: m.sourceDetails, instagram_id: m.instagramId, instagram_username: username
      });
    } else {
      const patch = {};
      if (phone && !clientByPhone(s, phone)) patch.phones = (client.phones || []).concat(phone);
      if (m.instagramId && !client.instagram_id) patch.instagram_id = String(m.instagramId);
      if (username && !client.instagram_username) patch.instagram_username = username;
      if (Object.keys(patch).length) s.update('clients', client, patch);
    }
    let deal = openDeal(s, client.id);
    const isNewDeal = !deal;
    if (isNewDeal) {
      deal = createDeal(s, client.id, { source: m.channel, source_details: m.sourceDetails, fields: m.fields });
      distributeDeal(s, deal, 'Новая заявка: ' + (SOURCES[m.channel] || m.channel));
    }
    return { client, deal, isNewDeal, conv };
  }

  // Уже записано? Повтор webhook — по id сообщения; Instagram ещё и по времени и тексту
  // (одно сообщение может прийти и через webhook, и через опрос).
  function seenMessage(s, m, direction) {
    const at = m.at ? new Date(m.at).getTime() : null;
    const conv = m.channel === 'instagram' && at ? findConversation(s, m.channel, m.externalConvId) : null;
    return s.rows('messages').some((x) => {
      if (m.externalId && x.external_id === m.externalId) return true;
      return !!conv && x.conversation_id === conv.id && x.direction === direction && (x.text || '') === str(m.text, 8000) &&
        Math.abs(new Date(x.created_at).getTime() - at) <= (direction === 'out' ? 15000 : 1500);
    });
  }

  // m: { channel, externalConvId, externalId, phone, instagramId, instagramUsername, name, text, attachments, sourceDetails, at, fields, city }
  function receive(s, m) {
    if (m.externalId && seenMessage(s, m, 'in')) return null;
    const r = intake(s, m);
    const t = m.at || now();
    const conv = r.conv || s.insert('conversations', { client_id: r.client.id, channel: m.channel, external_id: String(m.externalConvId), unread: 0 });
    s.insert('messages', {
      conversation_id: conv.id, client_id: r.client.id, channel: m.channel, direction: 'in', author_type: 'client', text: str(m.text, 8000),
      attachments: m.attachments && m.attachments.length ? m.attachments : null, external_id: m.externalId || null, created_at: t
    });
    const later = (a) => (a && a > t ? a : t);
    s.update('conversations', conv, { last_inbound_at: later(conv.last_inbound_at), last_message_at: later(conv.last_message_at), unread: (conv.unread || 0) + 1 });
    if (!r.isNewDeal && r.deal.owner_id) {
      notify(s, [r.deal.owner_id], { type: 'message.new', title: `${r.client.name}: новое сообщение`, body: str(m.text, 140) || '📎 вложение', link: linkTo(r.deal) });
    }
    return r;
  }

  // Ответ, отправленный не из CRM (например, из приложения Instagram)
  function receiveEcho(s, m) {
    const conv = findConversation(s, m.channel, m.externalConvId);
    if (!conv || seenMessage(s, m, 'out')) return null;
    const t = m.at || now();
    s.insert('messages', {
      conversation_id: conv.id, client_id: conv.client_id, channel: m.channel, direction: 'out', author_type: 'manager', text: str(m.text, 8000),
      attachments: m.attachments && m.attachments.length ? m.attachments : null, external_id: m.externalId || null, status: 'sent', created_at: t
    });
    s.update('conversations', conv, { last_message_at: conv.last_message_at > t ? conv.last_message_at : t, unread: 0 });
    markFirstResponse(s, openDeal(s, conv.client_id));
    return null;
  }

  function updateStatus(s, externalId, status) {
    const order = ['sent', 'delivered', 'read'];
    const m = externalId && s.rows('messages').find((x) => x.external_id === externalId);
    if (!m || m.status === status || (status !== 'failed' && order.indexOf(status) <= order.indexOf(m.status))) return;
    s.update('messages', m, { status });
  }

  function sendMessage(s, ctx, user, conv, rawText) {
    const text = str(rawText, conv.channel === 'instagram' ? 1000 : 4000);
    if (!text) throw HttpError(400, 'Пустое сообщение');
    if (conv.channel !== 'whatsapp' && conv.channel !== 'instagram') throw HttpError(400, 'В этот канал нельзя отправить сообщение из CRM');
    if (!conv.last_inbound_at || Date.now() - new Date(conv.last_inbound_at).getTime() > WINDOW_MS) {
      throw HttpError(400, 'Прошло больше 24 часов с последнего сообщения клиента. Meta не даёт ответить из CRM — напишите из приложения или позвоните.');
    }
    const row = { conversation_id: conv.id, client_id: conv.client_id, channel: conv.channel, direction: 'out', author_type: 'manager', author_user_id: user.id, text, status: 'sent', created_at: now() };
    try { row.external_id = ctx.send(conv.channel, conv.external_id, text) || null; } catch (e) {
      row.status = 'failed';
      s.insert('messages', row);
      throw HttpError(502, 'Сообщение не отправлено: ' + e.message, { commit: true });
    }
    s.insert('messages', row);
    s.update('conversations', conv, { last_message_at: row.created_at, unread: 0 });
    markFirstResponse(s, openDeal(s, conv.client_id));
  }

  // ---------- разбор webhook Meta ----------
  function parseWhatsapp(body) {
    const out = { messages: [], statuses: [] };
    const MEDIA = ['image', 'video', 'audio', 'document', 'sticker', 'voice'];
    for (const entry of body.entry || []) {
      for (const change of entry.changes || []) {
        if (change.field !== 'messages') continue;
        const v = change.value || {};
        const names = {};
        for (const c of v.contacts || []) for (const id of [c.wa_id, c.user_id]) if (id) names[id] = c.profile && (c.profile.name || c.profile.username);
        for (const m of v.messages || []) {
          const from = m.from || m.from_user_id; // у клиентов с username номера может не быть
          if (!from || m.type === 'reaction' || m.type === 'system') continue;
          const attachments = [];
          let text = '';
          if (m.type === 'text') text = (m.text && m.text.body) || '';
          else if (MEDIA.includes(m.type) && m[m.type]) {
            attachments.push({ type: m.type, media_id: m[m.type].id, mime_type: m[m.type].mime_type, name: m[m.type].filename || null });
            text = m[m.type].caption || '';
          } else if (m.type === 'location' && m.location) text = `📍 ${m.location.name || ''} ${m.location.latitude},${m.location.longitude}`;
          else if (m.type === 'button' && m.button) text = m.button.text || '';
          else if (m.type === 'interactive' && m.interactive) text = (m.interactive.button_reply || m.interactive.list_reply || {}).title || '';
          else text = `[${m.type}]`;
          const ref = m.referral;
          out.messages.push({
            channel: 'whatsapp', externalConvId: String(from), externalId: m.id, phone: m.from ? '+' + String(m.from).replace(/\D/g, '') : null, name: names[from], text, attachments,
            at: m.timestamp ? new Date(Number(m.timestamp) * 1000).toISOString() : null,
            sourceDetails: ref ? { ad_id: ref.source_type === 'ad' ? ref.source_id : undefined, post_url: safeUrl(ref.source_url), post_type: ref.source_type === 'post' ? 'post' : undefined, ad_title: ref.headline || undefined } : null
          });
        }
        for (const st of v.statuses || []) out.statuses.push({ externalId: st.id, status: st.status });
      }
    }
    return out;
  }

  function parseInstagram(body, ownIds) {
    const out = [];
    for (const entry of body.entry || []) {
      for (const m of entry.messaging || []) {
        if (!m.message || !m.sender || !m.recipient || m.message.is_deleted) continue;
        const echo = !!m.message.is_echo || ownIds.includes(String(m.sender.id));
        const src = {};
        const ref = m.message.referral || m.referral;
        if (ref) {
          if (ref.ad_id) src.ad_id = ref.ad_id;
          if (ref.ads_context_data && ref.ads_context_data.ad_title) src.ad_title = ref.ads_context_data.ad_title;
          if (ref.ref) src.campaign = ref.ref;
        }
        const attachments = [];
        for (const a of m.message.attachments || []) {
          const url = safeUrl(a.payload && a.payload.url);
          attachments.push({ type: a.type, url });
          if (a.type === 'ig_reel' || a.type === 'reel') { src.post_type = 'reel'; src.post_url = url; }
          else if (a.type === 'share' || a.type === 'ig_post') { src.post_type = 'post'; src.post_url = url; }
        }
        out.push({
          channel: 'instagram', echo, externalConvId: String(echo ? m.recipient.id : m.sender.id), externalId: m.message.mid, text: m.message.text || '', attachments,
          at: m.timestamp ? new Date(Number(m.timestamp)).toISOString() : null, sourceDetails: Object.keys(src).length ? src : null
        });
      }
    }
    return out;
  }

  function handleInstagram(s, ctx, m) {
    if (m.echo) return receiveEcho(s, m);
    // Имя и username запрашиваем только для нового собеседника
    const p = findConversation(s, 'instagram', m.externalConvId) || m.instagramUsername ? null : ctx.igProfile(m.externalConvId);
    return receive(s, Object.assign({ instagramId: m.externalConvId }, m, p ? { instagramUsername: p.username, name: p.name || (p.username && '@' + p.username) } : {}));
  }

  // Любой webhook Meta → сообщения в CRM
  function handleMeta(s, ctx, body) {
    if (body.object === 'whatsapp_business_account') {
      const r = parseWhatsapp(body);
      for (const m of r.messages) receive(s, m);
      for (const x of r.statuses) updateStatus(s, x.externalId, x.status);
    } else if (body.object === 'instagram' || body.object === 'page') {
      for (const m of parseInstagram(body, ctx.ownIds())) handleInstagram(s, ctx, m);
    }
  }

  // Заявка с сайта: name, phone, message, brand, budget, city, utm_*, page
  function siteLead(s, b) {
    const phone = normalizePhone(b.phone);
    if (!phone) throw HttpError(400, 'Нужен корректный номер телефона');
    const src = {}, utm = {};
    for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']) if (b[k]) utm[k] = str(b[k], 200);
    if (Object.keys(utm).length) src.utm = utm;
    if (b.page) src.page = str(b.page, 500);
    const raw = Object.assign({}, b);
    if (!raw.brand && b.model) raw.brand = b.model;
    if (!raw.budget_usd && b.budget) raw.budget_usd = b.budget;
    const fields = {};
    for (const f of getFields(s, true)) {
      try { Object.assign(fields, cleanFields(s, { [f.key]: raw[f.key] }, {})); } catch (e) { /* неверное поле не должно терять заявку */ }
    }
    const r = receive(s, {
      channel: 'site', phone, name: b.name, city: b.city, sourceDetails: Object.keys(src).length ? src : null, fields,
      externalConvId: phone, text: str(b.message || b.comment, 4000) || 'Заявка с сайта'
    });
    return { ok: true, deal_id: r.deal.id };
  }

  // ---------- списки и отчёты ----------
  const groupBy = (list, key) => { const m = {}; for (const r of list) (m[r[key]] = m[r[key]] || []).push(r); return m; };
  const index = (list) => { const m = {}; for (const r of list) m[r.id] = r; return m; };

  function listDeals(s, user, f) {
    const clients = index(s.rows('clients'));
    const stageIds = f.stage ? String(f.stage).split(',').map(Number) : null;
    const owner = intOrNull(f.owner);
    const q = str(f.q, 100).toLowerCase();
    const digits = q.replace(/\D/g, '');
    const has = (v, x) => String(v == null ? '' : v).toLowerCase().includes(x);
    const list = s.rows('deals').filter((d) => {
      const c = clients[d.client_id];
      const fl = d.fields || {};
      if (!c || !canSeeDeal(user, d)) return false;
      if (stageIds && !stageIds.includes(d.stage_id)) return false;
      if (f.owner === 'pool' && d.owner_id != null) return false;
      if (owner && d.owner_id !== owner) return false;
      if (f.source && d.source !== f.source) return false;
      if (f.from && d.created_at < f.from) return false;
      if (f.to && d.created_at >= f.to) return false;
      if (f.brand && !has(fl.brand, String(f.brand).toLowerCase())) return false;
      if (f.budget_min && !(fl.budget_usd >= Number(f.budget_min))) return false;
      if (f.budget_max && !(fl.budget_usd <= Number(f.budget_max))) return false;
      if (f.tag && !(c.tags || []).includes(f.tag)) return false;
      if (!q) return true;
      return has(c.name, q) || has(c.instagram_username, q.replace(/^@/, '')) || Object.values(fl).some((v) => has(v, q)) || String(d.id) === q ||
        (digits.length >= 3 && (c.phones || []).some((p) => p.includes(digits.replace(/^0/, ''))));
    }).sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));
    const tasks = groupBy(sorted(s.rows('tasks').filter((t) => !t.done_at), 'due_at'), 'deal_id');
    const convs = groupBy(s.rows('conversations'), 'client_id');
    return list.map((d) => {
      const c = clients[d.client_id];
      const t = tasks[d.id] || [];
      return Object.assign(dealView(d), {
        client: {
          id: c.id, name: c.name, city: c.city, instagram_username: c.instagram_username, phones: c.phones || [], tags: c.tags || [],
          unread: (convs[c.id] || []).reduce((a, x) => a + (x.unread || 0), 0)
        },
        next_task: t[0] ? { title: t[0].title, due_at: t[0].due_at } : null
      });
    });
  }

  // Заявки в читаемом виде: для CSV и листа «Обзор заявок»
  function exportRows(s, user, filters, fmtDate) {
    const users = index(s.rows('users')), stages = index(s.rows('stages'));
    const fields = getFields(s, true);
    const head = ['№', 'Клиент', 'Телефоны', 'Instagram', 'Город', 'Источник', 'Реклама / кампания', 'Этап', 'Менеджер', 'Теги']
      .concat(fields.map((f) => f.label), ['Создана', 'Первый ответ', 'Продажа', 'Закрыта']);
    return [head].concat(listDeals(s, user, filters).map((d) => {
      const sd = d.source_details || {};
      return [d.id, d.client.name, d.client.phones.join(', '), d.client.instagram_username || '', d.client.city || '', SOURCES[d.source] || d.source || '',
        sd.campaign || sd.ad_title || (sd.utm ? Object.values(sd.utm).join(' / ') : '') || sd.post_url || '',
        (stages[d.stage_id] || {}).name || '', d.owner_id ? (users[d.owner_id] || {}).name || '' : 'Общий пул', d.client.tags.join(', ')]
        .concat(fields.map((f) => (d.fields[f.key] == null ? '' : d.fields[f.key])), [d.created_at, d.first_response_at, d.sold_at, d.closed_at].map((x) => (x ? fmtDate(x) : '')));
    }));
  }

  function clientCard(s, user, id) {
    const c = getClient(s, user, id);
    const of = (t) => s.rows(t).filter((r) => r.client_id === id);
    const timeline = of('events').map((e) => ({ kind: 'event', id: e.id, type: e.type, user_id: e.user_id, payload: e.payload || {}, at: e.created_at }))
      .concat(of('messages').map((m) => ({ kind: 'message', id: m.id, channel: m.channel, direction: m.direction, author_type: m.author_type, user_id: m.author_user_id, text: m.text, attachments: m.attachments || [], status: m.status, at: m.created_at })))
      .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : b.id - a.id)).slice(0, 300);
    return {
      client: {
        id: c.id, name: c.name, city: c.city, source: c.source, source_details: c.source_details, owner_id: c.owner_id, instagram_username: c.instagram_username, comment: c.comment, created_at: c.created_at,
        phones: c.phones || [], tags: c.tags || [], deals: of('deals').filter((d) => canSeeDeal(user, d)).sort((a, b) => b.id - a.id).map(dealView),
        conversations: of('conversations').map((v) => ({ id: v.id, channel: v.channel, external_id: v.external_id, last_inbound_at: v.last_inbound_at, unread: v.unread || 0 }))
      },
      timeline,
      tasks: sorted(of('tasks'), 'due_at').map((t) => Object.assign({}, t))
    };
  }

  function listConversations(s, user, f) {
    const clients = index(s.rows('clients'));
    const last = {};
    for (const m of s.rows('messages')) if (!last[m.conversation_id] || m.created_at >= last[m.conversation_id].created_at) last[m.conversation_id] = m;
    const deals = groupBy(s.rows('deals'), 'client_id');
    return s.rows('conversations').filter((c) => {
      const cl = clients[c.client_id];
      return c.last_message_at && cl && (!f.channel || c.channel === f.channel) && (f.unread !== '1' || c.unread > 0) &&
        (seesAll(user) || cl.owner_id === user.id || (deals[cl.id] || []).some((d) => canSeeDeal(user, d)));
    }).sort((a, b) => (a.last_message_at < b.last_message_at ? 1 : -1)).slice(0, 200).map((c) => {
      const m = last[c.id];
      const d = (deals[c.client_id] || []).filter((x) => !x.closed_at).sort((a, b) => b.id - a.id)[0];
      return {
        id: c.id, client_id: c.client_id, client_name: clients[c.client_id].name, channel: c.channel, unread: c.unread || 0, last_message_at: c.last_message_at,
        last: m ? { text: m.text, direction: m.direction, has_attachments: !!m.attachments } : null,
        deal: d ? { id: d.id, owner_id: d.owner_id, first_response_at: d.first_response_at, created_at: d.created_at } : null
      };
    });
  }

  function listTasks(s, user, f) {
    const done = f.done === '1';
    const who = seesAll(user) && f.user === 'all' ? null : (seesAll(user) && intOrNull(f.user)) || user.id;
    const clients = index(s.rows('clients'));
    const mine = s.rows('tasks').filter((t) => who === null || t.user_id === who);
    const list = sorted(mine.filter((t) => !!t.done_at === done), 'due_at');
    const open = mine.filter((t) => !t.done_at);
    const t = now();
    return {
      tasks: (done ? list.reverse().slice(0, 200) : list).map((x) => {
        const c = clients[x.client_id];
        return Object.assign({}, x, { client_name: c ? c.name : null, client_phone: c ? (c.phones || [])[0] || null : null });
      }),
      counts: { overdue: open.filter((x) => x.due_at <= t).length, today: open.filter((x) => x.due_at > t && x.due_at < (f.day_end || t)).length }
    };
  }

  function overview(s, user, f) {
    const mine = !seesAll(user);
    const t = now();
    const to = f.to || t, from = f.from || to.slice(0, 8) + '01';
    const inRange = (v) => v && v >= from && v <= to;
    const kinds = {};
    for (const x of s.rows('stages')) kinds[x.id] = x.kind;
    const deals = s.rows('deals').filter((d) => !mine || d.owner_id === user.id);
    const created = deals.filter((d) => inRange(d.created_at)), sold = deals.filter((d) => inRange(d.sold_at)), open = deals.filter((d) => !d.closed_at);
    const overdue = s.rows('tasks').filter((x) => !x.done_at && x.due_at < t && (!mine || x.user_id === user.id));
    const amount = (list) => list.reduce((a, d) => a + (Number(d.fields && d.fields.budget_usd) || 0), 0);
    const conv = (list) => (list.length ? list.filter((d) => d.sold_at).length / list.length : null);
    const median = (list) => {
      const v = list.filter((d) => d.first_response_at).map((d) => (new Date(d.first_response_at) - new Date(d.created_at)) / 1000).sort((a, b) => a - b);
      const m = Math.floor(v.length / 2);
      return !v.length ? null : v.length % 2 ? v[m] : Math.round((v[m - 1] + v[m]) / 2);
    };
    const month = /^\d{4}-\d{2}$/.test(f.month || '') ? f.month : to.slice(0, 7);
    const plan = getSetting(s, 'sales_plan_' + month);
    return {
      totals: {
        new_leads: created.length, unprocessed: open.filter((d) => kinds[d.stage_id] === 'open' && (!d.first_response_at || !d.owner_id || !d.accepted_at)).length,
        pool: mine ? null : open.filter((d) => !d.owner_id).length, overdue_tasks: overdue.length, sold: sold.length, sales_amount: amount(sold),
        conversion: conv(created), response_median_sec: median(created)
      },
      by_manager: sorted(s.rows('users').filter((u) => u.role === 'manager' && (!mine || u.id === user.id)), 'name').map((u) => {
        const c = created.filter((d) => d.owner_id === u.id), sl = sold.filter((d) => d.owner_id === u.id);
        return {
          user_id: u.id, name: u.name, active: !!u.active, online: !!u.online, leads: c.length, sold: sl.length, sales_amount: amount(sl),
          conversion: conv(c), response_median_sec: median(c),
          open_deals: open.filter((d) => d.owner_id === u.id && kinds[d.stage_id] === 'open').length, overdue_tasks: overdue.filter((x) => x.user_id === u.id).length
        };
      }).filter((r) => r.active || r.leads || r.sold),
      by_source: Object.entries(groupBy(created.map((d) => ({ src: d.source || 'manual', sold_at: d.sold_at })), 'src'))
        .map(([source, l]) => ({ source, leads: l.length, sold: l.filter((d) => d.sold_at).length, conversion: conv(l) })).sort((a, b) => b.leads - a.leads),
      funnel: getStages(s).map((x) => ({ stage_id: x.id, name: x.name, is_final: x.is_final, count: open.filter((d) => d.stage_id === x.id).length })),
      plan: { month, team: (plan && plan.team) || null, managers: (plan && plan.managers) || {} }
    };
  }

  // ---------- вход ----------
  // Браузер присылает не пароль, а ключ, полученный из него через PBKDF2 (api.js). В таблице лежит хэш этого ключа с солью.
  function hashKey(ctx, key) {
    if (!/^[0-9a-f]{64}$/.test(String(key || ''))) throw HttpError(400, 'Укажите пароль');
    const salt = ctx.random();
    return salt + '$' + ctx.sha256(salt + key);
  }
  function checkKey(ctx, key, hash) {
    const [salt, h] = String(hash || '').split('$');
    return !!h && ctx.sha256(salt + key) === h;
  }
  const closeSessions = (s, userId) => { for (const x of s.rows('sessions').filter((r) => r.user_id === userId)) s.remove('sessions', x); };
  function openSession(s, ctx, userId) {
    const token = ctx.random() + ctx.random();
    const t = now();
    for (const x of s.rows('sessions').filter((r) => r.expires_at < t)) s.remove('sessions', x);
    s.insert('sessions', { id: ctx.sha256(token), user_id: userId, created_at: t, expires_at: new Date(Date.now() + SESSION_DAYS * 864e5).toISOString() });
    return token;
  }
  function closeSession(s, ctx, token) {
    const id = ctx.sha256(String(token || ''));
    for (const x of s.rows('sessions').filter((r) => r.id === id)) s.remove('sessions', x);
  }
  function userByToken(s, ctx, token) {
    if (!token) return null;
    const id = ctx.sha256(String(token));
    const x = s.rows('sessions').find((r) => r.id === id);
    const u = x && x.expires_at > now() ? byId(s, 'users', x.user_id) : null;
    return u && u.active ? u : null;
  }
  const LOGIN = /^[a-z0-9._-]{3,64}$/;
  const LOGIN_HINT = 'Логин: от 3 символов, латиница, цифры, точка, дефис';

  function login(s, ctx, b) {
    const name = str(b.login, 64).toLowerCase();
    ctx.limit(name);
    const u = s.rows('users').find((x) => x.login === name);
    if (!u || !u.active || !checkKey(ctx, b.key, u.password_hash)) { ctx.fail(name); throw HttpError(401, 'Неверный логин или пароль'); }
    return { token: openSession(s, ctx, u.id) };
  }
  // Первый администратор (или восстановление доступа) — по коду из меню таблицы «CRM»
  function setupAdmin(s, ctx, b) {
    ctx.limit('#setup');
    if (!ctx.checkSetupCode(str(b.code, 64))) { ctx.fail('#setup'); throw HttpError(403, 'Код не подошёл. Возьмите новый в таблице: меню «CRM» → «Код администратора».'); }
    const name = str(b.login, 64).toLowerCase();
    if (!LOGIN.test(name)) throw HttpError(400, LOGIN_HINT);
    const patch = { role: 'admin', active: true, password_hash: hashKey(ctx, b.key) };
    let u = s.rows('users').find((x) => x.login === name);
    if (u) { closeSessions(s, u.id); s.update('users', u, patch); }
    else u = s.insert('users', Object.assign({ login: name, name: str(b.name, 100) || 'Администратор', online: false, created_at: now() }, patch));
    ctx.clearSetupCode();
    return { token: openSession(s, ctx, u.id) };
  }

  // ---------- маршруты ----------
  function readUser(b, creating) {
    const d = {};
    if (creating || b.login !== undefined) { d.login = str(b.login, 64).toLowerCase(); if (!LOGIN.test(d.login)) throw HttpError(400, LOGIN_HINT); }
    if (creating || b.name !== undefined) { d.name = str(b.name, 100); if (!d.name) throw HttpError(400, 'Укажите имя сотрудника'); }
    if (creating || b.role !== undefined) { if (!ROLES.includes(b.role)) throw HttpError(400, 'Неизвестная роль'); d.role = b.role; }
    if (b.phone !== undefined) { d.phone = b.phone ? normalizePhone(b.phone) : null; if (b.phone && !d.phone) throw HttpError(400, 'Телефон сотрудника указан неверно'); }
    if (b.active !== undefined) d.active = !!b.active;
    return d;
  }
  function validDate(v) {
    const d = new Date(v);
    if (!v || isNaN(d)) throw HttpError(400, 'Укажите дату и время задачи');
    return d.toISOString();
  }
  function validMonth(v) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(v || ''))) throw HttpError(400, 'Месяц в формате ГГГГ-ММ');
    return v;
  }
  const planRow = (p) => { const n = (v) => Math.max(0, Math.round(Number(v) || 0)); return { count: n(p && p.count), amount: n(p && p.amount) }; };
  const notifyAssigned = (s, d, ownerId, user) => {
    if (ownerId && ownerId !== user.id) notify(s, [ownerId], { type: 'deal.assigned', title: 'Вам передали заявку', body: `${clientName(s, d)} · передал ${user.name}`, link: linkTo(d) });
  };

  const ROUTES = [
    ['GET', '/api/bootstrap', ({ s, ctx, user }) => ({
      me: publicUser(user), users: sorted(s.rows('users'), 'name').map(publicUser), stages: getStages(s, true), fields: getFields(s, true),
      sla_minutes: getSetting(s, 'distribution').sla_minutes, features: ctx.features()
    })],

    // Воронка и поля
    ['GET', '/api/pipeline', ({ s, q }) => ({ stages: getStages(s, q.all === '1'), fields: getFields(s, q.all === '1') })],
    ['PUT', '/api/pipeline/stages', ({ s, user, b }) => {
      need(user, 'admin');
      const list = Array.isArray(b.stages) ? b.stages : [];
      if (!list.some((x) => x.active !== false && (x.kind || 'open') === 'open')) throw HttpError(400, 'Нужен хотя бы один рабочий этап');
      const keep = [];
      list.forEach((x, i) => {
        const row = {
          name: str(x.name, 60), position: i, color: /^#[0-9a-f]{6}$/i.test(x.color) ? x.color : '#8fb8e8', kind: ['open', 'lost', 'hold'].includes(x.kind) ? x.kind : 'open',
          is_sale: !!x.is_sale, is_final: !!x.is_final, active: x.active !== false
        };
        if (!row.name) throw HttpError(400, 'У этапа должно быть название');
        const ex = x.id && byId(s, 'stages', Number(x.id));
        keep.push((ex ? s.update('stages', ex, row) : s.insert('stages', row)).id);
      });
      // Этап с заявками не удаляем, а скрываем
      for (const x of s.rows('stages').filter((r) => !keep.includes(r.id))) {
        if (s.rows('deals').some((d) => d.stage_id === x.id)) s.update('stages', x, { active: false }); else s.remove('stages', x);
      }
      return { stages: getStages(s, true) };
    }],
    ['PUT', '/api/pipeline/fields', ({ s, user, b }) => {
      need(user, 'admin');
      const keys = [];
      (Array.isArray(b.fields) ? b.fields : []).forEach((f, i) => {
        const key = str(f.key, 64).toLowerCase();
        if (!/^[a-z][a-z0-9_]{0,63}$/.test(key)) throw HttpError(400, `Ключ поля «${str(f.key)}»: латиница, цифры, подчёркивание`);
        if (keys.includes(key)) throw HttpError(400, `Ключ «${key}» повторяется`);
        keys.push(key);
        const row = {
          key, label: str(f.label, 80) || key, position: i, active: f.active !== false, type: ['text', 'number', 'select', 'textarea'].includes(f.type) ? f.type : 'text',
          options: f.type === 'select' ? [].concat(f.options || []).map((o) => str(o, 100)).filter(Boolean) : null
        };
        const ex = s.rows('deal_fields').find((x) => x.key === key);
        if (ex) s.update('deal_fields', ex, row); else s.insert('deal_fields', row);
      });
      for (const x of s.rows('deal_fields')) if (!keys.includes(x.key)) s.update('deal_fields', x, { active: false });
      return { fields: getFields(s, true) };
    }],

    // Заявки
    ['GET', '/api/deals', ({ s, user, q }) => ({ deals: listDeals(s, user, q) })],
    ['POST', '/api/deals', ({ s, user, b }) => {
      const ownerId = seesAll(user) ? activeUser(s, intOrNull(b.owner_id)) : user.id;
      const source = SOURCES[b.source] ? b.source : 'manual';
      const c = intOrNull(b.client_id) ? getClient(s, user, Number(b.client_id))
        : createClient(s, { name: b.name, phones: b.phones, city: b.city, source, tags: b.tags, comment: b.comment, instagram_username: b.instagram_username, owner_id: ownerId }, user.id);
      const d = createDeal(s, c.id, { fields: b.fields, source, owner_id: ownerId }, user.id);
      if (seesAll(user) && b.owner_id === 'auto') distributeDeal(s, d, 'Автораспределение');
      else notifyAssigned(s, d, ownerId, user);
      return { deal: dealView(d), client_id: c.id };
    }],
    ['PATCH', '/api/deals/:id', ({ s, user, b, id }) => {
      const d = byId(s, 'deals', id);
      if (!d) throw HttpError(404, 'Заявка не найдена');
      if (!canSeeDeal(user, d)) throw HttpError(403, 'Это заявка другого менеджера');
      if (!seesAll(user) && d.owner_id !== user.id) throw HttpError(403, 'Сначала возьмите заявку в работу');
      if (b.fields) {
        const before = d.fields || {};
        const fields = cleanFields(s, b.fields, before);
        const val = (o, k) => (o[k] == null ? null : o[k]);
        const changed = Object.keys(Object.assign({}, before, fields)).filter((k) => before[k] !== fields[k]);
        if (changed.length) {
          addEvent(s, d.client_id, d.id, 'fields', user.id, { changed: changed.map((k) => ({ key: k, from: val(before, k), to: val(fields, k) })) });
          s.update('deals', d, { fields, updated_at: now() });
        }
      }
      if (b.stage_id) setStage(s, d, Number(b.stage_id), user);
      if (b.owner_id !== undefined) {
        need(user, 'rop', 'admin');
        const ownerId = activeUser(s, intOrNull(b.owner_id));
        if (ownerId !== d.owner_id) {
          assignDeal(s, d, ownerId, { by: user.id, accepted: true, reason: 'Перераспределил ' + user.name });
          notifyAssigned(s, d, ownerId, user);
        }
      }
      return { deal: dealView(d) };
    }],
    ['POST', '/api/deals/:id/take', ({ s, user, id }) => {
      const d = byId(s, 'deals', id);
      if (!d) throw HttpError(404, 'Заявка не найдена');
      if (d.owner_id && d.owner_id !== user.id) throw HttpError(409, 'Заявку уже взял другой менеджер');
      if (!d.owner_id) assignDeal(s, d, user.id, { by: user.id, accepted: true, reason: 'Взял из общего пула' });
      else if (!d.accepted_at) s.update('deals', d, { accepted_at: now(), sla_deadline: null });
      return { deal: dealView(d) };
    }],

    // Клиенты
    ['GET', '/api/clients', ({ s, user }) => ({ tags: [...new Set([].concat(...s.rows('clients').filter((c) => canSeeClient(s, user, c)).map((c) => c.tags || [])))].sort() })],
    ['GET', '/api/clients/:id', ({ s, user, id }) => clientCard(s, user, id)],
    ['PATCH', '/api/clients/:id', ({ s, user, b, id }) => {
      const c = getClient(s, user, id);
      if (!worksWith(s, user, c)) throw HttpError(403, 'Сначала возьмите заявку в работу');
      const patch = { updated_at: now() };
      if (b.name !== undefined) { patch.name = str(b.name, 200); if (!patch.name) throw HttpError(400, 'Укажите имя клиента'); }
      if (b.city !== undefined) patch.city = str(b.city, 100) || null;
      if (b.comment !== undefined) patch.comment = str(b.comment, 4000) || null;
      if (b.instagram_username !== undefined) patch.instagram_username = str(b.instagram_username, 64).replace(/^@/, '') || null;
      if (b.phones !== undefined) {
        patch.phones = cleanPhones(b.phones);
        for (const p of patch.phones) {
          const o = s.rows('clients').find((x) => x.id !== id && (x.phones || []).includes(p));
          if (o) throw HttpError(409, `Номер ${p} уже есть у другого клиента (№${o.id})`);
        }
      }
      if (b.tags !== undefined) patch.tags = cleanTags(b.tags);
      s.update('clients', c, patch);
      return { ok: true };
    }],
    ['DELETE', '/api/clients/:id', ({ s, user, id }) => {
      need(user, 'admin');
      const c = getClient(s, user, id);
      for (const t of ['tasks', 'messages', 'events', 'conversations', 'deals']) for (const r of s.rows(t).filter((x) => x.client_id === id)) s.remove(t, r);
      s.remove('clients', c);
      return { ok: true };
    }],
    ['POST', '/api/clients/:id/notes', ({ s, user, b, id }) => {
      getClient(s, user, id);
      const text = str(b.text, 4000);
      if (!text) throw HttpError(400, 'Пустая заметка');
      addEvent(s, id, intOrNull(b.deal_id), 'note', user.id, { text });
      return { ok: true };
    }],
    // Менеджер открыл чат WhatsApp по ссылке — пишем в ленту, таймер ответа останавливаем
    ['POST', '/api/clients/:id/wa', ({ s, user, b, id }) => {
      const c = getClient(s, user, id);
      const found = byId(s, 'deals', intOrNull(b.deal_id));
      const d = found && found.client_id === id ? found : null;
      addEvent(s, id, d && d.id, 'wa_link', user.id, {});
      if (worksWith(s, user, c)) markFirstResponse(s, d);
      return { ok: true };
    }],

    // Переписка
    ['GET', '/api/conversations', ({ s, user, q }) => ({ conversations: listConversations(s, user, q) })],
    ['POST', '/api/conversations/read', ({ s, user, b }) => {
      const c = getClient(s, user, intOrNull(b.client_id));
      for (const x of s.rows('conversations')) if (x.client_id === c.id && x.unread) s.update('conversations', x, { unread: 0 });
      return { ok: true };
    }],
    ['POST', '/api/conversations/:id/messages', ({ s, ctx, user, b, id }) => {
      const conv = byId(s, 'conversations', id);
      if (!conv) throw HttpError(404, 'Диалог не найден');
      getClient(s, user, conv.client_id);
      if (!seesAll(user) && !s.rows('deals').some((d) => d.client_id === conv.client_id && d.owner_id === user.id)) throw HttpError(403, 'Сначала возьмите заявку в работу');
      sendMessage(s, ctx, user, conv, b.text);
      return { ok: true };
    }],
    ['GET', '/api/media/:id/:index', ({ s, ctx, user, id, index: i }) => {
      const m = byId(s, 'messages', id);
      if (!m) throw HttpError(404, 'Сообщение не найдено');
      getClient(s, user, m.client_id);
      const a = (m.attachments || [])[Number(i)];
      if (!a || !a.media_id) throw HttpError(404, 'Вложение не найдено');
      return ctx.media(a.media_id);
    }],

    // Задачи
    ['GET', '/api/tasks', ({ s, user, q }) => listTasks(s, user, q)],
    ['POST', '/api/tasks', ({ s, user, b }) => {
      const title = str(b.title, 300);
      if (!title) throw HttpError(400, 'Напишите, что нужно сделать');
      const clientId = intOrNull(b.client_id);
      if (clientId) getClient(s, user, clientId);
      const userId = (seesAll(user) && activeUser(s, intOrNull(b.user_id))) || user.id;
      const t = s.insert('tasks', { client_id: clientId, deal_id: intOrNull(b.deal_id), user_id: userId, title, due_at: validDate(b.due_at), created_by: user.id, created_at: now() });
      if (clientId) addEvent(s, clientId, t.deal_id, 'task', user.id, { action: 'created', title, due_at: t.due_at });
      return { ok: true };
    }],
    ['PATCH', '/api/tasks/:id', ({ s, user, b, id }) => {
      const t = getTask(s, user, id);
      const patch = {};
      if (b.title !== undefined) patch.title = str(b.title, 300) || t.title;
      if (b.due_at !== undefined) patch.due_at = validDate(b.due_at);
      if (b.done !== undefined) patch.done_at = b.done ? now() : null;
      if (t.client_id && b.done && !t.done_at) addEvent(s, t.client_id, t.deal_id, 'task', user.id, { action: 'done', title: t.title });
      s.update('tasks', t, patch);
      return { ok: true };
    }],
    ['DELETE', '/api/tasks/:id', ({ s, user, id }) => { s.remove('tasks', getTask(s, user, id)); return { ok: true }; }],

    // Уведомления
    ['GET', '/api/notifications', ({ s, user }) => {
      const mine = s.rows('notifications').filter((n) => n.user_id === user.id).sort((a, b) => b.id - a.id);
      return { notifications: mine.slice(0, 50), unread: mine.filter((n) => !n.read_at).length };
    }],
    ['POST', '/api/notifications/read', ({ s, user }) => {
      for (const n of s.rows('notifications')) if (n.user_id === user.id && !n.read_at) s.update('notifications', n, { read_at: now() });
      return { ok: true };
    }],

    // Сотрудники
    ['GET', '/api/users', ({ s }) => ({ users: s.rows('users').map(publicUser).sort((a, b) => b.active - a.active || a.role.localeCompare(b.role) || a.name.localeCompare(b.name)) })],
    ['POST', '/api/users', ({ s, ctx, user, b }) => {
      need(user, 'admin');
      const d = readUser(b, true);
      if (s.rows('users').some((u) => u.login === d.login)) throw HttpError(409, 'Такой логин уже есть');
      s.insert('users', Object.assign(d, { password_hash: hashKey(ctx, b.key), active: true, online: false, created_at: now() }));
      return { ok: true };
    }],
    // «На линии»: вышел — получает ждущие заявки, ушёл — его непринятые уходят другим
    ['POST', '/api/users/me/online', ({ s, user, b }) => {
      const u = byId(s, 'users', user.id);
      s.update('users', u, { online: !!b.online, online_at: now() });
      if (u.role === 'manager') { if (u.online) distributePool(s); else releaseOffers(s, u.id); }
      return { user: publicUser(u) };
    }],
    ['PATCH', '/api/users/:id', ({ s, ctx, user, b, id }) => {
      need(user, 'admin');
      const u = byId(s, 'users', id);
      if (!u) throw HttpError(404, 'Сотрудник не найден');
      const d = readUser(b, false);
      if (d.login && d.login !== u.login) {
        if (s.rows('users').some((x) => x.login === d.login)) throw HttpError(409, 'Такой логин уже есть');
        if (!b.key) throw HttpError(400, 'При смене логина задайте и новый пароль');
      }
      const losesAdmin = u.role === 'admin' && u.active && ((d.role && d.role !== 'admin') || d.active === false);
      if (losesAdmin && s.rows('users').filter((x) => x.role === 'admin' && x.active).length <= 1) throw HttpError(400, 'Это последний активный администратор');
      if (b.key) d.password_hash = hashKey(ctx, b.key);
      const left = u.role === 'manager' && (d.active === false || (d.role && d.role !== 'manager'));
      if (left || d.active === false) d.online = false;
      const relogin = d.password_hash || d.active === false || (d.role && d.role !== u.role);
      s.update('users', u, d);
      if (relogin && id !== user.id) closeSessions(s, id);
      if (left) releaseOffers(s, id);
      return { user: publicUser(u) };
    }],
    ['POST', '/api/auth/password', ({ s, ctx, user, b }) => {
      const u = byId(s, 'users', user.id);
      if (!checkKey(ctx, b.current, u.password_hash)) throw HttpError(400, 'Текущий пароль указан неверно');
      s.update('users', u, { password_hash: hashKey(ctx, b.key) });
      closeSessions(s, u.id);
      return { token: openSession(s, ctx, u.id) };
    }],

    // Отчёты и настройки
    ['GET', '/api/stats/overview', ({ s, user, q }) => overview(s, user, q)],
    ['GET', '/api/settings/distribution', ({ s, user }) => {
      need(user, 'rop', 'admin');
      const open = new Set(getStages(s, true).filter((x) => x.kind === 'open').map((x) => x.id));
      const deals = s.rows('deals').filter((d) => !d.closed_at);
      return {
        distribution: getSetting(s, 'distribution'), pool: deals.filter((d) => !d.owner_id).length,
        managers: sorted(s.rows('users').filter((u) => u.role === 'manager' && u.active), 'name').map((u) => ({
          id: u.id, name: u.name, online: !!u.online, online_at: u.online_at,
          open_deals: deals.filter((d) => d.owner_id === u.id && open.has(d.stage_id)).length, pending: deals.filter((d) => d.owner_id === u.id && !d.accepted_at).length
        }))
      };
    }],
    ['PUT', '/api/settings/distribution', ({ s, user, b }) => {
      need(user, 'rop', 'admin');
      const sla = Number(b.sla_minutes);
      if (!MODES.includes(b.mode)) throw HttpError(400, 'Неизвестное правило распределения');
      if (!Number.isInteger(sla) || sla < 1 || sla > 240) throw HttpError(400, 'Время на приём заявки — от 1 до 240 минут');
      return { distribution: setSetting(s, 'distribution', { mode: b.mode, sla_minutes: sla }) };
    }],
    ['GET', '/api/settings/plan', ({ s, user, q }) => {
      need(user, 'rop', 'admin');
      return { plan: getSetting(s, 'sales_plan_' + validMonth(q.month)) || { month: q.month, team: { count: 0, amount: 0 }, managers: {} } };
    }],
    ['PUT', '/api/settings/plan', ({ s, user, b }) => {
      need(user, 'rop', 'admin');
      const managers = {};
      for (const [k, p] of Object.entries(b.managers || {})) if (/^\d+$/.test(k)) managers[k] = planRow(p);
      return { plan: setSetting(s, 'sales_plan_' + validMonth(b.month), { month: b.month, team: planRow(b.team), managers }) };
    }],
    ['GET', '/api/settings/channels', ({ ctx, user }) => { need(user, 'admin'); return ctx.channels(); }],
    ['PUT', '/api/settings/channels', ({ ctx, user, b }) => { need(user, 'admin'); return ctx.saveChannels(b); }],
    // Проверка без Meta: «клиент» пишет в WhatsApp, заявка проходит весь путь
    ['POST', '/api/settings/test-message', ({ s, user }) => {
      need(user, 'admin');
      const r = receive(s, { channel: 'whatsapp', externalConvId: 'test-' + Date.now(), name: 'Тестовый клиент', text: 'Здравствуйте! Это проверочное сообщение.' });
      return { client_id: r.client.id, deal_id: r.deal.id };
    }]
  ].map(([method, path, fn]) => ({
    method, fn, re: new RegExp('^' + path.replace(/:(\w+)/g, '([^/]+)') + '$'), names: (path.match(/:(\w+)/g) || []).map((x) => x.slice(1))
  }));

  function handle(s, ctx, user, method, url, body) {
    const [path, query] = String(url).split('?');
    const q = {};
    const dec = (v) => decodeURIComponent(v.replace(/\+/g, ' '));
    for (const part of (query || '').split('&')) {
      const i = part.indexOf('=');
      if (i > 0) q[dec(part.slice(0, i))] = dec(part.slice(i + 1));
    }
    for (const r of ROUTES) {
      const m = r.method === method && r.re.exec(path);
      if (!m) continue;
      const args = { s, ctx, user, q, b: body || {} };
      r.names.forEach((n, i) => { args[n] = n === 'id' ? Number(m[i + 1]) : m[i + 1]; });
      return r.fn(args);
    }
    throw HttpError(404, 'Неизвестный запрос ' + method + ' ' + path);
  }

  // ---------- данные для браузера ----------
  // Отдаёт изменения после версии since или всё, если изменились права доступа или были удаления.
  // Менеджер получает только своих клиентов и общий пул.
  function sync(s, user, since, meta) {
    const all = seesAll(user);
    const full = !since || since > meta.rev || since < meta.full_rev || (!all && since < meta.access_rev);
    const out = { rev: meta.rev, full, tables: {} };
    if (!full && since === meta.rev) return out;
    let deals = null, clients = null;
    const visible = () => {
      if (clients) return;
      deals = new Set();
      clients = new Set();
      for (const d of s.rows('deals')) if (canSeeDeal(user, d)) { deals.add(d.id); clients.add(d.client_id); }
      for (const c of s.rows('clients')) if (c.owner_id === user.id) clients.add(c.id);
    };
    for (const t of SYNCED) {
      if (!full && !((meta.table_rev[t] || 0) > since)) continue;
      let rows = s.rows(t).filter((r) => full || r._rev > since);
      if (t === 'users') rows = rows.map((u) => Object.assign(publicUser(u), { _rev: u._rev }));
      else if (t === 'notifications') rows = rows.filter((n) => n.user_id === user.id).slice(-50);
      else if (t === 'settings' && !all) {
        // План других менеджеров менеджеру не показываем
        rows = rows.map((r) => (/^sales_plan_/.test(r.key) && r.value
          ? Object.assign({}, r, { value: { month: r.value.month, managers: { [user.id]: (r.value.managers || {})[user.id] } } }) : r));
      } else if (!all && ['deals', 'clients', 'messages', 'events', 'conversations', 'tasks'].includes(t)) {
        visible();
        rows = rows.filter((r) => (t === 'deals' ? deals.has(r.id) : t === 'clients' ? clients.has(r.id) : clients.has(r.client_id) || (t === 'tasks' && r.user_id === user.id)));
      }
      if (t === 'messages' || t === 'events') rows = rows.slice(-SNAPSHOT_LIMIT);
      out.tables[t] = rows.map((r) => { const c = Object.assign({}, r); delete c._row; return c; });
    }
    return out;
  }

  return {
    SCHEMA, TABLES, SYNCED, SOURCES, Store, HttpError, normalizePhone, ensureDefaults, handle, login, setupAdmin, userByToken, closeSession,
    sync, checkSla, handleMeta, handleInstagram, siteLead, receive, exportRows
  };
})();
if (typeof globalThis !== 'undefined') globalThis.CRM = CRM;

// Связь CRM с Google: таблица, приём сообщений (doPost), ответы клиентам через Meta, фоновые задачи.
// Работает внутри Google Apps Script, привязанного к таблице. Логика CRM — в docs/js/core.js,
// файл google/Code.gs собирается из двух: npm run build:google
/* global CRM, SpreadsheetApp, PropertiesService, CacheService, LockService, UrlFetchApp, Utilities, ContentService, HtmlService, ScriptApp */

const OVERVIEW_SHEET = 'Обзор заявок';
const QUEUE_SHEET = 'Не обработано';
const KEYS = [
  // [имя, подпись, канал, секрет?]
  ['WA_PHONE_ID', 'ID номера (Phone number ID)', 'whatsapp', false],
  ['WA_TOKEN', 'Токен доступа', 'whatsapp', true],
  ['IG_PAGE_ID', 'ID страницы Facebook', 'instagram', false],
  ['IG_TOKEN', 'Токен страницы', 'instagram', true]
];

const props = () => PropertiesService.getScriptProperties();
const cache = () => CacheService.getScriptCache();
const prop = (k) => props().getProperty(k) || '';

// ---------- меню в таблице ----------
function onOpen() {
  SpreadsheetApp.getUi().createMenu('CRM')
    .addItem('1. Подготовить таблицу', 'setup')
    .addItem('2. Код администратора', 'adminCode')
    .addItem('Обновить «Обзор заявок»', 'refreshOverview')
    .addToUi();
}

// Создаёт листы, воронку и расписание. Можно запускать повторно: данные не трогает.
function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  props().setProperty('SHEET_ID', ss.getId());
  if (!prop('HOOK_KEY')) props().setProperty('HOOK_KEY', randomHex());
  if (!prop('SITE_KEY')) props().setProperty('SITE_KEY', randomHex());
  withStore((s) => CRM.ensureDefaults(s));
  for (const t of CRM.TABLES) {
    const sh = sheetOf(t);
    if (t === 'sessions' || t === 'notifications') sh.hideSheet();
  }
  if (!ScriptApp.getProjectTriggers().some((t) => t.getHandlerFunction() === 'cron')) {
    ScriptApp.newTrigger('cron').timeBased().everyMinutes(5).create();
  }
  refreshOverview();
  adminCode();
}

// Одноразовый код: с ним на сайте CRM создают администратора или возвращают доступ, если забыли пароль
function adminCode() {
  const code = randomHex().slice(0, 12).toUpperCase();
  props().setProperty('SETUP_CODE', sha256(code));
  SpreadsheetApp.getUi().alert('Код администратора', code + '\n\nВведите его на странице CRM: «Впервые здесь? Создать администратора». Код действует один раз.', SpreadsheetApp.getUi().ButtonSet.OK);
}

// ---------- мелочи ----------
const hex = (bytes) => bytes.map((b) => ((b + 256) % 256).toString(16).padStart(2, '0')).join('');
const sha256 = (text) => hex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8));
const randomHex = () => sha256(Utilities.getUuid() + Utilities.getUuid()).slice(0, 40);

// ---------- таблица ----------
let book = null;
function getBook() {
  if (!book) book = prop('SHEET_ID') ? SpreadsheetApp.openById(prop('SHEET_ID')) : SpreadsheetApp.getActiveSpreadsheet();
  return book;
}

const REV = 'rev';
const titlesOf = (t) => Object.values(CRM.SCHEMA[t].cols).map((c) => c[1]).concat(REV);
const heads = {};

function sheetOf(t) {
  const ss = getBook();
  const titles = titlesOf(t);
  let sh = ss.getSheetByName(CRM.SCHEMA[t].sheet);
  if (!sh) {
    sh = ss.insertSheet(CRM.SCHEMA[t].sheet);
    sh.getRange(1, 1, 1, titles.length).setNumberFormat('@').setValues([titles]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

// Колонки ищем по заголовкам: их можно переставлять и добавлять свои справа, но не переименовывать
function headOf(t, sh) {
  if (heads[t]) return heads[t];
  const row = sh.getLastColumn() ? sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String) : [];
  const pos = {};
  let width = 0;
  for (const title of titlesOf(t)) {
    const i = row.indexOf(title);
    if (i < 0) throw new Error('В листе «' + CRM.SCHEMA[t].sheet + '» нет колонки «' + title + '». Верните её заголовок.');
    pos[title] = i;
    width = Math.max(width, i + 1);
  }
  return (heads[t] = { pos, width });
}

function decode(type, v) {
  if (v === '' || v == null) return type === 'l' ? [] : null;
  if (v instanceof Date) return v.toISOString();
  if (type === 'n') { const n = Number(v); return isNaN(n) ? null : n; }
  if (type === 'b') return v === true || /^(true|1|да|истина)$/i.test(String(v).trim());
  const s = String(v).replace(/^\u200B/, '');
  if (type === 'j') { try { return JSON.parse(s); } catch (e) { return null; } }
  if (type === 'l') return s.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);
  return s;
}
// Текст клиента может начинаться с «=»: невидимый символ впереди не даёт таблице выполнить его как формулу
function encode(type, v) {
  if (v == null) return '';
  let s = type === 'j' ? JSON.stringify(v) : type === 'l' ? v.join(', ') : type === 'b' ? (v ? 'да' : 'нет') : String(v);
  if (type !== 'n' && /^[=']/.test(s)) s = '\u200B' + s;
  return s.slice(0, 49000);
}

function loadTable(t) {
  const sh = sheetOf(t);
  const last = sh.getLastRow();
  const { pos, width } = headOf(t, sh);
  if (last < 2) return [];
  const cols = Object.entries(CRM.SCHEMA[t].cols);
  const out = [];
  sh.getRange(2, 1, last - 1, width).getValues().forEach((cells, i) => {
    const row = {};
    for (const [key, [type, title]] of cols) row[key] = decode(type, cells[pos[title]]);
    if (!row.id) return;
    if (t === 'clients') row.phones = row.phones.map((p) => CRM.normalizePhone(p) || p);
    row._rev = Number(cells[pos[REV]]) || 0;
    row._row = i + 2;
    out.push(row);
  });
  return out;
}

function encodeRow(t, row, head, base) {
  const cells = base || new Array(head.width).fill('');
  for (const [key, [type, title]] of Object.entries(CRM.SCHEMA[t].cols)) cells[head.pos[title]] = encode(type, row[key]);
  cells[head.pos[REV]] = String(row._rev || 0);
  return cells;
}

function writeTable(t, s) {
  const sh = sheetOf(t);
  const head = headOf(t, sh);
  for (const row of s.updated[t] || []) {
    const range = sh.getRange(row._row, 1, 1, head.width);
    range.setNumberFormat('@').setValues([encodeRow(t, row, head, range.getValues()[0])]);
  }
  const add = s.inserted[t] || [];
  if (add.length) {
    const start = sh.getLastRow() + 1;
    const missing = start + add.length - 1 - sh.getMaxRows();
    if (missing > 0) sh.insertRowsAfter(sh.getMaxRows(), missing + 200);
    sh.getRange(start, 1, add.length, head.width).setNumberFormat('@').setValues(add.map((r) => encodeRow(t, r, head)));
  }
  for (const row of (s.removed[t] || []).slice().sort((a, b) => b._row - a._row)) {
    // Google не даёт удалить последнюю незакреплённую строку листа
    if (sh.getMaxRows() <= 2) sh.insertRowAfter(sh.getMaxRows());
    sh.deleteRow(row._row);
  }
}

// ---------- версия данных ----------
// rev растёт с каждым изменением; браузеры по нему понимают, нужно ли что-то догружать
function readMeta() {
  const raw = cache().get('meta') || prop('META');
  return raw ? JSON.parse(raw) : { rev: 0, full_rev: 0, access_rev: 0, table_rev: {}, seq: {}, next_sla: null };
}
function writeMeta(meta) {
  const raw = JSON.stringify(meta);
  props().setProperty('META', raw);
  cache().put('meta', raw, 21600);
}

// Выполнить fn с правом записи. Все изменения пишутся разом в конце; при ошибке — ничего (кроме e.commit).
function withStore(fn, done) {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const before = prop('META');
    const s = new CRM.Store(loadTable, before ? JSON.parse(before) : null);
    let result, error = null;
    try { result = fn(s); } catch (e) { if (!e.commit) throw e; error = e; }
    const touched = s.finish();
    // Счётчики номеров сохраняем до записи строк: после сбоя номера не повторятся
    if (touched.length && before) props().setProperty('META', JSON.stringify(Object.assign(JSON.parse(before), { seq: s.meta.seq })));
    for (const t of touched) writeTable(t, s);
    if (touched.length) SpreadsheetApp.flush();
    if (touched.length || JSON.stringify(s.meta) !== before) writeMeta(s.meta);
    if (done) done(s);
    if (error) throw error;
    return result;
  } finally { lock.releaseLock(); }
}

// Правка руками прямо в таблице: помечаем строки, чтобы открытые CRM увидели изменение
function onEdit(e) {
  const sh = e.range.getSheet();
  const t = CRM.TABLES.find((x) => CRM.SCHEMA[x].sheet === sh.getName());
  if (!t || t === 'sessions') return;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return;
  try {
    const head = headOf(t, sh);
    const meta = JSON.parse(prop('META') || 'null');
    if (!meta) return;
    meta.rev++;
    meta.table_rev[t] = meta.access_rev = meta.rev;
    const from = Math.max(2, e.range.getRow()), to = Math.min(e.range.getLastRow(), sh.getLastRow());
    const idCol = head.pos.ID === undefined ? head.pos['Хэш'] : head.pos.ID;
    for (let r = from; r <= to; r++) {
      const id = sh.getRange(r, idCol + 1);
      if (id.getValue() === '') { meta.seq[t] = (meta.seq[t] || 0) + 1; id.setNumberFormat('@').setValue(String(meta.seq[t])); }
      sh.getRange(r, head.pos[REV] + 1).setNumberFormat('@').setValue(String(meta.rev));
    }
    SpreadsheetApp.flush();
    writeMeta(meta);
  } finally { lock.releaseLock(); }
}

// ---------- Meta: WhatsApp и Instagram ----------
function graph(method, path, token, body) {
  const version = prop('GRAPH_VERSION') || 'v25.0';
  const res = UrlFetchApp.fetch('https://graph.facebook.com/' + version + '/' + path, {
    method, headers: { Authorization: 'Bearer ' + token }, contentType: 'application/json', payload: body ? JSON.stringify(body) : undefined, muteHttpExceptions: true
  });
  let data = {};
  try { data = JSON.parse(res.getContentText()); } catch (e) { /* не JSON */ }
  if (res.getResponseCode() >= 400 || data.error) throw new Error((data.error && data.error.message) || 'Meta: ошибка ' + res.getResponseCode());
  return data;
}
const waReady = () => !!(prop('WA_PHONE_ID') && prop('WA_TOKEN'));
const igReady = () => !!(prop('IG_PAGE_ID') && prop('IG_TOKEN'));

// Всё, что логике CRM нужно от внешнего мира
const ctx = {
  sha256,
  random: randomHex,
  features: () => ({ whatsapp: waReady(), instagram: igReady() }),
  limit(name) { if (Number(cache().get('fail:' + name) || 0) >= 10) throw CRM.HttpError(429, 'Слишком много попыток. Подождите 15 минут.'); },
  fail(name) { cache().put('fail:' + name, String(Number(cache().get('fail:' + name) || 0) + 1), 900); },
  checkSetupCode: (code) => !!prop('SETUP_CODE') && sha256(code.toUpperCase()) === prop('SETUP_CODE'),
  clearSetupCode: () => props().deleteProperty('SETUP_CODE'),
  ownIds: () => [prop('IG_PAGE_ID'), prop('IG_ACCOUNT_ID')].filter(Boolean),
  igProfile(id) {
    if (!igReady()) return null;
    try { return graph('get', id + '?fields=name,username', prop('IG_TOKEN')); } catch (e) { return null; }
  },
  send(channel, to, text) {
    if (channel === 'whatsapp') {
      if (!waReady()) throw new Error('WhatsApp не подключён (Настройки → Каналы)');
      // Обычный получатель — номер; у клиентов без номера Meta даёт собственный ID
      const who = /^\d+$/.test(to) ? { to } : { recipient: to };
      const r = graph('post', prop('WA_PHONE_ID') + '/messages', prop('WA_TOKEN'), Object.assign({ messaging_product: 'whatsapp', recipient_type: 'individual', type: 'text', text: { preview_url: true, body: text } }, who));
      return r.messages && r.messages[0] && r.messages[0].id;
    }
    if (!igReady()) throw new Error('Instagram не подключён (Настройки → Каналы)');
    return graph('post', prop('IG_PAGE_ID') + '/messages', prop('IG_TOKEN'), { recipient: { id: to }, messaging_type: 'RESPONSE', message: { text } }).message_id;
  },
  media(id) {
    const info = graph('get', encodeURIComponent(id), prop('WA_TOKEN'));
    if (info.file_size > 20e6) throw CRM.HttpError(413, 'Файл слишком большой. Откройте его в WhatsApp.');
    const res = UrlFetchApp.fetch(info.url, { headers: { Authorization: 'Bearer ' + prop('WA_TOKEN') }, muteHttpExceptions: true });
    if (res.getResponseCode() >= 400) throw CRM.HttpError(502, 'WhatsApp не отдал файл: возможно, он устарел');
    return { mime: info.mime_type, data: Utilities.base64Encode(res.getContent()) };
  },
  channels: () => ({
    hook_key: prop('HOOK_KEY'), site_key: prop('SITE_KEY'), whatsapp: waReady(), instagram: igReady(), last_hook: prop('LAST_HOOK'),
    keys: KEYS.map(([key, label, channel, secret]) => { const v = prop(key); return { key, label, channel, secret, set: !!v, value: secret ? (v ? '…' + v.slice(-4) : '') : v }; })
  }),
  // Сохраняет ключи, только если Meta их приняла
  saveChannels(b) {
    const values = b.values || {};
    const next = (k) => (values[k] !== undefined ? String(values[k] || '').trim() : prop(k));
    for (const k of Object.keys(values)) if (!KEYS.some((x) => x[0] === k)) throw CRM.HttpError(400, 'Неизвестный ключ ' + k);
    let info = '';
    const check = (fn) => { try { return fn(); } catch (e) { throw CRM.HttpError(400, 'Meta не приняла ключи: ' + e.message); } };
    if (b.channel === 'whatsapp' && next('WA_PHONE_ID') && next('WA_TOKEN')) {
      const r = check(() => graph('get', encodeURIComponent(next('WA_PHONE_ID')) + '?fields=display_phone_number,verified_name', next('WA_TOKEN')));
      info = 'Номер ' + r.display_phone_number + (r.verified_name ? ' · ' + r.verified_name : '');
    }
    if (b.channel === 'instagram' && next('IG_PAGE_ID') && next('IG_TOKEN')) {
      const page = encodeURIComponent(next('IG_PAGE_ID'));
      const r = check(() => graph('get', page + '?fields=name,instagram_business_account', next('IG_TOKEN')));
      if (!r.instagram_business_account) throw CRM.HttpError(400, 'К странице «' + r.name + '» не привязан профессиональный аккаунт Instagram');
      check(() => graph('post', page + '/subscribed_apps?subscribed_fields=messages', next('IG_TOKEN')));
      props().setProperty('IG_ACCOUNT_ID', r.instagram_business_account.id);
      if (!prop('IG_SINCE')) props().setProperty('IG_SINCE', new Date().toISOString());
      info = 'Страница ' + r.name;
    }
    for (const [k, v] of Object.entries(values)) if (v === null || v === '') props().deleteProperty(k); else props().setProperty(k, String(v).trim());
    return { info, channels: ctx.channels() };
  }
};

// Запасной путь для Instagram: раз в 5 минут забираем новые сообщения сами, если webhook не дошёл
function pollInstagram() {
  if (!igReady() || !prop('IG_ACCOUNT_ID')) return;
  const own = ctx.ownIds();
  const since = prop('IG_SINCE');
  const started = new Date(Date.now() - 60000).toISOString();
  const r = graph('get', prop('IG_PAGE_ID') + '/conversations?platform=instagram&limit=20&fields=' + encodeURIComponent('updated_time,messages.limit(15){id,created_time,from,to,message}'), prop('IG_TOKEN'));
  const list = [];
  for (const c of r.data || []) {
    for (const m of (c.messages && c.messages.data) || []) {
      const at = new Date(m.created_time).toISOString();
      if (at < since || !m.from) continue;
      const echo = own.includes(String(m.from.id));
      const other = echo ? m.to && m.to.data && m.to.data[0] : m.from;
      if (other) list.push({ channel: 'instagram', echo, externalConvId: String(other.id), externalId: m.id, text: m.message || '', attachments: [], at, instagramUsername: other.username });
    }
  }
  list.sort((a, b) => (a.at < b.at ? -1 : 1));
  if (list.length) withStore((s) => { for (const m of list) CRM.handleInstagram(s, ctx, m); });
  props().setProperty('IG_SINCE', started);
}

// ---------- запросы ----------
const json = (data) => ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);

// Meta проверяет адрес webhook GET-запросом и ждёт в ответ hub.challenge
function doGet(e) {
  const p = e.parameter || {};
  if (p['hub.mode'] === 'subscribe') {
    const key = prop('HOOK_KEY');
    return ContentService.createTextOutput(key && p['hub.verify_token'] === key ? p['hub.challenge'] : 'Неверный verify token');
  }
  return ContentService.createTextOutput('CRM работает. Откройте её по адресу на GitHub Pages.');
}

function doPost(e) {
  const p = e.parameter || {};
  const raw = (e.postData && e.postData.contents) || '';
  if (p.hook !== undefined) return hook(p.hook, raw);
  if (p.site !== undefined) return site(p, raw);
  try { return json(api(JSON.parse(raw))); } catch (err) {
    if (!err.status) console.error(err.stack || err);
    return json({ status: err.status || 500, error: err.status ? err.message : 'Ошибка Google: ' + err.message, existingClient: err.existingClient });
  }
}

// Webhook Meta. Apps Script не показывает заголовки, поэтому подпись Meta проверить нельзя:
// запрос принимается только с секретным ключом в адресе.
function hook(key, raw) {
  if (prop('HOOK_KEY') && key === prop('HOOK_KEY')) {
    try {
      const body = JSON.parse(raw);
      withStore((s) => CRM.handleMeta(s, ctx, body));
      props().setProperty('LAST_HOOK', new Date().toISOString());
    } catch (err) { queue(raw, err); }
  }
  return HtmlService.createHtmlOutput('ok');
}

// Сообщение не записалось (таблица занята, сбой Google) — откладываем, cron попробует ещё раз
function queue(raw, err) {
  console.error(err.stack || err);
  const ss = getBook();
  const sh = ss.getSheetByName(QUEUE_SHEET) || ss.insertSheet(QUEUE_SHEET);
  sh.appendRow([new Date().toISOString(), 0, String(err.message || err).slice(0, 500), raw.slice(0, 49000)]);
}
function retryQueue() {
  const sh = getBook().getSheetByName(QUEUE_SHEET);
  if (!sh || !sh.getLastRow()) return;
  const rows = sh.getRange(1, 1, sh.getLastRow(), 4).getValues();
  for (let i = rows.length - 1; i >= 0; i--) {
    if (Number(rows[i][1]) >= 5) continue;
    try {
      withStore((s) => CRM.handleMeta(s, ctx, JSON.parse(rows[i][3])));
      if (sh.getMaxRows() <= 1) sh.insertRowAfter(1);
      sh.deleteRow(i + 1);
    } catch (err) { sh.getRange(i + 1, 2, 1, 2).setValues([[Number(rows[i][1]) + 1, String(err.message || err).slice(0, 500)]]); }
  }
}

// Форма на сайте: JSON или обычная отправка формы
function site(p, raw) {
  if (!prop('SITE_KEY') || p.site !== prop('SITE_KEY')) return json({ status: 401, error: 'Неверный ключ' });
  let body = p;
  try { body = Object.assign({}, p, JSON.parse(raw)); } catch (e) { /* обычная форма: поля уже в p */ }
  try { return json(withStore((s) => CRM.siteLead(s, body))); } catch (err) { return json({ status: err.status || 500, error: err.message }); }
}

// Запросы интерфейса. Вместе с ответом уходят изменения данных после версии req.since.
function api(req) {
  if (!prop('META')) throw CRM.HttpError(503, 'Таблица ещё не подготовлена: в Google Таблице откройте меню «CRM» → «Подготовить таблицу».');
  if (req.action === 'login') return { status: 200, data: withStore((s) => CRM.login(s, ctx, req.body || {})) };
  if (req.action === 'setup') return { status: 200, data: withStore((s) => CRM.setupAdmin(s, ctx, req.body || {})) };
  if (req.action === 'logout') { withStore((s) => CRM.closeSession(s, ctx, req.token)); return { status: 200, data: { ok: true } }; }

  const since = Number(req.since) || 0;
  const write = req.action === 'api' && req.method !== 'GET';
  let data = null, error = null, userId = null;
  const auth = (s) => {
    const u = CRM.userByToken(s, ctx, req.token);
    if (!u) throw CRM.HttpError(401, 'Сессия завершилась. Войдите снова.');
    userId = u.id;
    return u;
  };

  // Частый случай: ничего не изменилось — отвечаем, не открывая таблицу
  let meta = readMeta();
  const seenKey = 'seen:' + sha256(String(req.token));
  const slaDue = meta.next_sla && meta.next_sla < new Date().toISOString();
  if (req.action === 'sync' && !slaDue && since === meta.rev && cache().get(seenKey) === String(meta.rev)) {
    return { status: 200, sync: { rev: meta.rev, full: false, tables: {} }, features: ctx.features() };
  }
  if (slaDue) withStore((s) => CRM.checkSla(s));
  let written = null;
  if (write) {
    try { data = withStore((s) => CRM.handle(s, ctx, auth(s), req.method, req.path, req.body), (s) => { written = s; }); } catch (e) {
      if (!e.commit) throw e;
      error = e;
    }
  }
  // После записи прочитанные таблицы уже в памяти — второй раз их не читаем
  meta = written ? written.meta : readMeta();
  const s = written || new CRM.Store(loadTable, meta);
  // Смена пароля закрывает старую сессию, поэтому после записи сотрудника берём по id
  const user = userId ? s.rows('users').find((u) => u.id === userId) : auth(s);
  if (req.action === 'api' && !write) data = CRM.handle(s, ctx, user, req.method, req.path, null);
  const out = { status: error ? error.status : 200, data, error: error ? error.message : undefined, user_id: user.id, features: ctx.features() };
  if (req.action === 'sync' || write) {
    out.sync = CRM.sync(s, user, since, meta);
    cache().put(seenKey, String(meta.rev), 21600);
  }
  return out;
}

// ---------- расписание: каждые 5 минут ----------
function cron() {
  const step = (name, fn) => { try { fn(); } catch (e) { console.error(name + ': ' + (e.stack || e)); } };
  step('Повтор необработанных', retryQueue);
  step('Instagram', pollInstagram);
  step('Время на приём заявок', () => { const m = readMeta(); if (m.next_sla && m.next_sla < new Date().toISOString()) withStore((s) => CRM.checkSla(s)); });
  step('Старые уведомления', trimNotifications);
  step('Обзор заявок', () => { if (String(readMeta().rev) !== prop('OVERVIEW_REV')) refreshOverview(); });
}

function trimNotifications() {
  const sh = sheetOf('notifications');
  if (sh.getLastRow() < 4000) return;
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try { sh.deleteRows(2, 2000); SpreadsheetApp.flush(); } finally { lock.releaseLock(); }
}

// Лист «Обзор заявок»: те же заявки с именами и датами, удобно читать и печатать. Правки в нём не сохраняются.
function refreshOverview() {
  const meta = readMeta();
  const s = new CRM.Store(loadTable, meta);
  const tz = getBook().getSpreadsheetTimeZone();
  const rows = CRM.exportRows(s, { id: 0, role: 'admin' }, {}, (iso) => Utilities.formatDate(new Date(iso), tz, 'dd.MM.yyyy HH:mm'))
    .map((r) => r.map((v) => encode('s', v)));
  const ss = getBook();
  const sh = ss.getSheetByName(OVERVIEW_SHEET) || ss.insertSheet(OVERVIEW_SHEET, 0);
  sh.clearContents();
  const missing = rows.length - sh.getMaxRows();
  if (missing > 0) sh.insertRowsAfter(sh.getMaxRows(), missing + 100);
  const wide = rows[0].length - sh.getMaxColumns();
  if (wide > 0) sh.insertColumnsAfter(sh.getMaxColumns(), wide);
  sh.getRange(1, 1, rows.length, rows[0].length).setNumberFormat('@').setValues(rows);
  sh.getRange(1, 1, 1, rows[0].length).setFontWeight('bold');
  sh.setFrozenRows(1);
  props().setProperty('OVERVIEW_REV', String(meta.rev));
}
