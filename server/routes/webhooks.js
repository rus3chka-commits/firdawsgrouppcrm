// Входящие webhook от провайдеров. Каждый проверяет подпись или секрет провайдера.
const express = require('express');
const { getTelephony } = require('../providers/telephony');
const calls = require('../services/calls');

const router = express.Router();

// Телефония (Zadarma присылает GET с zd_echo при подключении и POST с событиями АТС)
async function telephony(req, res) {
  const provider = getTelephony();
  const parsed = provider.parseWebhook(req);
  if (parsed.reply) return res.status(parsed.reply.status).type(parsed.reply.type).send(parsed.reply.body);
  if (parsed.invalid) return res.status(403).json({ error: 'Неверная подпись' });
  const routing = await calls.processEvents(parsed.events, { dedupPrefix: provider.name });
  provider.webhookResponse(res, routing);
}
router.get('/telephony', telephony);
router.post('/telephony', telephony);

module.exports = router;
