// Все настройки окружения в одном месте. Секреты берутся только из .env.
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const env = process.env;
const root = path.join(__dirname, '..');

function bool(v) { return /^(1|true|yes|on)$/i.test(String(v || '')); }

module.exports = {
  root,
  port: Number(env.PORT) || 3000,
  isProd: env.NODE_ENV === 'production',
  isTest: env.NODE_ENV === 'test',
  // Cookie только по HTTPS. В production по умолчанию да; COOKIE_SECURE=false — для работы по http внутри офисной сети
  cookieSecure: env.COOKIE_SECURE === undefined || env.COOKIE_SECURE === '' ? env.NODE_ENV === 'production' : bool(env.COOKIE_SECURE),
  publicUrl: (env.PUBLIC_URL || 'http://localhost:3000').replace(/\/$/, ''),
  sessionTtlHours: Number(env.SESSION_TTL_HOURS) || 168,

  db: {
    client: env.DB_CLIENT === 'pg' ? 'pg' : 'sqlite',
    sqliteFile: env.SQLITE_FILE === ':memory:' ? ':memory:' : path.resolve(root, env.SQLITE_FILE || './data/crm.sqlite'),
    databaseUrl: env.DATABASE_URL || ''
  },

  admin: {
    login: env.ADMIN_LOGIN || 'admin',
    password: env.ADMIN_PASSWORD || '',
    name: env.ADMIN_NAME || 'Владелец'
  },

  telephony: {
    provider: env.TELEPHONY_PROVIDER || 'mock',
    companyPhone: env.COMPANY_PHONE || '',
    zadarma: { key: env.ZADARMA_API_KEY || '', secret: env.ZADARMA_API_SECRET || '' },
    // Любая АТС с HTTP-уведомлениями (Asterisk, FreePBX, Yeastar, облачные АТС)
    pbx: { secret: env.PBX_WEBHOOK_SECRET || '', callbackUrl: env.PBX_CALLBACK_URL || '' },
    // Облачная АТС Билайн (vats.beeline.kg): адрес и ключ API из веб-кабинета, ключ CRM — придумываете сами
    beeline: { apiUrl: env.BEELINE_API_URL || '', apiToken: env.BEELINE_API_TOKEN || '', crmToken: env.BEELINE_CRM_TOKEN || '' }
  },

  // Записи разговоров: CRM скачивает их из АТС к себе, чтобы они не пропали
  recordings: {
    dir: path.resolve(root, env.RECORDINGS_DIR || './data/recordings'),
    download: env.RECORDINGS_DOWNLOAD === undefined || env.RECORDINGS_DOWNLOAD === '' ? true : bool(env.RECORDINGS_DOWNLOAD),
    auth: env.PBX_RECORDINGS_AUTH || '',
    maxMb: Number(env.RECORDINGS_MAX_MB) || 200
  },

  meta: {
    appSecret: env.META_APP_SECRET || '',
    graphVersion: env.META_GRAPH_VERSION || 'v21.0'
  },

  whatsapp: {
    phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID || '',
    accessToken: env.WHATSAPP_ACCESS_TOKEN || '',
    verifyToken: env.WHATSAPP_VERIFY_TOKEN || '',
    callingEnabled: bool(env.WHATSAPP_CALLING_ENABLED)
  },

  instagram: {
    pageId: env.INSTAGRAM_PAGE_ID || '',
    accountId: env.INSTAGRAM_ACCOUNT_ID || '',
    pageAccessToken: env.INSTAGRAM_PAGE_ACCESS_TOKEN || '',
    verifyToken: env.INSTAGRAM_VERIFY_TOKEN || ''
  },

  siteLeadsSecret: env.SITE_LEADS_SECRET || '',
  botApiKey: env.BOT_API_KEY || ''
};
