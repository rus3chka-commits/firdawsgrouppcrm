// С какого номера компании шёл звонок (для ручного режима с несколькими SIM-картами)
exports.up = async function (knex) {
  await knex.schema.alterTable('calls', (t) => { t.string('line', 32); });
};

exports.down = async function (knex) {
  await knex.schema.alterTable('calls', (t) => { t.dropColumn('line'); });
};
