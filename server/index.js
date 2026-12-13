// Точка входа: миграции, значения по умолчанию, запуск HTTP-сервера и фоновых задач.
const config = require('./config');
const { db, migrate } = require('./db');
const { ensureDefaults } = require('./db/defaults');
const { createApp } = require('./app');
const { startJobs } = require('./jobs');

async function main() {
  await migrate(db);
  await ensureDefaults(db);
  // Ключи каналов, введённые админом в CRM, — поверх .env
  await require('./services/channel-keys').load();
  const app = createApp();
  startJobs();
  app.listen(config.port, () => {
    console.log(`CRM запущена: ${config.publicUrl} (порт ${config.port}, база ${config.db.client})`);
  });
}

main().catch((err) => {
  console.error('Не удалось запустить CRM:', err);
  process.exit(1);
});
