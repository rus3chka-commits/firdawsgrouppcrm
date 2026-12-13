// Выбор адаптера телефонии по TELEPHONY_PROVIDER (.env или «Настройки → Каналы» в CRM).
// pbx — любая АТС с HTTP-уведомлениями (см. pbx.js). Новый оператор (MegaCom, O!) добавляется сюда отдельным файлом с тем же интерфейсом (см. base.js).
const config = require('../../config');
const { ZadarmaProvider } = require('./zadarma');
const { MockProvider } = require('./mock');
const { ManualProvider } = require('./manual');
const { PbxProvider } = require('./pbx');
const { BeelineProvider } = require('./beeline');

let instance = null;

function getTelephony() {
  if (instance) return instance;
  switch (config.telephony.provider) {
    case 'zadarma':
      instance = new ZadarmaProvider(config.telephony.zadarma);
      break;
    case 'beeline':
      instance = new BeelineProvider(config.telephony.beeline);
      break;
    case 'pbx':
      instance = new PbxProvider(config.telephony.pbx);
      break;
    case 'manual':
      instance = new ManualProvider();
      break;
    case 'mock':
      instance = new MockProvider();
      break;
    default:
      throw new Error(`Неизвестный провайдер телефонии: ${config.telephony.provider}`);
  }
  return instance;
}

// Для тестов: подменить адаптер
function setTelephony(p) { instance = p; }

// Админ поменял телефонию или её ключи в CRM — адаптер создаётся заново с новыми настройками
require('../../services/channel-keys').setTelephonyHook(() => { instance = null; });

module.exports = { getTelephony, setTelephony };
