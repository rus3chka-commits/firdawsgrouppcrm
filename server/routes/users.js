const express = require('express');
const { db, insert } = require('../db');
const auth = require('../lib/auth');
const { normalizePhone } = require('../lib/phone');
const { publish } = require('../lib/bus');
const distribution = require('../services/distribution');
const { HttpError, str, now } = require('../lib/util');

const router = express.Router();

// Список сотрудников нужен всем: имена ответственных, кто на линии
router.get('/', auth.requireAuth, async (req, res) => {
  const rows = await db('users').orderBy([{ column: 'active', order: 'desc' }, 'role', 'name']);
  res.json({ users: rows.map(auth.publicUser) });
});

function readUserBody(body, { creating }) {
  const data = {};
  if (creating || body.login !== undefined) {
    data.login = str(body.login, 64).toLowerCase();
    if (!/^[a-z0-9._-]{3,64}$/.test(data.login)) throw new HttpError(400, 'Логин: от 3 символов, латиница, цифры, точка, дефис');
  }
  if (creating || body.name !== undefined) {
    data.name = str(body.name, 100);
    if (!data.name) throw new HttpError(400, 'Укажите имя сотрудника');
  }
  if (creating || body.role !== undefined) {
    if (!auth.ROLES.includes(body.role)) throw new HttpError(400, 'Роль: manager, rop или admin');
    data.role = body.role;
  }
  if (body.phone !== undefined) {
    data.phone = body.phone ? normalizePhone(body.phone) : null;
    if (body.phone && !data.phone) throw new HttpError(400, 'Телефон сотрудника указан неверно');
  }
  if (body.sip !== undefined) data.sip = str(body.sip, 32) || null;
  if (body.active !== undefined) data.active = !!body.active;
  return data;
}

router.post('/', auth.requireRole('admin'), async (req, res) => {
  const data = readUserBody(req.body, { creating: true });
  const password = String(req.body.password || '');
  if (password.length < 8) throw new HttpError(400, 'Пароль должен быть не короче 8 символов');
  if (await db('users').where({ login: data.login }).first()) throw new HttpError(409, 'Такой логин уже есть');
  const id = await insert('users', {
    ...data, password_hash: await auth.hashPassword(password), active: true, online: false, created_at: now()
  });
  const user = await db('users').where({ id }).first();
  res.status(201).json({ user: auth.publicUser(user) });
});

router.patch('/:id', auth.requireRole('admin'), async (req, res) => {
  const id = Number(req.params.id);
  const user = await db('users').where({ id }).first();
  if (!user) throw new HttpError(404, 'Сотрудник не найден');
  const data = readUserBody(req.body, { creating: false });
  if (data.login && data.login !== user.login && (await db('users').where({ login: data.login }).first())) {
    throw new HttpError(409, 'Такой логин уже есть');
  }
  // Нельзя случайно оставить CRM без администратора
  if (user.role === 'admin' && (data.role && data.role !== 'admin' || data.active === false)) {
    const admins = await db('users').where({ role: 'admin', active: true }).count({ n: '*' }).first();
    if (Number(admins.n) <= 1) throw new HttpError(400, 'Это последний активный администратор');
  }
  if (req.body.password) {
    if (String(req.body.password).length < 8) throw new HttpError(400, 'Пароль должен быть не короче 8 символов');
    data.password_hash = await auth.hashPassword(req.body.password);
  }
  if (data.active === false) data.online = false;
  if (Object.keys(data).length) await db('users').where({ id }).update(data);
  if (data.password_hash || data.active === false || data.role) await auth.destroyUserSessions(db, id);
  // Отключённый менеджер не держит у себя непринятые заявки
  if (data.active === false && user.role === 'manager') await distribution.releaseOffers(id);
  const fresh = await db('users').where({ id }).first();
  publish('user.updated', { user: auth.publicUser(fresh) });
  res.json({ user: auth.publicUser(fresh) });
});

// Свой телефон для callback-звонков сотрудник может указать сам
router.post('/me/phone', auth.requireAuth, async (req, res) => {
  const phone = req.body.phone ? normalizePhone(req.body.phone) : null;
  if (req.body.phone && !phone) throw new HttpError(400, 'Телефон указан неверно');
  await db('users').where({ id: req.user.id }).update({ phone });
  const fresh = await db('users').where({ id: req.user.id }).first();
  publish('user.updated', { user: auth.publicUser(fresh) });
  res.json({ user: auth.publicUser(fresh) });
});

// «На линии / не на линии»: заявки раздаются только тем, кто на линии
router.post('/me/online', auth.requireAuth, async (req, res) => {
  const online = !!req.body.online;
  await db('users').where({ id: req.user.id }).update({ online, online_at: now() });
  const fresh = await db('users').where({ id: req.user.id }).first();
  publish('user.online', { user: auth.publicUser(fresh) });
  // Вышел на линию — получает ждущие заявки; ушёл — его непринятые заявки уходят другим
  if (fresh.role === 'manager') {
    if (online) await distribution.distributePool();
    else await distribution.releaseOffers(fresh.id);
  }
  res.json({ user: auth.publicUser(fresh) });
});

module.exports = router;
