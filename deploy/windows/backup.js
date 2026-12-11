// Резервная копия CRM на Windows: целостный снимок базы и новые записи разговоров.
// Запускается задачей планировщика каждую ночь (см. install.ps1) или вручную:
//   node deploy\windows\backup.js [папка для копий]
// Папка по умолчанию — BACKUP_DIR из .env, иначе data\backups. Лучше указать другой диск или папку облака.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..');
require('dotenv').config({ path: path.join(root, '.env'), quiet: true });
const Database = require('better-sqlite3');

const KEEP_DAYS = 30;

async function main() {
  const dir = path.resolve(root, process.argv[2] || process.env.BACKUP_DIR || 'data/backups');
  fs.mkdirSync(dir, { recursive: true });

  const src = path.resolve(root, process.env.SQLITE_FILE || './data/crm.sqlite');
  if (!fs.existsSync(src)) throw new Error('Нет базы: ' + src);
  const stamp = new Date().toISOString().slice(0, 10);
  const dest = path.join(dir, `crm-${stamp}.sqlite`);
  const db = new Database(src, { readonly: true });
  await db.backup(dest); // целостный снимок, даже пока CRM работает
  db.close();

  // Записи разговоров: докопировываются только новые файлы
  const rec = path.resolve(root, process.env.RECORDINGS_DIR || './data/recordings');
  if (fs.existsSync(rec)) fs.cpSync(rec, path.join(dir, 'recordings'), { recursive: true, force: false, errorOnExist: false });

  // Старые снимки базы удаляем, записи разговоров храним
  const limit = Date.now() - KEEP_DAYS * 24 * 3600 * 1000;
  for (const f of fs.readdirSync(dir)) {
    if (/^crm-\d{4}-\d{2}-\d{2}\.sqlite$/.test(f) && fs.statSync(path.join(dir, f)).mtimeMs < limit) fs.unlinkSync(path.join(dir, f));
  }
  console.log(`${new Date().toISOString()} копия готова: ${dest}`);
}

main().catch((e) => { console.error('Резервная копия не удалась:', e.message); process.exit(1); });
