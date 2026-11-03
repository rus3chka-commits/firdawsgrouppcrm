// API для внешнего сервиса чат-бота (сам бот не реализован — здесь только точки подключения).
// Доступ — по ключу BOT_API_KEY из .env: заголовок Authorization: Bearer <ключ>.
//   POST /api/bot/messages        { conversation_id, text }   — сообщение клиенту от имени бота
//   POST /api/bot/handoff         { conversation_id, reason } — передать диалог менеджеру
//   GET  /api/bot/conversations/:id/messages                  — история диалога
//   GET/POST/DELETE /api/bot/subscriptions                    — подписка на события CRM
const crypto = require('crypto');
const express = require('express');
const config = require('../config');
const { db } = require('../db');
const { getSetting } = require('../lib/settings');
const { HttpError, str, parseJson, intOrNull } = require('../lib/util');
const messaging = require('../services/messaging');
const out = require('../services/webhooks-out');

const router = express.Router();

router.use((req, res, next) => {
  const key = config.botApiKey;
  if (!key) return next(new HttpError(503, 'API бота не настроен (BOT_API_KEY)'));
  const given = Buffer.from(String(req.get('Authorization') || '').replace(/^Bearer\s+/i, ''));
  const expected = Buffer.from(key);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return next(new HttpError(401, 'Неверный ключ API бота'));
  next();
});

async function botConversation(id) {
  const conv = await db('conversations').where({ id: intOrNull(id) }).first();
  if (!conv) throw new HttpError(404, 'Диалог не найден');
  return conv;
}

router.post('/messages', async (req, res) => {
  const bot = await getSetting('bot');
  if (!bot.enabled) throw new HttpError(403, 'Чат-бот выключен в настройках CRM');
  const conv = await botConversation(req.body.conversation_id);
  // Пока диалог у человека, бот не вмешивается
  if (conv.mode !== 'bot') throw new HttpError(409, 'Диалог ведёт менеджер');
  const msg = await messaging.send(conv.id, req.body.text, { type: 'bot' });
  res.status(201).json({ message: { id: msg.id, status: msg.status, created_at: msg.created_at } });
});

router.post('/handoff', async (req, res) => {
  const conv = await botConversation(req.body.conversation_id);
  const fresh = await messaging.handoff(conv.id, str(req.body.reason, 500) || 'Бот передал диалог менеджеру');
  res.json({ conversation: { id: fresh.id, mode: fresh.mode, handoff_reason: fresh.handoff_reason } });
});

router.get('/conversations/:id/messages', async (req, res) => {
  const conv = await botConversation(req.params.id);
  const rows = await db('messages').where({ conversation_id: conv.id }).orderBy('id', 'desc').limit(Math.min(Number(req.query.limit) || 50, 200));
  res.json({
    conversation: { id: conv.id, client_id: conv.client_id, channel: conv.channel, mode: conv.mode },
    messages: rows.reverse().map((m) => ({ id: m.id, direction: m.direction, author_type: m.author_type, text: m.text, attachments: parseJson(m.attachments, []), created_at: m.created_at }))
  });
});

// ---------- подписки на события ----------
router.get('/subscriptions', async (req, res) => {
  res.json({ events: out.PUBLIC_EVENTS, subscriptions: await out.listSubscriptions() });
});
router.post('/subscriptions', async (req, res) => res.status(201).json(await out.createSubscription(req.body || {})));
router.delete('/subscriptions/:id', async (req, res) => { await out.deleteSubscription(req.params.id); res.json({ ok: true }); });

module.exports = router;
