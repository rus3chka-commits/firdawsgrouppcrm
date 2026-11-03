// Сборка Express-приложения. Отдельно от index.js, чтобы тесты поднимали его без порта.
const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');
const config = require('./config');
const { db } = require('./db');
const auth = require('./lib/auth');
const realtime = require('./lib/realtime');
const { HttpError } = require('./lib/util');

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');

  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data: https:; media-src 'self' https:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'"
    });
    next();
  });

  // Сырое тело нужно для проверки подписи webhook (Meta подписывает байты тела)
  const keepRaw = (req, res, buf) => { req.rawBody = buf; };
  app.use(express.json({ limit: '1mb', verify: keepRaw }));
  app.use(express.urlencoded({ extended: false, limit: '1mb', verify: keepRaw }));
  app.use(cookieParser());
  app.use(auth.loadUser(db));
  app.use('/api', auth.csrfGuard);

  app.use('/api/auth', require('./routes/auth'));
  app.use('/api/bootstrap', require('./routes/bootstrap'));
  app.use('/api/users', require('./routes/users'));
  app.use('/api/deals', require('./routes/deals'));
  app.use('/api/clients', require('./routes/clients'));
  app.use('/api/tasks', require('./routes/tasks'));
  app.use('/api/pipeline', require('./routes/pipeline'));
  app.use('/api/notifications', require('./routes/notifications'));
  app.use('/api/settings', require('./routes/settings'));
  app.use('/api/calls', require('./routes/calls'));
  app.use('/api/webhooks', require('./routes/webhooks'));
  app.use('/api/leads', require('./routes/leads'));
  app.use('/api/stats', require('./routes/stats'));
  app.use('/api/bot', require('./routes/bot'));
  app.use('/api/conversations', require('./routes/conversations'));
  app.get('/api/stream', auth.requireAuth, realtime.connect);

  app.get('/api/health', (req, res) => res.json({ ok: true }));
  app.use('/api', (req, res, next) => next(new HttpError(404, 'Нет такого метода API')));

  // Интерфейс
  const pub = path.join(config.root, 'public');
  app.use(express.static(pub, { index: 'index.html', maxAge: config.isProd ? '1h' : 0 }));
  app.use((req, res, next) => {
    if (req.method !== 'GET') return next();
    res.sendFile(path.join(pub, 'index.html'), (err) => err && next());
  });

  // Ошибки: свой текст для HttpError, общий — для остального
  app.use((err, req, res, next) => {
    const status = err.status || err.statusCode || 500;
    if (status >= 500) console.error(err);
    const message = err instanceof HttpError || status < 500 ? err.message : 'Внутренняя ошибка сервера';
    res.status(status).json({ error: message });
  });

  return app;
}

module.exports = { createApp };
