// Диалоги: единый входящий поток (inbox), отправка сообщений, прочтение, вложения
const express = require('express');
const { db } = require('../db');
const { requireAuth, seesAll } = require('../lib/auth');
const { HttpError, intOrNull, str } = require('../lib/util');
const { assertClient, scopeDeals } = require('../services/access');
const messaging = require('../services/messaging');
const whatsapp = require('../providers/whatsapp');

const router = express.Router();
router.use(requireAuth);

// Inbox: последние диалоги со всех каналов, доступные сотруднику
router.get('/', async (req, res) => {
  const q = db('conversations').join('clients', 'clients.id', 'conversations.client_id')
    .select('conversations.*', 'clients.name as client_name', 'clients.owner_id as client_owner_id')
    .whereNotNull('conversations.last_message_at')
    .orderBy('conversations.last_message_at', 'desc').limit(200);
  if (['whatsapp', 'instagram', 'site'].includes(req.query.channel)) q.where('conversations.channel', req.query.channel);
  if (req.query.unread === '1') q.where('conversations.unread', '>', 0);
  if (!seesAll(req.user)) {
    q.where((w) => w.where('clients.owner_id', req.user.id)
      .orWhereExists(scopeDeals(db('deals').whereRaw('deals.client_id = conversations.client_id'), req.user)));
  }
  const convs = await q;
  const ids = convs.map((c) => c.id);
  const clientIds = [...new Set(convs.map((c) => c.client_id))];
  // Последнее сообщение каждого диалога и открытая заявка клиента
  const last = ids.length ? await db('messages').whereIn('id', db('messages').whereIn('conversation_id', ids).groupBy('conversation_id').max('id')) : [];
  const deals = clientIds.length ? await db('deals').whereIn('client_id', clientIds).whereNull('closed_at').orderBy('id', 'desc') : [];
  const lastBy = Object.fromEntries(last.map((m) => [m.conversation_id, m]));
  const dealBy = {};
  for (const d of deals) if (!dealBy[d.client_id]) dealBy[d.client_id] = d;
  res.json({
    conversations: convs.map((c) => {
      const m = lastBy[c.id];
      const d = dealBy[c.client_id];
      return {
        id: c.id, client_id: c.client_id, client_name: c.client_name, channel: c.channel, mode: c.mode, unread: c.unread,
        last_message_at: c.last_message_at, window_open: messaging.windowOpen(c),
        last: m ? { text: m.text, direction: m.direction, author_type: m.author_type, has_attachments: !!m.attachments } : null,
        deal: d ? { id: d.id, owner_id: d.owner_id, first_response_at: d.first_response_at, created_at: d.created_at } : null
      };
    })
  });
});

async function loadConv(user, id) {
  const conv = await db('conversations').where({ id }).first();
  if (!conv) throw new HttpError(404, 'Диалог не найден');
  await assertClient(user, conv.client_id);
  return conv;
}

router.post('/:id/messages', async (req, res) => {
  const conv = await loadConv(req.user, Number(req.params.id));
  if (!seesAll(req.user)) {
    // Писать клиенту может менеджер, который ведёт его заявку
    const own = await db('deals').where({ client_id: conv.client_id, owner_id: req.user.id }).first('id');
    if (!own) throw new HttpError(403, 'Сначала возьмите заявку в работу');
  }
  const msg = await messaging.send(conv.id, req.body.text, { type: 'manager', userId: req.user.id });
  res.status(201).json({ message: msg });
});

router.post('/read', async (req, res) => {
  const clientId = intOrNull(req.body.client_id);
  if (!clientId) throw new HttpError(400, 'Не указан клиент');
  await assertClient(req.user, clientId);
  await messaging.markRead(clientId);
  res.json({ ok: true });
});

// Передать диалог от бота менеджеру вручную
router.post('/:id/handoff', async (req, res) => {
  const conv = await loadConv(req.user, Number(req.params.id));
  res.json({ conversation: await messaging.handoff(conv.id, str(req.body.reason, 500) || 'Менеджер взял диалог', req.user.id) });
});

// Вложение из WhatsApp: скачиваем через Cloud API с токеном, отдаём сотруднику с доступом к клиенту
router.get('/media/:messageId/:index', async (req, res) => {
  const msg = await db('messages').where({ id: Number(req.params.messageId) }).first();
  if (!msg) throw new HttpError(404, 'Сообщение не найдено');
  await assertClient(req.user, msg.client_id);
  const att = (JSON.parse(msg.attachments || '[]'))[Number(req.params.index)];
  if (!att || !att.media_id || msg.channel !== 'whatsapp') throw new HttpError(404, 'Вложение не найдено');
  const { res: file, mime } = await whatsapp.fetchMedia(att.media_id);
  res.set('Content-Type', mime || file.headers.get('content-type') || 'application/octet-stream');
  res.set('Cache-Control', 'private, max-age=3600');
  res.send(Buffer.from(await file.arrayBuffer()));
});

module.exports = router;
