// Универсальное подключение АТС (TELEPHONY_PROVIDER=pbx): Asterisk / FreePBX / Issabel, Yeastar, Grandstream UCM,
// облачные АТС (OnlinePBX, Mango, Sipuni, Binotel, Билайн и др.) — любая, которая умеет отправлять HTTP-запрос
// по событиям звонка. АТС записывает разговор, CRM получает событие и запись и кладёт их в карточку клиента.
//
// Адрес: POST {PUBLIC_URL}/api/webhooks/telephony  (JSON, форма или GET-параметры)
// Ключ:  заголовок X-Api-Key: <PBX_WEBHOOK_SECRET>, или Authorization: Bearer <ключ>, или ?key=<ключ>
//
// Поля (у разных АТС называются по-разному, поэтому понимаем синонимы):
//   event         start | end | record          (если нет — end, а при одной ссылке на запись — record)
//   call_id       уникальный id звонка в АТС    (callid, uniqueid, linkedid, pbx_call_id)
//   direction     in | out                      (incoming/inbound, outgoing/outbound)
//   phone         номер клиента                 (client_phone, caller, callerid; или from/to по направлению)
//   extension     внутренний номер менеджера    (ext, internal, agent, sip)
//   duration      секунды разговора             (billsec, talk_time)
//   status        answered | missed | busy | failed   (ANSWERED, NO ANSWER, BUSY, CANCEL — как в Asterisk)
//   recording_url ссылка на запись              (record_url, recording, record_link)
//
// Саму запись АТС может и загрузить файлом: POST /api/webhooks/telephony/recording?call_id=…  (тело — аудиофайл).
const crypto = require('crypto');
const { TelephonyProvider } = require('./base');

const pickField = (b, names) => {
  for (const n of names) if (b[n] !== undefined && b[n] !== null && String(b[n]).trim() !== '') return String(b[n]).trim();
  return '';
};

function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y);
}

function mapStatus(s, duration) {
  const v = String(s || '').toLowerCase().replace(/[\s_-]+/g, '');
  if (['answered', 'answer', 'success', 'completed', 'talk', 'connected', 'ok'].includes(v)) return 'answered';
  if (v === 'busy') return 'busy';
  if (['noanswer', 'missed', 'cancel', 'canceled', 'cancelled', 'notanswered', 'abandoned', 'noanswered'].includes(v)) return 'missed';
  if (!v) return duration > 0 ? 'answered' : 'missed';
  return 'failed';
}

function mapDirection(d) {
  const v = String(d || '').toLowerCase();
  if (['in', 'incoming', 'inbound', 'input'].includes(v)) return 'in';
  if (['out', 'outgoing', 'outbound', 'output', 'callback'].includes(v)) return 'out';
  return '';
}

function mapEvent(e) {
  const v = String(e || '').toLowerCase().replace(/[\s-]+/g, '_');
  if (['start', 'incoming', 'ringing', 'ring', 'call_start', 'new', 'dial_in'].includes(v)) return 'incoming';
  if (['end', 'hangup', 'call_end', 'completed', 'finish', 'finished', 'summary', 'history'].includes(v)) return 'ended';
  if (['record', 'recording', 'record_ready', 'recording_ready', 'record_done'].includes(v)) return 'recording';
  return '';
}

// Внутренние номера короткие (до 6 цифр), внешние — длиннее
const isExtension = (s) => { const d = String(s || '').replace(/\D/g, ''); return d.length >= 2 && d.length <= 6; };

// Разбор одного события АТС в нормализованное (см. base.js)
function normalizeEvent(b) {
  const callId = pickField(b, ['call_id', 'callid', 'pbx_call_id', 'uniqueid', 'linkedid', 'call_uuid', 'uuid']) || null;
  const from = pickField(b, ['from', 'src', 'caller_number']);
  const to = pickField(b, ['to', 'dst', 'destination', 'called_number']);
  let direction = mapDirection(pickField(b, ['direction', 'type', 'call_type']));
  if (!direction && from) direction = isExtension(from) ? 'out' : 'in';
  let extension = pickField(b, ['extension', 'ext', 'internal', 'agent', 'sip', 'manager', 'user']);
  let phone = pickField(b, ['phone', 'client_phone', 'client', 'caller', 'callerid', 'caller_id', 'customer']);
  if (!phone) phone = direction === 'out' ? to : from;
  if (!extension) extension = direction === 'out' ? (isExtension(from) ? from : '') : (isExtension(to) ? to : '');
  const duration = Math.max(0, Math.round(Number(pickField(b, ['duration', 'billsec', 'talk_time', 'talk_duration', 'conversation_duration'])) || 0));
  // Берём только ссылку: у некоторых АТС record=1 — просто флаг «запись включена»
  const recRaw = pickField(b, ['recording_url', 'record_url', 'recording', 'record_link', 'record', 'link']);
  const recordingUrl = /^https?:\/\//i.test(recRaw) ? recRaw : '';
  let type = mapEvent(pickField(b, ['event', 'event_type', 'cmd', 'action']));
  if (!type) type = recordingUrl && !pickField(b, ['status', 'disposition']) && !duration ? 'recording' : 'ended';

  if (type === 'incoming') return direction === 'out' ? null : { type, providerCallId: callId, clientPhone: phone };
  if (type === 'recording') return recordingUrl && callId ? { type, providerCallId: callId, recordingRef: recordingUrl } : null;
  return {
    type: 'ended', providerCallId: callId, direction: direction || 'in', clientPhone: phone, managerSip: extension || null,
    duration, status: mapStatus(pickField(b, ['status', 'disposition', 'result', 'call_status']), duration), recordingRef: recordingUrl || null
  };
}

class PbxProvider extends TelephonyProvider {
  constructor({ secret, callbackUrl, fetchImpl } = {}) {
    super();
    this.secret = secret;
    this.callbackUrl = callbackUrl;
    this.fetch = fetchImpl || fetch;
  }

  get name() { return 'pbx'; }
  isConfigured() { return !!this.secret; }

  // Без адреса callback менеджер звонит сам с SIP-телефона (софтфона), а АТС присылает итог и запись
  get dialsFromDevice() { return !this.callbackUrl; }

  checkKey(req) {
    const auth = String(req.get('Authorization') || '');
    const given = req.get('X-Api-Key') || (auth.startsWith('Bearer ') ? auth.slice(7) : '') || (req.query && req.query.key);
    return !!this.secret && safeEqual(given, this.secret);
  }

  async makeCall({ manager, clientPhone }) {
    if (!this.callbackUrl) {
      return { providerCallId: null, dial: 'tel:' + clientPhone };
    }
    // Callback через АТС: она звонит на внутренний номер менеджера, после ответа набирает клиента
    const extension = manager.sip || String(manager.phone || '').replace(/\D/g, '');
    if (!extension) throw new Error('У менеджера не указан внутренний номер АТС');
    const res = await this.fetch(this.callbackUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Api-Key': this.secret || '' },
      body: JSON.stringify({ extension, phone: clientPhone, manager_phone: manager.phone || null })
    });
    if (!res.ok) throw new Error(`АТС не приняла звонок (${res.status})`);
    const data = await res.json().catch(() => ({}));
    return { providerCallId: data.call_id || data.callid || data.uniqueid || null };
  }

  parseWebhook(req) {
    if (!this.checkKey(req)) return { invalid: true };
    const src = req.method === 'GET' ? req.query : { ...(req.query || {}), ...(req.body || {}) };
    delete src.key;
    // Одни АТС шлют события пачкой, другие — по одному
    const list = Array.isArray(src.events) ? src.events : Array.isArray(req.body) ? req.body : [src];
    return { events: list.map((b) => normalizeEvent(b || {})).filter(Boolean) };
  }

  // На событие start можно ответить, на какой внутренний номер вести звонок (правило «закрепление»).
  // ?format=text — ответ одной строкой с номером: удобно для CURL() в диалплане Asterisk.
  webhookResponse(res, routing) {
    const sip = routing && routing.redirectSip ? String(routing.redirectSip) : '';
    if (res.req && res.req.query && res.req.query.format === 'text') return res.type('text/plain').send(sip);
    res.json(sip ? { ok: true, redirect: sip } : { ok: true });
  }

  // Ссылка из АТС (если CRM ещё не скачала запись к себе)
  async getRecordingUrl(recordingRef) {
    return /^https?:\/\//i.test(recordingRef || '') ? recordingRef : null;
  }
}

module.exports = { PbxProvider, normalizeEvent, mapStatus };
