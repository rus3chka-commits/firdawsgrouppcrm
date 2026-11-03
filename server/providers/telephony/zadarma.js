// Адаптер Zadarma (открытое API: https://zadarma.com/ru/support/api/).
// Ключи: ZADARMA_API_KEY и ZADARMA_API_SECRET в .env.
const crypto = require('crypto');
const { TelephonyProvider } = require('./base');

const API = 'https://api.zadarma.com';

// Zadarma подписывает так: base64( hex( HMAC-SHA1(строка, secret) ) )
function zSign(str, secret) {
  return Buffer.from(crypto.createHmac('sha1', secret).update(str).digest('hex')).toString('base64');
}

// Как http_build_query в PHP: ключи по алфавиту, пробел → «+»
function buildQuery(params) {
  return Object.keys(params).sort()
    .map((k) => encodeURIComponent(k) + '=' + encodeURIComponent(params[k]).replace(/%20/g, '+'))
    .join('&');
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// Итог звонка Zadarma → наш статус
function mapDisposition(d) {
  if (d === 'answered') return 'answered';
  if (d === 'busy') return 'busy';
  if (d === 'cancel' || d === 'no answer') return 'missed';
  return 'failed';
}

// Какие поля участвуют в подписи каждого уведомления АТС
const SIGNED_FIELDS = {
  NOTIFY_START: ['caller_id', 'called_did', 'call_start'],
  NOTIFY_INTERNAL: ['caller_id', 'called_did', 'call_start'],
  NOTIFY_ANSWER: ['caller_id', 'destination', 'call_start'],
  NOTIFY_END: ['caller_id', 'called_did', 'call_start'],
  NOTIFY_OUT_START: ['internal', 'destination', 'call_start'],
  NOTIFY_OUT_END: ['internal', 'destination', 'call_start'],
  NOTIFY_RECORD: ['pbx_call_id', 'call_id_with_rec']
};

class ZadarmaProvider extends TelephonyProvider {
  constructor({ key, secret, fetchImpl } = {}) {
    super();
    this.key = key;
    this.secret = secret;
    this.fetch = fetchImpl || fetch;
  }

  get name() { return 'zadarma'; }
  isConfigured() { return !!(this.key && this.secret); }

  async request(method, params = {}) {
    if (!this.isConfigured()) throw new Error('Zadarma не настроена: добавьте ZADARMA_API_KEY и ZADARMA_API_SECRET в .env');
    const query = buildQuery(params);
    const md5 = crypto.createHash('md5').update(query).digest('hex');
    const sign = zSign(method + query + md5, this.secret);
    const res = await this.fetch(API + method + (query ? '?' + query : ''), { headers: { Authorization: `${this.key}:${sign}` } });
    const data = await res.json().catch(() => ({}));
    if (data.status !== 'success') throw new Error('Zadarma: ' + (data.message || `ошибка ${res.status}`));
    return data;
  }

  async makeCall({ manager, clientPhone }) {
    // from — кому звоним первым (внутренний номер АТС или телефон менеджера), to — клиент
    const from = manager.sip || String(manager.phone || '').replace(/\D/g, '');
    if (!from) throw new Error('У менеджера не указан телефон или внутренний номер для звонков');
    await this.request('/v1/request/callback/', { from, to: clientPhone.replace(/\D/g, ''), predicted: 'predicted' });
    // pbx_call_id Zadarma присылает потом в уведомлении — звонок сопоставим по номеру
    return { providerCallId: null };
  }

  parseWebhook(req) {
    // Проверка адреса при подключении уведомлений в кабинете Zadarma
    const echo = req.query && req.query.zd_echo;
    if (echo) return { reply: { status: 200, type: 'text/plain', body: String(echo).replace(/[^\w.-]/g, '').slice(0, 200) } };
    const b = req.body || {};
    const fields = SIGNED_FIELDS[b.event];
    if (!fields) return { events: [] };
    const expected = zSign(fields.map((f) => b[f] || '').join(''), this.secret || '');
    if (!this.secret || !safeEqual(req.get('Signature'), expected)) return { invalid: true };

    const duration = Number(b.duration) || 0;
    const rec = b.is_recorded === '1' && b.call_id_with_rec ? b.call_id_with_rec : null;
    switch (b.event) {
      case 'NOTIFY_START':
        return { events: [{ type: 'incoming', providerCallId: b.pbx_call_id, clientPhone: b.caller_id }] };
      case 'NOTIFY_END':
        return { events: [{ type: 'ended', direction: 'in', providerCallId: b.pbx_call_id, clientPhone: b.caller_id, managerSip: b.internal || null, duration, status: mapDisposition(b.disposition), recordingRef: rec }] };
      case 'NOTIFY_OUT_END':
        return { events: [{ type: 'ended', direction: 'out', providerCallId: b.pbx_call_id, clientPhone: b.destination, managerSip: b.internal || null, duration, status: mapDisposition(b.disposition), recordingRef: rec }] };
      case 'NOTIFY_RECORD':
        return { events: [{ type: 'recording', providerCallId: b.pbx_call_id, recordingRef: b.call_id_with_rec }] };
      default:
        return { events: [] };
    }
  }

  // На NOTIFY_START можно ответить, куда направить звонок (внутренний номер менеджера)
  webhookResponse(res, routing) {
    if (routing && routing.redirectSip) return res.json({ redirect: String(routing.redirectSip) });
    res.json({ ok: true });
  }

  async getRecordingUrl(recordingRef) {
    if (!recordingRef) return null;
    const data = await this.request('/v1/pbx/record/request/', { call_id: recordingRef, lifetime: 3600 });
    return data.link || (Array.isArray(data.links) && data.links[0]) || null;
  }
}

module.exports = { ZadarmaProvider, zSign, buildQuery, mapDisposition };
