const express = require('express');
const { db } = require('../db');
const auth = require('../lib/auth');
const { HttpError, str } = require('../lib/util');

const router = express.Router();

router.post('/login', async (req, res) => {
  const login = str(req.body.login, 64).toLowerCase();
  const password = String(req.body.password || '');
  if (!login || !password) throw new HttpError(400, 'Введите логин и пароль');

  const limiter = auth.loginLimiter(req.ip + '|' + login);
  if (limiter.blocked) throw new HttpError(429, 'Слишком много попыток. Подождите 15 минут.');

  const user = await db('users').where({ login }).first();
  const ok = user && user.active && (await auth.verifyPassword(password, user.password_hash));
  if (!ok) {
    limiter.fail();
    throw new HttpError(401, 'Неверный логин или пароль');
  }
  limiter.reset();
  await auth.createSession(db, res, user.id);
  res.json({ user: auth.publicUser(user) });
});

router.post('/logout', async (req, res) => {
  await auth.destroySession(db, req, res);
  res.json({ ok: true });
});

router.get('/me', auth.requireAuth, (req, res) => {
  res.json({ user: req.user });
});

router.post('/password', auth.requireAuth, async (req, res) => {
  const current = String(req.body.current || '');
  const next = String(req.body.password || '');
  if (next.length < 8) throw new HttpError(400, 'Новый пароль должен быть не короче 8 символов');
  const user = await db('users').where({ id: req.user.id }).first();
  if (!(await auth.verifyPassword(current, user.password_hash))) throw new HttpError(400, 'Текущий пароль указан неверно');
  await db('users').where({ id: user.id }).update({ password_hash: await auth.hashPassword(next) });
  // Остальные сессии этого сотрудника закрываем, текущую пересоздаём
  await auth.destroyUserSessions(db, user.id);
  await auth.createSession(db, res, user.id);
  res.json({ ok: true });
});

module.exports = router;
