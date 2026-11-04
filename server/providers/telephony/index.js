// Выбор адаптера телефонии по TELEPHONY_PROVIDER в .env.
// Новый оператор (MegaCom, O!) добавляется сюда отдельным файлом с тем же интерфейсом (см. base.js).
const config = require('../../config');
const { ZadarmaProvider } = require('./zadarma');
const { MockProvider } = require('./mock');
const { ManualProvider } = require('./manual');

let instance = null;

function getTelephony() {
  if (instance) return instance;
  switch (config.telephony.provider) {
    case 'zadarma':
      instance = new ZadarmaProvider(config.telephony.zadarma);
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

module.exports = { getTelephony, setTelephony };
