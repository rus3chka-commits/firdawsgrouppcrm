// npm run migrate — применить миграции и создать значения по умолчанию
const { db, migrate } = require('./index');
const { ensureDefaults } = require('./defaults');

migrate(db)
  .then(() => ensureDefaults(db))
  .then(() => { console.log('База готова.'); return db.destroy(); })
  .catch((err) => { console.error(err); process.exit(1); });
