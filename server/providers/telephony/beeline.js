// Облачная АТС Билайн Кыргызстан (vats.beeline.kg), TELEPHONY_PROVIDER=beeline.
// Протокол — «REST API Облачной АТС» (wiki.ats.beeline.kg/rest_api, документ crm_rest_api.pdf).
//
// АТС → CRM: POST на {PUBLIC_URL}/api/webhooks/telephony, форма, в теле crm_token (BEELINE_CRM_TOKEN):
//   cmd=history  — звонок завершён: type in|out, status Success|Missed|Cancel|Busy|NotAvailable|NotAllowed|NotFound,
//                  user (логин сотрудника АТС), ext, phone, duration, callid, link (ссылка на запись)
//   cmd=event    — INCOMING / ACCEPTED / COMPLETED / CANCELLED / OUTGOING / TRANSFERRED (для всплывающих карточек)
//   cmd=contact  — входящий звонок: ответ {contact_name, responsible} — имя клиента и логин его менеджера
// CRM → АТС: POST на адрес из веб-кабинета (BEELINE_API_URL, вида https://<домен>/sys/crm_api.wcgp), token (BEELINE_API_TOKEN):
//   cmd=makeCall (user, phone) — АТС звонит менеджеру, потом соединяет с клиентом; cmd=accounts — список сотрудников
// Новый кабинет (адрес вида https://<домен>/crmapi/v1): заголовок X-API-KEY, POST /makecall {user, phone}, GET /users
const crypto = require('crypto');
const { TelephonyProvider } = require('./base');

// Сетевая ошибка (DNS, firewall, TLS) — с понятной причиной вместо «fetch failed»
async function pbxFetch(fetchImpl, url, opts) {
  try {
    return await fetchImpl(url, opts);
  } catch (e) {
    const c = e && e.cause;
    const why = (c && (c.code || c.message)) || (e && e.message) || 'нет связи';
    let host = url;
    try { host = new URL(url).host; } catch (x) { /* адрес как есть */ }
    throw new Error(`АТС Билайн недоступна с сервера CRM (${host}: ${why}). Проверьте BEELINE_API_URL и что Билайн не ограничивает доступ по IP`);
  }
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y);
}

const STATUS = { success: 'answered', missed: 'missed', cancel: 'missed', busy: 'busy' };
const json = (status, obj) => ({ reply: { status, type: 'application/json', body: JSON.stringify(obj) } });

class BeelineProvider extends TelephonyProvider {
  constructor({ apiUrl, apiToken, crmToken, fetchImpl } = {}) {
    super();
    this.apiUrl = apiUrl;
    this.apiToken = apiToken;
    this.crmToken = crmToken;
    this.fetch = fetchImpl || fetch;
  }

  get name() { return 'beeline'; }
  isConfigured() { return !!(this.apiUrl && this.apiToken && this.crmToken); }

  async request(params) {
    if (!this.apiUrl || !this.apiToken) throw new Error('АТС Билайн не настроена: укажите BEELINE_API_URL и BEELINE_API_TOKEN в .env');
    const res = await pbxFetch(this.fetch, this.apiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ ...params, token: this.apiToken }).toString()
    });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch (e) { data = null; }
    if (!res.ok) throw new Error('АТС Билайн: ' + ((data && data.error) || `ошибка ${res.status}`));
    return { data, text };
  }

  // Новый кабинет АТС даёт адрес вида https://<домен>/crmapi/v1: REST, ключ в заголовке X-API-KEY, тело JSON
  get isV1() { return /\/crmapi\/v\d+\/?$/i.test(this.apiUrl || ''); }

  async requestV1(method, path, body) {
    if (!this.apiUrl || !this.apiToken) throw new Error('АТС Билайн не настроена: укажите BEELINE_API_URL и BEELINE_API_TOKEN в .env');
    const res = await pbxFetch(this.fetch, this.apiUrl.replace(/\/+$/, '') + path, {
      method,
      headers: { 'X-API-KEY': this.apiToken, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch (e) { data = null; }
    if (!res.ok) {
      // message бывает строкой ("Invalid token") или объектом ({msg, typeError})
      const m = data && (data.message || data.error);
      throw new Error('АТС Билайн: ' + ((m && typeof m === 'object' ? m.msg || JSON.stringify(m) : m) || `ошибка ${res.status}`));
    }
    return { data, text };
  }

  async makeCall({ manager, clientPhone }) {
    // user — логин, внутренний или прямой номер сотрудника в АТС (поле «Внутренний номер АТС» в CRM)
    if (!manager.sip) throw new Error('Укажите в «Сотрудниках» свой логин или внутренний номер в АТС Билайн');
    const phone = clientPhone.replace(/\D/g, '');
    const { data, text } = this.isV1
      ? await this.requestV1('POST', '/makecall', { user: manager.sip, phone })
      : await this.request({ cmd: 'makeCall', user: manager.sip, phone });
    const id = data && typeof data === 'object' ? data.uuid || data.callid || data.callId || data.id : String(text || '').trim();
    return { providerCallId: id ? String(id).slice(0, 120) : null };
  }

  // Сотрудники АТС — чтобы сопоставить их с сотрудниками CRM
  async listAccounts() {
    const { data } = this.isV1 ? await this.requestV1('GET', '/users') : await this.request({ cmd: 'accounts' });
    const list = Array.isArray(data) ? data : (data && Array.isArray(data.users) ? data.users : (data && Array.isArray(data.items) ? data.items : []));
    return list.map((a) => {
      const login = a.login || a.name || a.user || null;
      return { login, name: a.realName || a.real_name || a.fullName || a.name || login, ext: a.ext || a.extension || null, telnum: a.telnum || a.phone || null };
    });
  }

  parseWebhook(req) {
    const b = { ...(req.query || {}), ...(req.body || {}) };
    if (!this.crmToken || !safeEqual(b.crm_token, this.crmToken)) return json(401, { error: 'Invalid token' });
    const cmd = String(b.cmd || '').toLowerCase();
    const callid = b.callid ? String(b.callid) : null;
    const manager = { managerSip: b.ext ? String(b.ext) : (b.user ? String(b.user) : null), managerAlt: b.user ? String(b.user) : null };
    if (cmd === 'history') {
      if (!b.phone || !b.type) return json(400, { error: 'Invalid parameters' });
      const link = /^https?:\/\//i.test(String(b.link || '')) ? String(b.link) : null;
      return {
        events: [{
          type: 'ended', providerCallId: callid, direction: String(b.type).toLowerCase() === 'out' ? 'out' : 'in', clientPhone: String(b.phone),
          ...manager, duration: Math.max(0, Math.round(Number(b.duration) || 0)),
          status: STATUS[String(b.status || '').toLowerCase()] || 'failed', recordingRef: link
        }]
      };
    }
    if (cmd === 'contact') return { events: [{ type: 'contact', providerCallId: callid, clientPhone: String(b.phone || '') }] };
    if (cmd === 'event') {
      const t = String(b.type || '').toUpperCase();
      if (t === 'INCOMING') return { events: [{ type: 'incoming', providerCallId: callid, clientPhone: String(b.phone || ''), ...manager }] };
      return { events: [] };
    }
    return json(400, { error: 'Invalid parameters' });
  }

  webhookResponse(res, routing) {
    if (routing && routing.contact) return res.json(routing.contact);
    res.json({});
  }

  async getRecordingUrl(recordingRef) {
    return /^https?:\/\//i.test(recordingRef || '') ? recordingRef : null;
  }
}

module.exports = { BeelineProvider };
