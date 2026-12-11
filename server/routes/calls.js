const express = require('express');
const { db } = require('../db');
const config = require('../config');
const { requireAuth, seesAll } = require('../lib/auth');
const { HttpError, intOrNull } = require('../lib/util');
const { assertClient } = require('../services/access');
const { addEvent } = require('../services/timeline');
const { getTelephony } = require('../providers/telephony');
const calls = require('../services/calls');
const recordings = require('../services/recordings');

const router = express.Router();
router.use(requireAuth);

// «Позвонить» из карточки: провайдер звонит менеджеру, затем соединяет с клиентом
router.post('/', async (req, res) => {
  const clientId = intOrNull(req.body.client_id);
  if (!clientId) throw new HttpError(400, 'Не указан клиент');
  await assertClient(req.user, clientId);
  const call = await calls.startCall(req.user, { clientId, dealId: intOrNull(req.body.deal_id), phone: req.body.phone, line: req.body.line });
  const provider = getTelephony();
  if (provider.isManual) return res.status(201).json({ call, mode: 'manual', dial: call.dial, lines: await calls.getPhoneLines() });
  // АТС без callback: менеджер набирает номер с SIP-телефона, итог и запись придут от АТС
  if (call.dial) return res.status(201).json({ call, mode: 'dial', dial: call.dial });
  res.status(201).json({ call, mode: 'callback', message: 'Сейчас вам позвонят. Возьмите трубку — и вас соединят с клиентом.' });
});

// Ручной режим (SIM-карты): чем закончился набранный звонок
router.post('/:id/finish', async (req, res) => {
  res.json({ call: await calls.finishManual(req.user, req.params.id, req.body || {}) });
});

// Ручной режим: записать входящий звонок на номер компании
router.post('/incoming', async (req, res) => {
  const call = await calls.logIncoming(req.user, req.body || {});
  res.status(201).json({ call });
});

// WhatsApp: звонок через Business Calling API, если он доступен, иначе ссылка на чат wa.me
router.post('/whatsapp', async (req, res) => {
  const clientId = intOrNull(req.body.client_id);
  if (!clientId) throw new HttpError(400, 'Не указан клиент');
  await assertClient(req.user, clientId);
  const phone = await db('client_phones').where({ client_id: clientId, phone: String(req.body.phone || '') }).first()
    || await db('client_phones').where({ client_id: clientId }).orderBy('id').first();
  if (!phone) throw new HttpError(400, 'У клиента нет номера');
  const dealId = intOrNull(req.body.deal_id);
  // Звонок через Calling API требует WebRTC в браузере менеджера и разрешения клиента;
  // пока он не подключён, открываем чат — так требование «кнопка открывает wa.me» выполняется всегда.
  const url = 'https://wa.me/' + phone.phone.replace(/\D/g, '');
  await addEvent({ clientId, dealId, type: 'wa_link', userId: req.user.id, payload: { phone: phone.phone, calling_api: config.whatsapp.callingEnabled } });
  res.json({ mode: 'link', url });
});

// Журнал звонков: менеджер — свои, РОП и админ — все
router.get('/', async (req, res) => {
  const q = db('calls').leftJoin('clients', 'clients.id', 'calls.client_id')
    .select('calls.*', 'clients.name as client_name').orderBy('calls.id', 'desc').limit(Math.min(Number(req.query.limit) || 200, 1000));
  if (!seesAll(req.user)) q.where('calls.user_id', req.user.id);
  else if (intOrNull(req.query.user)) q.where('calls.user_id', intOrNull(req.query.user));
  if (['in', 'out'].includes(req.query.direction)) q.where('calls.direction', req.query.direction);
  if (req.query.status === 'missed') q.whereNot('calls.status', 'answered');
  else if (req.query.status === 'answered') q.where('calls.status', 'answered');
  if (req.query.from) q.where('calls.created_at', '>=', String(req.query.from));
  if (req.query.to) q.where('calls.created_at', '<', String(req.query.to));
  const rows = await q;
  res.json({
    calls: rows.map((c) => ({ ...c, has_recording: !!c.recording_ref, recording_ref: undefined })),
    results: calls.RESULTS
  });
});

router.post('/:id/result', async (req, res) => {
  const call = await calls.saveResult(req.user, Number(req.params.id), req.body || {});
  res.json({ call });
});

// Запись разговора: РОП и админ — любые, менеджер — свои звонки
router.get('/:id/recording', async (req, res) => {
  const call = await db('calls').where({ id: Number(req.params.id) }).first();
  if (!call) throw new HttpError(404, 'Звонок не найден');
  if (!seesAll(req.user) && call.user_id !== req.user.id) throw new HttpError(403, 'Нет доступа к записи');
  if (!call.recording_ref) throw new HttpError(404, 'Записи нет');
  const file = recordings.filePath(call.recording_ref);
  if (file) return res.sendFile(file, { headers: { 'Cache-Control': 'private, max-age=3600' } });
  let url;
  try { url = await getTelephony().getRecordingUrl(call.recording_ref); } catch (e) { throw new HttpError(502, e.message); }
  if (!url) throw new HttpError(404, 'Провайдер не отдал запись');
  res.redirect(302, url);
});

module.exports = router;
