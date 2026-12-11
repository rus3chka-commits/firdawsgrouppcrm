// Звонки: исходящий callback из карточки, события провайдера, журнал, форма после звонка.
const { db, insert } = require('../db');
const { publish } = require('../lib/bus');
const { normalizePhone } = require('../lib/phone');
const config = require('../config');
const { getSetting, setSetting } = require('../lib/settings');
const { now, HttpError, str } = require('../lib/util');
const { getTelephony } = require('../providers/telephony');
const { addEvent } = require('./timeline');
const { notify } = require('./notify');
const leads = require('./leads');
const crm = require('./crm');
const recordings = require('./recordings');

// Сколько минут после нажатия «Позвонить» событие провайдера сопоставляется с этим звонком
const MATCH_WINDOW_MIN = 15;

// Номера компании (SIM-карты). Пока админ их не сохранил — из COMPANY_PHONE через запятую.
async function getPhoneLines() {
  const saved = await getSetting('phone_lines');
  if (Array.isArray(saved)) return saved;
  return String(config.telephony.companyPhone || '').split(',').map(normalizePhone).filter(Boolean).map((phone) => ({ phone, label: '' }));
}

async function savePhoneLines(list) {
  if (!Array.isArray(list) || list.length > 10) throw new HttpError(400, 'Нужен список номеров (не больше 10)');
  const lines = [];
  for (const l of list) {
    const phone = normalizePhone(l && l.phone);
    if (!phone) throw new HttpError(400, `Некорректный номер: ${(l && l.phone) || ''}`);
    if (!lines.some((x) => x.phone === phone)) lines.push({ phone, label: str(l.label, 40) || '' });
  }
  return setSetting('phone_lines', lines);
}

async function checkLine(line) {
  if (!line) return null;
  const phone = normalizePhone(line);
  if (!phone || !(await getPhoneLines()).some((l) => l.phone === phone)) throw new HttpError(400, 'Такого номера компании нет в настройках');
  return phone;
}

async function startCall(user, { clientId, dealId, phone, line }) {
  const provider = getTelephony();
  const me = await db('users').where({ id: user.id }).first();
  if (!provider.isManual && !provider.dialsFromDevice && !me.phone && !me.sip) throw new HttpError(400, 'Укажите свой телефон в профиле — на него придёт звонок, а потом вас соединят с клиентом');
  const clientPhone = normalizePhone(phone);
  if (!clientPhone) throw new HttpError(400, 'У клиента нет корректного номера');
  const owns = await db('client_phones').where({ client_id: clientId, phone: clientPhone }).first();
  if (!owns) throw new HttpError(400, 'Этот номер не принадлежит клиенту');
  let result;
  try { result = await provider.makeCall({ manager: { phone: me.phone, sip: me.sip }, clientPhone }); }
  catch (e) { throw new HttpError(502, e.message); }
  const t = now();
  const row = {
    provider: provider.name, provider_call_id: result.providerCallId || null, client_id: clientId, deal_id: dealId || null,
    user_id: user.id, direction: 'out', channel: 'phone', client_phone: clientPhone, status: 'initiated', duration: 0,
    line: await checkLine(line), started_at: t, created_at: t
  };
  row.id = await insert('calls', row);
  publish('client.changed', { clientId });
  return { ...row, dial: result.dial || null };
}

// Ручной режим: менеджер отмечает, чем закончился звонок, который он набрал со своего телефона
async function finishManual(user, callId, { status, duration, line }) {
  const call = await db('calls').where({ id: Number(callId) }).first();
  if (!call || call.provider !== 'manual') throw new HttpError(404, 'Звонок не найден');
  if (call.user_id !== user.id) throw new HttpError(403, 'Это звонок другого сотрудника');
  if (call.status !== 'initiated') throw new HttpError(409, 'Итог звонка уже отмечен');
  const lineChecked = await checkLine(line);
  if (lineChecked) await db('calls').where({ id: call.id }).update({ line: lineChecked });
  await processEvents([{
    type: 'ended', direction: 'out', providerCallId: call.provider_call_id, clientPhone: call.client_phone, userId: user.id,
    status: status === 'answered' ? 'answered' : 'missed', duration: manualDuration(status, duration)
  }]);
  return db('calls').where({ id: call.id }).first();
}

// Ручной режим: входящий на SIM-карту компании. Новый номер → заявка, известный → в карточку клиента.
async function logIncoming(user, { phone, status, duration, line }) {
  if (!getTelephony().isManual) throw new HttpError(400, 'Входящие записываются вручную только в режиме звонков с SIM-карт');
  const clientPhone = normalizePhone(phone);
  if (!clientPhone) throw new HttpError(400, 'Некорректный номер клиента');
  const lineChecked = await checkLine(line);
  const providerCallId = 'manual-in-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  await processEvents([{
    type: 'ended', direction: 'in', providerCallId, clientPhone, userId: user.id, line: lineChecked,
    status: status === 'answered' ? 'answered' : 'missed', duration: manualDuration(status, duration)
  }]);
  return db('calls').where({ provider_call_id: providerCallId }).first();
}

// Длительность в ручном режиме — со слов менеджера, в минутах
function manualDuration(status, minutes) {
  if (status !== 'answered') return 0;
  const m = Number(minutes);
  return Number.isFinite(m) && m > 0 ? Math.min(Math.round(m * 60), 6 * 3600) : 0;
}

// Входящий начался: если включено закрепление, ведём звонок к менеджеру клиента
async function routeIncoming(evt) {
  const settings = await getSetting('distribution');
  if (settings.mode !== 'sticky') return null;
  const client = await crm.findClientByPhone(evt.clientPhone);
  if (!client || !client.owner_id) return null;
  const owner = await db('users').where({ id: client.owner_id, active: true, online: true }).first();
  return owner && owner.sip ? { redirectSip: owner.sip } : null;
}

// АТС спрашивает, кто звонит: имя клиента для экрана телефона и его менеджер (логин в АТС) для перевода звонка
async function contactInfo(evt) {
  const client = await crm.findClientByPhone(evt.clientPhone);
  if (!client) return { contact: {} };
  const owner = client.owner_id ? await db('users').where({ id: client.owner_id, active: true }).first('sip') : null;
  return { contact: { contact_name: client.name, ...(owner && owner.sip ? { responsible: owner.sip } : {}) } };
}

async function findCallForEvent(evt, phone) {
  if (evt.providerCallId) {
    const byId = await db('calls').where({ provider_call_id: String(evt.providerCallId) }).first();
    if (byId) return byId;
  }
  // Callback-звонок Zadarma или набор с SIP-телефона (АТС): id приходит только в уведомлении — ищем недавний «initiated» на этот номер
  if (evt.direction === 'out' && phone) {
    const since = new Date(Date.now() - MATCH_WINDOW_MIN * 60000).toISOString();
    return db('calls').where({ client_phone: phone, direction: 'out', status: 'initiated' }).where('created_at', '>=', since).orderBy('id', 'desc').first();
  }
  return null;
}

async function handleEnded(evt) {
  const phone = normalizePhone(evt.clientPhone);
  const manager = evt.userId ? await db('users').where({ id: evt.userId }).first()
    : evt.managerSip || evt.managerAlt ? await db('users').whereIn('sip', [evt.managerSip, evt.managerAlt].filter(Boolean).map(String)).first() : null;
  let call = await findCallForEvent(evt, phone);
  const status = ['answered', 'missed', 'busy', 'failed'].includes(evt.status) ? evt.status : 'failed';
  const duration = Math.max(0, Number(evt.duration) || 0);
  const ended = now();
  const startedAt = new Date(Date.now() - duration * 1000).toISOString();

  let clientId = call ? call.client_id : null;
  let dealId = call ? call.deal_id : null;
  let userId = (call && call.user_id) || (manager && manager.id) || null;

  if (!clientId && evt.direction === 'in' && phone) {
    // Входящий: новый клиент → заявка; известный → в его карточку
    const answeredBy = status === 'answered' && manager ? manager.id : null;
    const r = await leads.intake({ channel: 'call', phone, assignTo: answeredBy });
    clientId = r.clientId;
    dealId = r.dealId;
    if (!userId) userId = r.ownerId || null;
  } else if (!clientId && phone) {
    const c = await crm.findClientByPhone(phone);
    if (c) {
      clientId = c.id;
      const d = await leads.openDeal(c.id);
      dealId = d ? d.id : null;
    }
  }

  const patch = {
    provider_call_id: evt.providerCallId ? String(evt.providerCallId) : call && call.provider_call_id,
    client_id: clientId, deal_id: dealId, user_id: userId, status, duration,
    // Уже сохранённый в CRM файл записи не меняем на ссылку
    recording_ref: (call && recordings.filePath(call.recording_ref) ? call.recording_ref : evt.recordingRef || (call && call.recording_ref)) || null, started_at: (call && call.started_at) || startedAt, ended_at: ended
  };
  if (call) await db('calls').where({ id: call.id }).update(patch);
  else {
    patch.id = await insert('calls', {
      ...patch, provider: getTelephony().name, direction: evt.direction === 'in' ? 'in' : 'out', channel: 'phone', client_phone: phone, line: evt.line || null, created_at: ended
    });
  }
  call = await db('calls').where({ id: call ? call.id : patch.id }).first();
  recordings.downloadLater(call.id, call.recording_ref);

  if (status === 'answered' && dealId) await leads.markFirstResponse(dealId);

  // Пропущенный входящий: задача «перезвонить» ответственному
  if (call.direction === 'in' && status !== 'answered' && clientId) {
    const deal = dealId ? await db('deals').where({ id: dealId }).first() : null;
    const ownerId = deal ? deal.owner_id : null;
    const due = now();
    await insert('tasks', { client_id: clientId, deal_id: dealId, user_id: ownerId, title: 'Перезвонить: пропущенный звонок', due_at: due, created_at: due });
    publish('task.changed', { task: { id: 0, user_id: ownerId } });
    const client = await db('clients').where({ id: clientId }).first('name');
    if (ownerId) {
      await notify([ownerId], { type: 'call.missed', title: 'Пропущенный звонок', body: `${client.name} · перезвоните`, link: { clientId, dealId } });
    }
  }

  // Форма «итог звонка» — менеджеру, который разговаривал или звонил
  if (userId && (call.direction === 'out' || status === 'answered')) {
    const client = clientId ? await db('clients').where({ id: clientId }).first('name') : null;
    publish('user.event', { userId, event: 'after_call', data: { call_id: call.id, client_id: clientId, deal_id: dealId, client_name: client ? client.name : phone, status, duration } });
  }

  if (clientId) publish('client.changed', { clientId });
  publish('call.completed', {
    call_id: call.id, client_id: clientId, deal_id: dealId, user_id: userId, direction: call.direction, status, duration, has_recording: !!call.recording_ref
  });
  return call;
}

async function handleRecording(evt) {
  if (!evt.providerCallId) return;
  const call = await db('calls').where({ provider_call_id: String(evt.providerCallId) }).first();
  if (!call) return;
  if (recordings.filePath(call.recording_ref)) return;
  await db('calls').where({ id: call.id }).update({ recording_ref: evt.recordingRef });
  recordings.downloadLater(call.id, evt.recordingRef);
  if (call.client_id) publish('client.changed', { clientId: call.client_id });
}

// Обработка пачки нормализованных событий. Возвращает маршрут для входящего (если есть).
async function processEvents(events, { dedupPrefix } = {}) {
  let routing = null;
  for (const evt of events) {
    // Повторная доставка того же события не должна плодить звонки
    if (dedupPrefix && evt.providerCallId && evt.type !== 'incoming') {
      const key = `${dedupPrefix}:${evt.type}:${evt.providerCallId}`.slice(0, 190);
      const dup = await db('inbound_dedup').where({ key }).first();
      if (dup) continue;
      await db('inbound_dedup').insert({ key, created_at: now() });
    }
    if (evt.type === 'incoming') routing = (await routeIncoming(evt)) || routing;
    else if (evt.type === 'contact') routing = await contactInfo(evt);
    else if (evt.type === 'ended') await handleEnded(evt);
    else if (evt.type === 'recording') await handleRecording(evt);
  }
  return routing;
}

// Mock-провайдер завершает «звонок» сам — через тот же обработчик
const provider = getTelephony();
if (provider.name === 'mock') provider.onEvent = (evt) => processEvents([evt]);

const RESULTS = ['Дозвонился, договорились', 'Дозвонился, думает', 'Перезвонить позже', 'Не дозвонился', 'Не интересно', 'Другое'];

async function saveResult(user, callId, body) {
  const call = await db('calls').where({ id: callId }).first();
  if (!call) throw new HttpError(404, 'Звонок не найден');
  if (call.user_id !== user.id && user.role === 'manager') throw new HttpError(403, 'Это звонок другого менеджера');
  const result = str(body.result, 64);
  await db('calls').where({ id: callId }).update({ result: result || null, comment: str(body.comment, 2000) || null });
  const deal = call.deal_id ? await db('deals').where({ id: call.deal_id }).first() : null;
  const canEditDeal = deal && (user.role !== 'manager' || deal.owner_id === user.id);
  if (body.stage_id && canEditDeal && Number(body.stage_id) !== deal.stage_id) await crm.setStage(deal.id, Number(body.stage_id), user);
  if (body.task && body.task.title && body.task.due_at && call.client_id) {
    const due = new Date(body.task.due_at);
    if (!isNaN(due)) {
      const t = now();
      await insert('tasks', { client_id: call.client_id, deal_id: call.deal_id, user_id: user.id, title: str(body.task.title, 300), due_at: due.toISOString(), created_by: user.id, created_at: t });
      await addEvent({ clientId: call.client_id, dealId: call.deal_id, type: 'task', userId: user.id, payload: { action: 'created', title: str(body.task.title, 300), due_at: due.toISOString() } });
      publish('task.changed', { task: { id: 0, user_id: user.id } });
    }
  }
  if (deal) await crm.dealChanged(deal.id);
  if (call.client_id) publish('client.changed', { clientId: call.client_id });
  return db('calls').where({ id: callId }).first();
}

module.exports = { startCall, finishManual, logIncoming, getPhoneLines, savePhoneLines, processEvents, saveResult, RESULTS };
