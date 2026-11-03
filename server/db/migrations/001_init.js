// Начальная схема. Даты — строки ISO 8601 (UTC), JSON — текст. Так схема одинаково работает в SQLite и PostgreSQL.

exports.up = async function (knex) {
  await knex.schema.createTable('users', (t) => {
    t.increments('id');
    t.string('login', 64).notNullable().unique();
    t.string('password_hash').notNullable();
    t.string('name').notNullable();
    t.string('role', 16).notNullable(); // manager | rop | admin
    t.string('phone', 32); // телефон менеджера для callback-звонков (E.164)
    t.string('sip', 32); // внутренний номер в АТС провайдера
    t.boolean('active').notNullable().defaultTo(true);
    t.boolean('online').notNullable().defaultTo(false);
    t.string('online_at', 32);
    t.string('created_at', 32).notNullable();
  });

  await knex.schema.createTable('sessions', (t) => {
    t.string('id', 64).primary(); // sha256 от токена из cookie, сам токен не хранится
    t.integer('user_id').notNullable().references('users.id').onDelete('CASCADE');
    t.string('created_at', 32).notNullable();
    t.string('expires_at', 32).notNullable();
    t.index('user_id');
  });

  await knex.schema.createTable('settings', (t) => {
    t.string('key', 64).primary();
    t.text('value').notNullable();
  });

  await knex.schema.createTable('stages', (t) => {
    t.increments('id');
    t.string('name').notNullable();
    t.integer('position').notNullable().defaultTo(0);
    t.string('color', 16).notNullable().defaultTo('#8fb8e8');
    t.string('kind', 16).notNullable().defaultTo('open'); // open | lost | hold
    t.boolean('is_sale').notNullable().defaultTo(false); // попадание сюда считается продажей
    t.boolean('is_final').notNullable().defaultTo(false); // сделка завершена
    t.boolean('active').notNullable().defaultTo(true);
  });

  await knex.schema.createTable('deal_fields', (t) => {
    t.increments('id');
    t.string('key', 64).notNullable().unique();
    t.string('label').notNullable();
    t.string('type', 16).notNullable().defaultTo('text'); // text | number | select | textarea
    t.text('options'); // JSON-массив для select
    t.integer('position').notNullable().defaultTo(0);
    t.boolean('active').notNullable().defaultTo(true);
  });

  await knex.schema.createTable('clients', (t) => {
    t.increments('id');
    t.string('name').notNullable();
    t.string('city');
    t.string('source', 32); // whatsapp | instagram | call | site | manual
    t.text('source_details'); // JSON: пост, рилс, кампания, UTM
    t.integer('owner_id').references('users.id').onDelete('SET NULL');
    t.string('instagram_id', 64).unique();
    t.string('instagram_username', 64);
    t.text('comment');
    t.string('created_at', 32).notNullable();
    t.string('updated_at', 32).notNullable();
    t.index('owner_id');
  });

  await knex.schema.createTable('client_phones', (t) => {
    t.increments('id');
    t.integer('client_id').notNullable().references('clients.id').onDelete('CASCADE');
    t.string('phone', 32).notNullable().unique(); // E.164
    t.index('client_id');
  });

  await knex.schema.createTable('client_tags', (t) => {
    t.integer('client_id').notNullable().references('clients.id').onDelete('CASCADE');
    t.string('tag', 40).notNullable();
    t.primary(['client_id', 'tag']);
  });

  await knex.schema.createTable('deals', (t) => {
    t.increments('id');
    t.integer('client_id').notNullable().references('clients.id').onDelete('CASCADE');
    t.integer('stage_id').notNullable().references('stages.id');
    t.integer('owner_id').references('users.id').onDelete('SET NULL'); // null — заявка в общем пуле
    t.text('fields'); // JSON со значениями полей сделки
    t.string('brand'); // копия поля «марка» для фильтров
    t.float('budget_usd'); // копия поля «бюджет» для фильтров
    t.string('source', 32);
    t.text('source_details');
    t.string('created_at', 32).notNullable();
    t.string('updated_at', 32).notNullable();
    t.string('stage_changed_at', 32);
    t.string('assigned_at', 32);
    t.string('accepted_at', 32);
    t.string('sla_deadline', 32);
    t.text('assign_tries'); // JSON: кому уже предлагали заявку
    t.string('first_response_at', 32);
    t.string('sold_at', 32);
    t.string('closed_at', 32);
    t.index('client_id');
    t.index('owner_id');
    t.index('stage_id');
  });

  await knex.schema.createTable('events', (t) => {
    t.increments('id');
    t.integer('client_id').notNullable().references('clients.id').onDelete('CASCADE');
    t.integer('deal_id').references('deals.id').onDelete('SET NULL');
    t.string('type', 32).notNullable(); // note | status | assign | call | message | task | system
    t.integer('user_id').references('users.id').onDelete('SET NULL');
    t.text('payload');
    t.string('created_at', 32).notNullable();
    t.index('client_id');
  });

  await knex.schema.createTable('tasks', (t) => {
    t.increments('id');
    t.integer('client_id').references('clients.id').onDelete('CASCADE');
    t.integer('deal_id').references('deals.id').onDelete('SET NULL');
    t.integer('user_id').references('users.id').onDelete('SET NULL'); // исполнитель
    t.string('title').notNullable();
    t.string('due_at', 32).notNullable();
    t.string('done_at', 32);
    t.string('notified_at', 32);
    t.integer('created_by').references('users.id').onDelete('SET NULL');
    t.string('created_at', 32).notNullable();
    t.index(['user_id', 'done_at']);
  });

  await knex.schema.createTable('calls', (t) => {
    t.increments('id');
    t.string('provider', 32).notNullable();
    t.string('provider_call_id', 128);
    t.integer('client_id').references('clients.id').onDelete('SET NULL');
    t.integer('deal_id').references('deals.id').onDelete('SET NULL');
    t.integer('user_id').references('users.id').onDelete('SET NULL');
    t.string('direction', 8).notNullable(); // in | out
    t.string('channel', 16).notNullable().defaultTo('phone'); // phone | whatsapp
    t.string('client_phone', 32);
    t.string('status', 16).notNullable(); // initiated | answered | missed | busy | failed
    t.integer('duration').notNullable().defaultTo(0);
    t.string('recording_ref', 256);
    t.string('result', 64);
    t.text('comment');
    t.string('started_at', 32);
    t.string('ended_at', 32);
    t.string('created_at', 32).notNullable();
    t.index('client_id');
    t.index('user_id');
    t.index('provider_call_id');
  });

  await knex.schema.createTable('conversations', (t) => {
    t.increments('id');
    t.integer('client_id').notNullable().references('clients.id').onDelete('CASCADE');
    t.string('channel', 16).notNullable(); // whatsapp | instagram | site
    t.string('external_id', 128).notNullable(); // wa_id или Instagram-scoped ID
    t.string('mode', 8).notNullable().defaultTo('human'); // bot | human
    t.text('handoff_reason');
    t.string('handoff_at', 32);
    t.string('last_inbound_at', 32);
    t.string('last_message_at', 32);
    t.integer('unread').notNullable().defaultTo(0);
    t.unique(['channel', 'external_id']);
    t.index('client_id');
  });

  // Единая таблица сообщений из всех каналов. На неё же будет опираться чат-бот.
  await knex.schema.createTable('messages', (t) => {
    t.increments('id');
    t.integer('conversation_id').references('conversations.id').onDelete('SET NULL');
    t.integer('client_id').notNullable().references('clients.id').onDelete('CASCADE');
    t.string('channel', 16).notNullable(); // whatsapp | instagram | call | site
    t.string('direction', 8).notNullable(); // in | out
    t.string('author_type', 8).notNullable(); // client | manager | bot
    t.integer('author_user_id').references('users.id').onDelete('SET NULL');
    t.text('text');
    t.text('attachments'); // JSON-массив
    t.string('external_id', 128);
    t.string('status', 16); // sent | delivered | read | failed
    t.string('created_at', 32).notNullable();
    t.index('client_id');
    t.index('conversation_id');
    t.index('external_id');
  });

  await knex.schema.createTable('notifications', (t) => {
    t.increments('id');
    t.integer('user_id').notNullable().references('users.id').onDelete('CASCADE');
    t.string('type', 32).notNullable();
    t.string('title').notNullable();
    t.text('body');
    t.text('link'); // JSON: { clientId, dealId }
    t.string('read_at', 32);
    t.string('created_at', 32).notNullable();
    t.index(['user_id', 'read_at']);
  });

  // Подписки внешних сервисов (будущий бот) на события CRM
  await knex.schema.createTable('webhook_subscriptions', (t) => {
    t.increments('id');
    t.string('url', 512).notNullable();
    t.text('events').notNullable(); // JSON-массив имён событий
    t.string('secret', 128).notNullable(); // им подписывается тело запроса
    t.boolean('active').notNullable().defaultTo(true);
    t.string('last_status', 64);
    t.string('created_at', 32).notNullable();
  });

  // Повторная доставка одного и того же webhook не должна создавать дубли
  await knex.schema.createTable('inbound_dedup', (t) => {
    t.string('key', 191).primary(); // провайдер:внешний id
    t.string('created_at', 32).notNullable();
  });
};

exports.down = async function (knex) {
  for (const name of ['inbound_dedup', 'webhook_subscriptions', 'notifications', 'messages', 'conversations', 'calls', 'tasks',
    'events', 'deals', 'client_tags', 'client_phones', 'clients', 'deal_fields', 'stages', 'settings', 'sessions', 'users']) {
    await knex.schema.dropTableIfExists(name);
  }
};
