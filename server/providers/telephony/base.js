// Единый интерфейс телефонии. CRM работает только с ним, поэтому провайдера
// (Zadarma, MegaCom, O! и т. д.) можно заменить, не трогая остальной код.
//
// Нормализованные события, которые адаптер достаёт из webhook провайдера:
//   { type: 'incoming',  providerCallId, clientPhone }
//       — начался входящий звонок на общий номер (можно вернуть маршрут: на какой внутренний номер направить)
//   { type: 'ended', providerCallId, direction: 'in'|'out', clientPhone, managerSip, duration, status, recordingRef }
//       — звонок завершён; status: answered | missed | busy | failed
//   { type: 'recording', providerCallId, recordingRef }
//       — запись разговора готова
class TelephonyProvider {
  get name() { throw new Error('не реализовано'); }

  // Ручной режим: звонок идёт с телефона менеджера, CRM только ведёт журнал (см. manual.js)
  get isManual() { return false; }

  // Хватает ли ключей в .env, чтобы работать
  isConfigured() { return false; }

  // Звонок по схеме callback: сначала провайдер звонит менеджеру (на телефон или SIP),
  // после ответа соединяет с клиентом. Клиент видит общий номер компании.
  // manager: { phone, sip }; clientPhone — E.164. Возвращает { providerCallId? }.
  async makeCall({ manager, clientPhone }) { throw new Error('не реализовано'); }

  // Разбор входящего webhook. Возвращает:
  //   { reply: { status, type, body } } — ответить сразу (проверка адреса и т. п.)
  //   { invalid: true } — подпись не сошлась
  //   { events: [...] } — нормализованные события
  parseWebhook(req) { throw new Error('не реализовано'); }

  // Ответ провайдеру после обработки событий. routing: { redirectSip } или null.
  webhookResponse(res, routing) { res.json({ ok: true }); }

  // Ссылка на запись разговора (временная) или null
  async getRecordingUrl(recordingRef) { return null; }
}

module.exports = { TelephonyProvider };
