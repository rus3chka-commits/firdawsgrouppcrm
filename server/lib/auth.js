// Пароли (bcrypt), сессии в httpOnly-cookie и проверка ролей на сервере.
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const config = require('../config');
const { now, HttpError } = require('./util');

const COOKIE = 'crm_sid';
const ROLES = ['manager', 'rop', 'admin'];

function hashPassword(password) { return bcrypt.hash(String(password), 12); }
function verifyPassword(password, hash) { return bcrypt.compare(String(password), hash); }

function sha256(s) { return crypto.createHash('sha256').update(s).digest('hex'); }

function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.cookieSecure,
    path: '/',
    maxAge: config.sessionTtlHours * 3600 * 1000
  };
}

// В базе лежит только хэш токена: утечка базы не даёт войти чужими сессиями
async function createSession(db, res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + config.sessionTtlHours * 3600 * 1000).toISOString();
  await db('sessions').insert({ id: sha256(token), user_id: userId, created_at: now(), expires_at: expires });
  res.cookie(COOKIE, token, cookieOptions());
}

async function destroySession(db, req, res) {
  const token = req.cookies && req.cookies[COOKIE];
  if (token) await db('sessions').where({ id: sha256(token) }).del();
  res.clearCookie(COOKIE, { ...cookieOptions(), maxAge: undefined });
}

async function destroyUserSessions(db, userId) {
  await db('sessions').where({ user_id: userId }).del();
}

function publicUser(u) {
  if (!u) return null;
  return { id: u.id, login: u.login, name: u.name, role: u.role, phone: u.phone || '', sip: u.sip || '', active: !!u.active, online: !!u.online };
}

// Подгружает сотрудника по cookie. Не требует входа — для этого requireAuth.
function loadUser(db) {
  return async (req, res, next) => {
    const token = req.cookies && req.cookies[COOKIE];
    if (!token) return next();
    const row = await db('sessions')
      .join('users', 'users.id', 'sessions.user_id')
      .where('sessions.id', sha256(token))
      .select('users.*', 'sessions.expires_at as session_expires')
      .first();
    if (!row || row.session_expires < now() || !row.active) {
      if (row) await db('sessions').where({ id: sha256(token) }).del();
      return next();
    }
    req.user = publicUser(row);
    next();
  };
}

function requireAuth(req, res, next) {
  if (!req.user) return next(new HttpError(401, 'Нужно войти в CRM'));
  next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return next(new HttpError(401, 'Нужно войти в CRM'));
    if (!roles.includes(req.user.role)) return next(new HttpError(403, 'Недостаточно прав'));
    next();
  };
}

// РОП и админ видят все заявки, менеджер — свои и общий пул
function seesAll(user) { return user && (user.role === 'rop' || user.role === 'admin'); }

// Защита от CSRF: изменяющие запросы из браузера обязаны нести заголовок X-Requested-With.
// Чужой сайт не может его поставить без CORS, а CORS мы не разрешаем.
function csrfGuard(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (!req.cookies || !req.cookies[COOKIE]) return next();
  if (req.get('X-Requested-With') !== 'crm') return next(new HttpError(403, 'Запрос отклонён (CSRF)'));
  next();
}

// Ограничение попыток входа: 8 неудач за 15 минут на пару IP + логин
const attempts = new Map();
const WINDOW = 15 * 60 * 1000;
const MAX_ATTEMPTS = 8;
function loginLimiter(key) {
  const t = Date.now();
  const list = (attempts.get(key) || []).filter((x) => t - x < WINDOW);
  attempts.set(key, list);
  return {
    blocked: list.length >= MAX_ATTEMPTS,
    fail() { list.push(Date.now()); },
    reset() { attempts.delete(key); }
  };
}

module.exports = {
  COOKIE, ROLES, hashPassword, verifyPassword, createSession, destroySession, destroyUserSessions,
  publicUser, loadUser, requireAuth, requireRole, seesAll, csrfGuard, loginLimiter, sha256
};
