// Звонки с SIM-карт компании без АТС (TELEPHONY_PROVIDER=manual).
// «Позвонить» открывает набор номера на телефоне менеджера (tel:), итог звонка менеджер отмечает в CRM.
// Входящие на SIM-карты менеджер записывает сам кнопкой «Входящий звонок». Webhook у этого режима нет.
const crypto = require('crypto');
const { TelephonyProvider } = require('./base');

class ManualProvider extends TelephonyProvider {
  get name() { return 'manual'; }
  get isManual() { return true; }
  isConfigured() { return true; }

  async makeCall({ clientPhone }) {
    return { providerCallId: 'manual-' + crypto.randomBytes(6).toString('hex'), dial: 'tel:' + clientPhone };
  }

  parseWebhook() { return { invalid: true }; }
}

module.exports = { ManualProvider };
