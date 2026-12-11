// Переход на воронку FIRDAWS GROUP (массажные кресла).
// Срабатывает, только если в базе стоит старая воронка «по умолчанию» (автомобили из Китая):
// сделки переносятся на новые этапы, старые этапы удаляются. Свою, уже изменённую воронку не трогаем.
// На пустой базе ничего не делает — этапы и поля создаст ensureDefaults (defaults.js).
const OLD_STAGES = {
  'Новая заявка': 'Необработанные',
  'Квалификация': 'В работе',
  'Подбор вариантов': 'В работе',
  'Отправлено предложение': 'Показ',
  'Договор и предоплата': 'Сделка',
  'Заказ у поставщика': 'Сделка',
  'В пути': 'Сделка',
  'Таможня': 'Сделка',
  'Выдача клиенту': 'Сделка',
  'Отказ': 'Долговой ящик',
  'Отложено': 'Долговой ящик'
};

const OLD_FIELD_KEYS = ['brand', 'model', 'year', 'fuel', 'body', 'color', 'budget_usd', 'delivery_city', 'requirements'];

exports.up = async function (knex) {
  const { STAGES, DEAL_FIELDS } = require('../defaults');

  const stages = await knex('stages').select('id', 'name');
  const oldDefault = stages.length > 0 && stages.every((s) => OLD_STAGES[s.name]);
  if (oldDefault) {
    const ids = {};
    for (let i = 0; i < STAGES.length; i++) {
      const s = STAGES[i];
      const [r] = await knex('stages').insert({
        name: s.name, color: s.color, position: 100 + i, kind: s.kind || 'open',
        is_sale: !!s.is_sale, is_final: !!s.is_final, active: true
      }).returning('id');
      ids[s.name] = typeof r === 'object' ? r.id : r;
    }
    for (const old of stages) {
      await knex('deals').where({ stage_id: old.id }).update({ stage_id: ids[OLD_STAGES[old.name]] });
    }
    await knex('stages').whereIn('id', stages.map((s) => s.id)).del();
    for (let i = 0; i < STAGES.length; i++) await knex('stages').where({ id: ids[STAGES[i].name] }).update({ position: i });
  }

  // Поля «машины» меняем на поля кресла, если их не настраивали. Значения в старых сделках остаются в JSON.
  const fields = await knex('deal_fields').select('key');
  if (fields.length > 0 && fields.every((f) => OLD_FIELD_KEYS.includes(f.key))) {
    await knex('deal_fields').del();
    await knex('deal_fields').insert(DEAL_FIELDS.map((f, i) => ({
      key: f.key, label: f.label, type: f.type, options: f.options ? JSON.stringify(f.options) : null, position: i, active: true
    })));
  }
};

exports.down = async function () {
  // Обратно не переводим: этапы и поля можно поменять в «Настройках»
};
