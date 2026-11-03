// Настройки воронки и полей сделки. Читать могут все, менять — только админ.
const express = require('express');
const { db } = require('../db');
const { requireAuth, requireRole } = require('../lib/auth');
const { publish } = require('../lib/bus');
const { HttpError, str, toJson } = require('../lib/util');
const crm = require('../services/crm');

const router = express.Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  const all = req.query.all === '1';
  res.json({ stages: await crm.getStages({ all }), fields: await crm.getDealFields({ all }) });
});

// Полный список этапов в нужном порядке. Этап с заявками не удаляется, а скрывается (active: false).
router.put('/stages', requireRole('admin'), async (req, res) => {
  const list = Array.isArray(req.body.stages) ? req.body.stages : [];
  if (!list.some((s) => s.active !== false && (s.kind || 'open') === 'open')) throw new HttpError(400, 'Нужен хотя бы один рабочий этап');
  await db.transaction(async (trx) => {
    const keep = [];
    for (const [i, s] of list.entries()) {
      const row = {
        name: str(s.name, 60), position: i, color: /^#[0-9a-f]{6}$/i.test(s.color) ? s.color : '#8fb8e8',
        kind: ['open', 'lost', 'hold'].includes(s.kind) ? s.kind : 'open',
        is_sale: !!s.is_sale, is_final: !!s.is_final, active: s.active !== false
      };
      if (!row.name) throw new HttpError(400, 'У этапа должно быть название');
      if (s.id) { await trx('stages').where({ id: s.id }).update(row); keep.push(Number(s.id)); }
      else { const [r] = await trx('stages').insert(row).returning('id'); keep.push(typeof r === 'object' ? r.id : r); }
    }
    // Этапы, которых нет в списке: пустые удаляем, с заявками скрываем
    for (const s of await trx('stages').whereNotIn('id', keep)) {
      const used = await trx('deals').where({ stage_id: s.id }).first('id');
      if (used) await trx('stages').where({ id: s.id }).update({ active: false });
      else await trx('stages').where({ id: s.id }).del();
    }
  });
  publish('pipeline.changed', {});
  res.json({ stages: await crm.getStages({ all: true }) });
});

router.put('/fields', requireRole('admin'), async (req, res) => {
  const list = Array.isArray(req.body.fields) ? req.body.fields : [];
  await db.transaction(async (trx) => {
    const keys = [];
    for (const [i, f] of list.entries()) {
      const key = str(f.key, 64).toLowerCase();
      if (!/^[a-z][a-z0-9_]{0,63}$/.test(key)) throw new HttpError(400, `Ключ поля «${f.key}»: латиница, цифры, подчёркивание`);
      if (keys.includes(key)) throw new HttpError(400, `Ключ «${key}» повторяется`);
      keys.push(key);
      const options = f.type === 'select' ? [].concat(f.options || []).map((o) => str(o, 100)).filter(Boolean) : null;
      const row = {
        key, label: str(f.label, 80) || key, position: i, active: f.active !== false,
        type: ['text', 'number', 'select', 'textarea'].includes(f.type) ? f.type : 'text', options: toJson(options)
      };
      const exists = await trx('deal_fields').where({ key }).first('id');
      if (exists) await trx('deal_fields').where({ key }).update(row); else await trx('deal_fields').insert(row);
    }
    // Поля не удаляем, а выключаем: данные в старых заявках сохраняются
    await trx('deal_fields').whereNotIn('key', keys).update({ active: false });
  });
  publish('pipeline.changed', {});
  res.json({ fields: await crm.getDealFields({ all: true }) });
});

module.exports = router;
