// Записи разговоров на диске CRM (data/recordings). АТС часто хранит записи ограниченное время
// или отдаёт их по временной ссылке — поэтому CRM скачивает запись к себе сразу после звонка.
// В calls.recording_ref такая запись хранится как «file:<имя файла>».
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('../config');
const { db } = require('../db');
const { publish } = require('../lib/bus');

const EXT = {
  'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/vnd.wave': 'wav',
  'audio/ogg': 'ogg', 'audio/opus': 'opus', 'audio/webm': 'webm', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac'
};
const KNOWN = new Set(Object.values(EXT));

let fetchImpl = (...a) => fetch(...a);
const pending = new Set();

function extFor(contentType, name) {
  const fromName = String(name || '').split(/[?#]/)[0].split('.').pop().toLowerCase();
  if (KNOWN.has(fromName)) return fromName;
  return EXT[String(contentType || '').split(';')[0].trim().toLowerCase()] || 'mp3';
}

// Путь к файлу записи или null. Имя берётся без каталогов — выйти за пределы папки нельзя.
function filePath(ref) {
  if (!ref || !String(ref).startsWith('file:')) return null;
  const name = path.basename(String(ref).slice(5));
  return name ? path.join(config.recordings.dir, name) : null;
}

async function saveBuffer(callId, buf, { contentType, name } = {}) {
  if (!buf || !buf.length) throw new Error('Пустой файл записи');
  fs.mkdirSync(config.recordings.dir, { recursive: true });
  const call = await db('calls').where({ id: callId }).first();
  if (!call) throw new Error('Звонок не найден');
  const file = `${callId}-${crypto.randomBytes(4).toString('hex')}.${extFor(contentType, name)}`;
  await fs.promises.writeFile(path.join(config.recordings.dir, file), buf);
  await db('calls').where({ id: callId }).update({ recording_ref: 'file:' + file });
  const old = filePath(call.recording_ref);
  if (old) fs.promises.unlink(old).catch(() => {});
  if (call.client_id) publish('client.changed', { clientId: call.client_id });
  return 'file:' + file;
}

async function download(callId, url) {
  const headers = config.recordings.auth ? { Authorization: config.recordings.auth } : {};
  const res = await fetchImpl(url, { headers, redirect: 'follow' });
  if (!res.ok) throw new Error(`АТС ответила ${res.status}`);
  const max = config.recordings.maxMb * 1024 * 1024;
  if (Number(res.headers.get('content-length')) > max) throw new Error('Запись больше допустимого размера');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > max) throw new Error('Запись больше допустимого размера');
  // Пока качали, могла прийти другая запись — не затираем её
  const call = await db('calls').where({ id: callId }).first('recording_ref');
  if (!call || call.recording_ref !== url) return null;
  return saveBuffer(callId, buf, { contentType: res.headers.get('content-type'), name: new URL(url).pathname });
}

// Скачать в фоне: ответ АТС на webhook не должен ждать загрузки файла
function downloadLater(callId, ref) {
  if (!config.recordings.download || !/^https?:\/\//i.test(ref || '')) return;
  const p = download(callId, ref)
    .catch((e) => console.warn(`Запись звонка ${callId} не скачана (останется ссылка АТС): ${e.message}`))
    .finally(() => pending.delete(p));
  pending.add(p);
}

// Для тестов
const settle = () => Promise.allSettled([...pending]);
const setFetch = (f) => { fetchImpl = f; };

module.exports = { saveBuffer, downloadLater, filePath, settle, setFetch, extFor };
