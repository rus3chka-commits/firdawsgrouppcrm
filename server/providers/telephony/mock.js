// Имитация телефонии для разработки и тестов (TELEPHONY_PROVIDER=mock).
// «Позвонить» через несколько секунд завершает звонок как отвеченный, чтобы проверить форму после звонка.
// Webhook принимает уже нормализованные события: { events: [...] } — только вне production.
const crypto = require('crypto');
const config = require('../../config');
const { TelephonyProvider } = require('./base');

class MockProvider extends TelephonyProvider {
  constructor() {
    super();
    this.onEvent = null; // сервис звонков подставляет обработчик
    this.autoCompleteMs = config.isTest ? 0 : 4000;
  }

  get name() { return 'mock'; }
  isConfigured() { return true; }

  async makeCall({ manager, clientPhone }) {
    const providerCallId = 'mock-' + crypto.randomBytes(6).toString('hex');
    if (this.autoCompleteMs && this.onEvent) {
      setTimeout(() => {
        this.onEvent({
          type: 'ended', direction: 'out', providerCallId, clientPhone, managerSip: manager.sip || null,
          duration: 30 + Math.floor(Math.random() * 120), status: 'answered', recordingRef: null
        }).catch((e) => console.error('mock-звонок:', e));
      }, this.autoCompleteMs).unref();
    }
    return { providerCallId };
  }

  parseWebhook(req) {
    if (config.isProd) return { invalid: true };
    const events = Array.isArray(req.body && req.body.events) ? req.body.events : [];
    return { events };
  }

  webhookResponse(res, routing) {
    res.json(routing && routing.redirectSip ? { redirect: routing.redirectSip } : { ok: true });
  }

  async getRecordingUrl() { return null; }
}

module.exports = { MockProvider };
