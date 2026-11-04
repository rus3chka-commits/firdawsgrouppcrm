// Всё, что интерфейсу нужно при запуске: кто вошёл, сотрудники, воронка, поля, включённые каналы
const express = require('express');
const { db } = require('../db');
const config = require('../config');
const { requireAuth, publicUser } = require('../lib/auth');
const { getSetting } = require('../lib/settings');
const crm = require('../services/crm');
const { getPhoneLines } = require('../services/calls');

const router = express.Router();

function features() {
  return {
    telephony: config.telephony.provider,
    company_phone: config.telephony.companyPhone,
    whatsapp: !!(config.whatsapp.phoneNumberId && config.whatsapp.accessToken),
    whatsapp_calling: config.whatsapp.callingEnabled,
    instagram: !!(config.instagram.pageId && config.instagram.pageAccessToken)
  };
}

router.get('/', requireAuth, async (req, res) => {
  const [users, stages, fields, distribution, sources, phoneLines] = await Promise.all([
    db('users').orderBy('name'), crm.getStages({ all: true }), crm.getDealFields({ all: true }),
    getSetting('distribution'), getSetting('sources'), getPhoneLines()
  ]);
  res.json({
    me: req.user,
    users: users.map(publicUser),
    stages,
    fields,
    sla_minutes: distribution.sla_minutes,
    sources,
    phone_lines: phoneLines,
    features: features()
  });
});

module.exports = router;
module.exports.features = features;
