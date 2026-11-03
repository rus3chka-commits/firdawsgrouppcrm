const express = require('express');
const { db } = require('../db');
const { requireAuth } = require('../lib/auth');
const { now } = require('../lib/util');
const { serialize } = require('../services/notify');

const router = express.Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  const rows = await db('notifications').where({ user_id: req.user.id }).orderBy('id', 'desc').limit(50);
  const unread = await db('notifications').where({ user_id: req.user.id }).whereNull('read_at').count({ n: '*' }).first();
  res.json({ notifications: rows.map(serialize), unread: Number(unread.n) });
});

router.post('/read', async (req, res) => {
  const q = db('notifications').where({ user_id: req.user.id }).whereNull('read_at');
  if (Array.isArray(req.body.ids)) q.whereIn('id', req.body.ids.map(Number));
  await q.update({ read_at: now() });
  res.json({ ok: true });
});

module.exports = router;
