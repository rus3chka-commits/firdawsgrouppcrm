// Подключение к базе через Knex. SQLite по умолчанию, PostgreSQL — сменой DB_CLIENT=pg в .env.
// Схема написана переносимо: даты хранятся строками ISO, JSON — текстом.
const fs = require('fs');
const path = require('path');
const knex = require('knex');
const config = require('../config');

function createDb(opts = {}) {
  const client = opts.client || config.db.client;
  if (client === 'pg') {
    return knex({ client: 'pg', connection: opts.databaseUrl || config.db.databaseUrl, pool: { min: 0, max: 10 } });
  }
  const file = opts.sqliteFile || config.db.sqliteFile;
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  return knex({
    client: 'better-sqlite3',
    connection: { filename: file },
    useNullAsDefault: true,
    // Запрос к db внутри транзакции ждал бы единственное соединение вечно — пусть лучше упадёт с ошибкой
    acquireConnectionTimeout: 10000,
    // better-sqlite3 синхронный, одного соединения достаточно и так не бывает блокировок
    pool: {
      min: 1,
      max: 1,
      afterCreate(conn, done) {
        conn.pragma('foreign_keys = ON');
        conn.pragma('journal_mode = WAL');
        // Встроенный lower() в SQLite понимает только латиницу, а искать нужно и по-русски
        conn.function('ulower', { deterministic: true }, (v) => (v == null ? null : String(v).toLowerCase()));
        done();
      }
    }
  });
}

async function migrate(db) {
  await db.migrate.latest({ directory: path.join(__dirname, 'migrations'), loadExtensions: ['.js'] });
}

const db = createDb();

// Вставка с возвратом id одинаково для SQLite и PostgreSQL
async function insert(table, data, trx = db) {
  const [r] = await trx(table).insert(data).returning('id');
  return typeof r === 'object' ? r.id : r;
}

// Имя функции нижнего регистра с поддержкой кириллицы
const LOWER = config.db.client === 'pg' ? 'lower' : 'ulower';

module.exports = { db, createDb, migrate, insert, LOWER };
