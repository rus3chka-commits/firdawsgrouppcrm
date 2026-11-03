// Точка входа: миграции, значения по умолчанию, запуск HTTP-сервера и фоновых задач.
const config = require('./config');
const { db, migrate } = require('./db');
const { ensureDefaults } = require('./db/defaults');
const { createApp } = require('./app');

async function main() {
  await migrate(db);
  await ensureDefaults(db);
  const app = createApp();
  app.listen(config.port, () => {
    console.log(`CRM запущена: ${config.publicUrl} (порт ${config.port}, база ${config.db.client})`);
  });
}

main().catch((err) => {
  console.error('Не удалось запустить CRM:', err);
  process.exit(1);
});
