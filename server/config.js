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
    zadarma: { key: env.ZADARMA_API_KEY || '', secret: env.ZADARMA_API_SECRET || '' }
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
