// npm run seed:demo — демо-данные FIRDAWS GROUP: РОП и 5 менеджеров, ~70 заявок за полтора месяца
// с перепиской, звонками, задачами, заметками и планом продаж, чтобы было видно работу CRM и аналитику.
// Пароль сотрудников берётся из DEMO_PASSWORD или генерируется и печатается.
// Запускать только на тестовой базе: если заявки уже есть, скрипт ничего не делает.
const crypto = require('crypto');
const { db, migrate, insert } = require('./index');
const { ensureDefaults } = require('./defaults');
const { hashPassword } = require('../lib/auth');
const { toJson } = require('../lib/util');

// [логин, имя, роль, скорость первого ответа (мин), вероятность продажи]
const TEAM = [
  ['rop', 'Эльмира Асанова', 'rop'],
  ['aibek', 'Айбек Токтогулов', 'manager', 4, 0.42],
  ['aizhan', 'Айжан Бекова', 'manager', 7, 0.36],
  ['nurlan', 'Нурлан Садыков', 'manager', 12, 0.30],
  ['timur', 'Тимур Исаев', 'manager', 19, 0.24],
  ['dinara', 'Динара Омурова', 'manager', 34, 0.17]
];
const ONLINE = new Set(['aibek', 'aizhan', 'nurlan']);

const FIRST = ['Бакыт', 'Азамат', 'Мирлан', 'Гульнара', 'Эрлан', 'Жылдыз', 'Канат', 'Айпери', 'Бектур', 'Нурбек', 'Чолпон', 'Улан',
  'Самат', 'Асель', 'Данияр', 'Мээрим', 'Руслан', 'Алина', 'Эмиль', 'Талант', 'Назгуль', 'Адилет', 'Бермет', 'Медер', 'Айгерим',
  'Нурлан', 'Карина', 'Тилек', 'Сезим', 'Марат', 'Венера', 'Жаныбек', 'Акылай', 'Рустам', 'Дильназ', 'Кубат', 'Элеонора', 'Максат'];
const LAST = ['А.', 'Б.', 'Ж.', 'К.', 'М.', 'Н.', 'О.', 'С.', 'Т.', 'У.', 'Ш.', 'Э.'];
// [модель, цена $]
const CHAIRS = [['Comfort 3D', 1900], ['Premium 4D', 3200], ['Relax Mini', 1100], ['Royal 4D Zero', 4500], ['Smart SL', 2400], ['Family 3D', 2100]];
const PAYMENTS = ['Наличные', 'Перевод', 'Рассрочка', 'Рассрочка', 'Кредит'];
const SHOW_TYPES = ['В шоуруме', 'В шоуруме', 'Выезд к клиенту', 'Видео онлайн'];
const CITIES = ['Бишкек', 'Бишкек', 'Бишкек', 'Бишкек', 'Ош', 'Каракол', 'Токмок', 'Кант', 'Джалал-Абад'];
const FOR_WHOM = ['Для себя', 'Для мамы', 'Для родителей', 'Для папы', 'В подарок жене', 'Для офиса', 'Для всей семьи'];
const WISHES = ['Болит поясница, сидячая работа', 'Нужна хорошая проработка шеи', 'Рост 190 см — важна длина каретки', 'Хочет компактное, мало места в квартире',
  'Важен прогрев спины', 'Ищет кресло с нулевой гравитацией', 'Пожилая мама, нужно простое управление', null, null];
const SOURCES = ['instagram', 'instagram', 'instagram', 'whatsapp', 'whatsapp', 'whatsapp', 'call', 'call', 'site', 'manual'];
const TAGS = ['Горячий', 'Рассрочка', 'VIP', 'Сравнивает цены'];
const RESULTS_OK = ['Дозвонился, договорились', 'Дозвонился, думает'];

const FIRST_MSG = {
  instagram: ['Здравствуйте! Сколько стоит кресло из рилса?', 'Добрый день, есть рассрочка на массажное кресло?', 'Какая цена на {model}?',
    'Можно посмотреть кресло вживую?', 'Здравствуйте, ищу кресло для мамы, у неё болит спина'],
  whatsapp: ['Здравствуйте, увидел вашу рекламу. {model} в наличии?', 'Добрый день! Хочу массажное кресло, что посоветуете до {budget}$?',
    'Здравствуйте, есть доставка в {city}?', 'Сколько по времени доставка и есть ли гарантия?'],
  site: ['Перезвоните, пожалуйста, интересует {model}', 'Хочу записаться на тест кресла в шоуруме']
};
const REPLY = 'Здравствуйте! {model} сейчас {budget}$, есть рассрочка на 6–12 месяцев без переплаты. Приглашаем в шоурум на бесплатный тест — 20 минут, чтобы почувствовать массаж. Когда вам удобно?';
const CLIENT_2 = ['А в субботу можно?', 'Сначала хочу видео, как работает', 'Дороговато, а есть дешевле?', 'Хорошо, давайте завтра после 18:00', 'А рассрочка через какой банк?'];
const MANAGER_2 = ['Конечно, записала вас. Отправлю геолокацию шоурума.', 'Отправил видео обзора, посмотрите. Есть вопросы — пишите.',
  'Есть Relax Mini за 1100$, компактная модель. Могу подобрать по бюджету.', 'Отлично, ждём вас! Напомню за пару часов.', 'Оформляем через партнёрский банк, нужен только паспорт.'];
const NOTES = ['Клиент ростом 185 см, важна длина ложемента', 'Сравнивает с другим магазином, просит скидку', 'Решение принимает вместе с мужем',
  'Хочет к Новому году, подарок родителям', 'Был в шоуруме, понравился прогрев', 'Просил перезвонить после зарплаты, 10 числа'];

async function main() {
  await migrate(db);
  await ensureDefaults(db);
  if (await db('deals').first()) {
    console.log('В базе уже есть заявки — демо-данные не добавлены.');
    return db.destroy();
  }

  // Повторяемый «случай»: при каждом запуске одни и те же данные
  let seed = 20261207;
  const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const fill = (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => (v[k] != null ? v[k] : m));

  const NOW = Date.now();
  const MIN = 60000;
  const HOUR = 60 * MIN;
  const DAY = 24 * HOUR;
  const iso = (ms) => new Date(Math.min(ms, NOW)).toISOString();
  const isoFuture = (ms) => new Date(ms).toISOString();
  const today = new Date(NOW);
  const monthStart = new Date(today.getFullYear(), today.getMonth(), 1).getTime();
  const fmtShow = (ms) => { const d = new Date(ms); return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}, ${String(d.getHours()).padStart(2, '0')}:00`; };

  const password = process.env.DEMO_PASSWORD || crypto.randomBytes(6).toString('base64url');
  const hash = await hashPassword(password);
  const stages = Object.fromEntries((await db('stages').where({ active: true })).map((s) => [s.name, s]));
  const need = ['Необработанные', 'В работе', 'Недозвон', 'Показ', 'Сделка', 'Долговой ящик'];
  if (!need.every((n) => stages[n])) throw new Error('Нет этапов воронки FIRDAWS: ' + need.join(', '));

  const summary = { deals: 0, messages: 0, calls: 0, tasks: 0 };

  await db.transaction(async (trx) => {
    const users = {};
    for (const [i, [login, name, role, resp, sale]] of TEAM.entries()) {
      const ex = await trx('users').where({ login }).first();
      const id = ex ? ex.id : await insert('users', {
        login, name, role, password_hash: hash, active: true, online: ONLINE.has(login),
        online_at: ONLINE.has(login) ? iso(NOW - 2 * HOUR) : null,
        phone: '+99670' + String(1000000 + i * 111111).slice(0, 7), sip: role === 'manager' ? String(100 + i) : null,
        created_at: iso(NOW - 60 * DAY)
      }, trx);
      users[login] = { id, name, role, resp, sale };
    }
    const managers = TEAM.filter((t) => t[2] === 'manager').map((t) => users[t[0]]);

    const ev = (clientId, dealId, type, userId, payload, at) =>
      trx('events').insert({ client_id: clientId, deal_id: dealId, type, user_id: userId, payload: toJson(payload), created_at: iso(at) });
    let callSeq = 0;
    const call = async (c) => {
      summary.calls++;
      callSeq++;
      return insert('calls', {
        provider: 'manual', provider_call_id: 'demo-' + callSeq, channel: 'phone', line: null, recording_ref: null,
        started_at: iso(c.at), ended_at: iso(c.at + (c.duration || 20) * 1000), created_at: iso(c.at),
        client_id: c.clientId, deal_id: c.dealId, user_id: c.userId, direction: c.direction, client_phone: c.phone,
        status: c.status, duration: c.duration || 0, result: c.result || null, comment: c.comment || null
      }, trx);
    };
    const task = async (t) => {
      summary.tasks++;
      await insert('tasks', {
        client_id: t.clientId, deal_id: t.dealId, user_id: t.userId, title: t.title, due_at: isoFuture(t.due),
        done_at: t.done ? iso(t.done) : null, created_by: t.userId, created_at: iso(t.created)
      }, trx);
      await ev(t.clientId, t.dealId, 'task', t.userId, { action: 'created', title: t.title, due_at: isoFuture(t.due) }, t.created);
      if (t.done) await ev(t.clientId, t.dealId, 'task', t.userId, { action: 'done', title: t.title }, t.done);
    };

    // Даты заявок: 34 — в текущем месяце (их видно в аналитике по умолчанию), 38 — за прошлые 5 недель
    const created = [];
    for (let i = 0; i < 34; i++) created.push(monthStart + (NOW - monthStart) * Math.pow(rnd(), 0.8));
    for (let i = 0; i < 38; i++) created.push(monthStart - rnd() * 35 * DAY);
    created.sort((a, b) => b - a);
    // Самые свежие — пара часов назад, чтобы были «Необработанные» и общий пул
    created[0] = NOW - 12 * MIN; created[1] = NOW - 35 * MIN; created[2] = NOW - 70 * MIN; created[3] = NOW - 2.5 * HOUR; created[4] = NOW - 4 * HOUR;

    for (let i = 0; i < created.length; i++) {
      const at = created[i];
      const age = (NOW - at) / DAY;
      const source = i === 0 || i === 3 ? 'instagram' : pick(SOURCES);
      const name = FIRST[i % FIRST.length] + ' ' + LAST[(i * 7) % LAST.length];
      const city = pick(CITIES);
      const [model, price] = pick(CHAIRS);
      const budget = price;
      const phone = '+99670' + String(2000000 + i * 37771).slice(0, 7);

      // Кто ведёт и на каком этапе
      let owner = pick(managers);
      let stage = 'Необработанные';
      if (i < 3) owner = null; // общий пул
      else if (i < 5) stage = 'Необработанные';
      else if (age < 2) {
        const r = rnd();
        stage = r < 0.5 ? 'В работе' : r < 0.75 ? 'Недозвон' : r < 0.92 ? 'Показ' : 'Необработанные';
      } else {
        const r = rnd();
        if (r < owner.sale) stage = 'Сделка';
        else if (r < owner.sale + 0.16) stage = 'Долговой ящик';
        else if (r < owner.sale + 0.30) stage = age < 12 ? 'Показ' : 'Долговой ящик';
        else if (r < owner.sale + 0.40) stage = 'Недозвон';
        else stage = 'В работе';
      }
      const accepted = owner && i >= 5;
      const respondAt = accepted ? at + Math.max(1, owner.resp * (0.4 + rnd() * 1.4)) * MIN : null;

      // Когда двигалась воронка
      const path = ['Необработанные'];
      if (stage !== 'Необработанные') path.push('В работе');
      if (stage === 'Недозвон' || (stage !== 'Необработанные' && stage !== 'В работе' && rnd() < 0.3)) path.push('Недозвон');
      if (['Показ', 'Сделка'].includes(stage) || (stage === 'Долговой ящик' && rnd() < 0.6)) path.push('Показ');
      if (['Сделка', 'Долговой ящик'].includes(stage)) path.push(stage);
      const span = Math.max(0, Math.min(NOW, at + Math.min(age, 2 + rnd() * 10) * DAY) - (respondAt || at));
      const stepAt = path.map((s, k) => (k === 0 ? at : (respondAt || at) + (span * k) / Math.max(1, path.length - 1) * (k === path.length - 1 ? 1 : 0.6 + rnd() * 0.3)));
      const lastAt = stepAt[stepAt.length - 1];
      const sold = stage === 'Сделка' ? lastAt : null;

      const showAt = stage === 'Показ' ? NOW + (1 + Math.floor(rnd() * 5)) * DAY + (11 + Math.floor(rnd() * 7)) * HOUR - (NOW % DAY) : null;
      const fields = { brand: model, budget_usd: budget, address: city };
      if (rnd() < 0.7 || stage === 'Сделка') fields.payment = pick(PAYMENTS);
      if (['Показ', 'Сделка'].includes(stage) || rnd() < 0.3) fields.show_type = pick(SHOW_TYPES);
      if (showAt) fields.show_at = fmtShow(showAt);
      if (rnd() < 0.6) fields.for_whom = pick(FOR_WHOM);
      const wish = pick(WISHES);
      if (wish) fields.requirements = wish;

      const sd = source === 'instagram' ? { post_type: rnd() < 0.6 ? 'reel' : 'post', post_url: 'https://www.instagram.com/p/firdaws' + (1000 + i) }
        : source === 'site' ? { utm: { utm_source: pick(['google', 'instagram', 'facebook']), utm_medium: 'cpc', utm_campaign: 'massage-chairs-december' }, page: '/catalog/' + model.toLowerCase().replace(/\s+/g, '-') }
          : null;

      const clientId = await insert('clients', {
        name, city, source, source_details: toJson(sd), owner_id: owner ? owner.id : null,
        instagram_username: source === 'instagram' ? FIRST[i % FIRST.length].toLowerCase() + '_' + (10 + i) : null,
        created_at: iso(at), updated_at: iso(lastAt)
      }, trx);
      await trx('client_phones').insert({ client_id: clientId, phone });
      if (rnd() < 0.3) await trx('client_tags').insert({ client_id: clientId, tag: pick(TAGS) });
      if (fields.payment === 'Рассрочка' && rnd() < 0.5) await trx('client_tags').insert({ client_id: clientId, tag: 'Рассрочка' }).onConflict().ignore();

      const dealId = await insert('deals', {
        client_id: clientId, stage_id: stages[stage].id, owner_id: owner ? owner.id : null, fields: toJson(fields), brand: model, budget_usd: budget,
        source, source_details: toJson(sd), created_at: iso(at), updated_at: iso(lastAt), stage_changed_at: iso(lastAt),
        assigned_at: owner ? iso(at + MIN) : null, accepted_at: accepted ? iso(at + 2 * MIN) : null, sla_deadline: null,
        assign_tries: toJson(owner ? [owner.id] : []), first_response_at: respondAt ? iso(respondAt) : null,
        sold_at: sold ? iso(sold) : null, closed_at: sold ? iso(sold) : null
      }, trx);
      summary.deals++;
      const uid = owner ? owner.id : null;

      await ev(clientId, null, 'system', null, { text: 'Клиент создан', source }, at);
      await ev(clientId, dealId, 'system', null, { text: 'Создана заявка', source }, at);
      if (owner) await ev(clientId, dealId, 'assign', null, { to: owner.id, to_name: owner.name, from: null, reason: 'По очереди' }, at + MIN);
      for (let k = 1; k < path.length; k++) {
        await ev(clientId, dealId, 'status', uid, { from: path[k - 1], to: path[k], from_id: stages[path[k - 1]].id, to_id: stages[path[k]].id }, stepAt[k]);
      }
      if (owner && rnd() < 0.35) await ev(clientId, dealId, 'note', uid, { text: pick(NOTES) }, (respondAt || at) + HOUR);

      // Переписка для WhatsApp, Instagram и сайта
      if (['instagram', 'whatsapp', 'site'].includes(source)) {
        const v = { model, budget, city };
        const conv = { client_id: clientId, channel: source, external_id: source === 'instagram' ? 'IG' + (900000 + i) : phone.replace('+', ''), mode: 'human' };
        const msgs = [{ dir: 'in', text: fill(pick(FIRST_MSG[source]), v), at }];
        if (respondAt) {
          msgs.push({ dir: 'out', text: fill(REPLY, v), at: respondAt });
          if (stage !== 'Недозвон' && rnd() < 0.8) {
            const k = Math.floor(rnd() * CLIENT_2.length);
            msgs.push({ dir: 'in', text: CLIENT_2[k], at: respondAt + (5 + rnd() * 90) * MIN });
            msgs.push({ dir: 'out', text: MANAGER_2[k], at: respondAt + (100 + rnd() * 60) * MIN });
          }
          if (stage === 'Сделка') msgs.push({ dir: 'in', text: 'Спасибо, кресло уже дома, всё отлично!', at: sold + DAY });
        }
        const shown = msgs.filter((m) => m.at <= NOW);
        const lastIn = shown.filter((m) => m.dir === 'in').pop();
        const unread = shown.length && shown[shown.length - 1].dir === 'in' && (NOW - shown[shown.length - 1].at) < 2 * DAY ? 1 : 0;
        const convId = await insert('conversations', {
          ...conv, unread, last_inbound_at: lastIn ? iso(lastIn.at) : null, last_message_at: iso(shown[shown.length - 1].at)
        }, trx);
        for (const m of shown) {
          await insert('messages', {
            conversation_id: convId, client_id: clientId, channel: source, direction: m.dir, author_type: m.dir === 'in' ? 'client' : 'manager',
            author_user_id: m.dir === 'out' ? uid : null, text: m.text, status: m.dir === 'out' ? 'read' : null, created_at: iso(m.at)
          }, trx);
          summary.messages++;
        }
      }

      // Звонки
      if (source === 'call') {
        await call({ clientId, dealId, userId: uid, direction: 'in', phone, at, status: owner ? 'answered' : 'missed', duration: owner ? 60 + Math.floor(rnd() * 200) : 0, result: owner ? 'Дозвонился, думает' : null, comment: owner ? 'Спрашивал про ' + model : null });
      }
      if (owner && accepted && stage !== 'Необработанные') {
        if (path.includes('Недозвон')) {
          const missAt = stepAt[path.indexOf('Недозвон')] - 10 * MIN;
          await call({ clientId, dealId, userId: uid, direction: 'out', phone, at: missAt, status: 'missed', result: 'Не дозвонился' });
          if (stage === 'Недозвон') await call({ clientId, dealId, userId: uid, direction: 'out', phone, at: missAt + 3 * HOUR, status: 'missed', result: 'Не дозвонился' });
        }
        if (stage !== 'Недозвон') {
          await call({ clientId, dealId, userId: uid, direction: 'out', phone, at: respondAt + 20 * MIN, status: 'answered', duration: 90 + Math.floor(rnd() * 420), result: pick(RESULTS_OK), comment: 'Пригласил на тест в шоурум' });
        }
        if (stage === 'Сделка') {
          await call({ clientId, dealId, userId: uid, direction: 'out', phone, at: sold - HOUR, status: 'answered', duration: 240 + Math.floor(rnd() * 300), result: 'Дозвонился, договорились', comment: 'Согласовали оплату и доставку' });
        }
        if (stage === 'Долговой ящик') {
          await call({ clientId, dealId, userId: uid, direction: 'out', phone, at: lastAt - 30 * MIN, status: 'answered', duration: 60 + Math.floor(rnd() * 120), result: 'Перезвонить позже', comment: 'Отложил покупку' });
        }
      }

      // Задачи: открытые — у всех незакрытых заявок, выполненные — в истории
      if (owner && accepted) {
        const created_ = (respondAt || at) + 30 * MIN;
        if (stage === 'Сделка') {
          await task({ clientId, dealId, userId: uid, title: 'Подтвердить доставку кресла', due: sold + DAY, done: Math.min(NOW, sold + DAY), created: sold });
          if (NOW - sold < 20 * DAY) await task({ clientId, dealId, userId: uid, title: 'Узнать, как кресло, попросить отзыв', due: sold + 14 * DAY, created: sold });
        } else {
          const plan = {
            'В работе': [['Отправить видео обзора кресла', 'Уточнить условия рассрочки', 'Пригласить на тест в шоурум'], -1.5, 1.5],
            'Недозвон': [['Перезвонить', 'Написать в WhatsApp, не берёт трубку'], -1, 0.5],
            'Показ': [['Подтвердить показ'], 0, 0],
            'Долговой ящик': [['Напомнить о новогодней акции', 'Перезвонить после зарплаты'], 3, 18],
            'Необработанные': [['Первый звонок клиенту'], -0.2, 0.2]
          }[stage];
          let due = NOW + (plan[1] + rnd() * (plan[2] - plan[1])) * DAY;
          if (stage === 'Показ') due = showAt - 2 * HOUR;
          // Часть задач — на сегодня, чтобы было видно счётчик «сегодня»
          if (stage === 'В работе' && rnd() < 0.4) due = NOW + (1 + rnd() * 5) * HOUR;
          await task({ clientId, dealId, userId: uid, title: pick(plan[0]), due, created: Math.min(created_, NOW - HOUR) });
          if (path.length > 2) await task({ clientId, dealId, userId: uid, title: 'Отправить прайс и фото', due: created_ + 2 * HOUR, done: created_ + HOUR, created: created_ });
        }
      }
      if (!owner && source !== 'call') {
        // Заявка в общем пуле: уведомление РОПу
        await trx('notifications').insert({ user_id: users.rop.id, type: 'lead.new', title: 'Новая заявка в общем пуле', body: name, link: toJson({ clientId, dealId }), created_at: iso(at) });
      }
    }

    // Повторная покупка: клиент вернулся за вторым креслом
    const repeat = await trx('clients').orderBy('id').offset(8).first();
    if (repeat) {
      const old = managers[0];
      const oldAt = NOW - 120 * DAY;
      const oldId = await insert('deals', {
        client_id: repeat.id, stage_id: stages['Сделка'].id, owner_id: old.id, fields: toJson({ brand: 'Relax Mini', budget_usd: 1100, payment: 'Наличные', for_whom: 'Для себя' }),
        brand: 'Relax Mini', budget_usd: 1100, source: 'whatsapp', created_at: iso(oldAt), updated_at: iso(oldAt + 3 * DAY), stage_changed_at: iso(oldAt + 3 * DAY),
        assigned_at: iso(oldAt), accepted_at: iso(oldAt), first_response_at: iso(oldAt + 5 * MIN), sold_at: iso(oldAt + 3 * DAY), closed_at: iso(oldAt + 3 * DAY), assign_tries: toJson([old.id])
      }, trx);
      await ev(repeat.id, oldId, 'system', null, { text: 'Создана заявка', source: 'whatsapp' }, oldAt);
      await ev(repeat.id, oldId, 'status', old.id, { from: 'Показ', to: 'Сделка' }, oldAt + 3 * DAY);
      await trx('client_tags').insert({ client_id: repeat.id, tag: 'Повторный' }).onConflict().ignore();
      summary.deals++;
    }

    // План продаж: текущий и прошлый месяц
    for (const [ms, factor] of [[NOW, 1], [monthStart - DAY, 0.9]]) {
      const d = new Date(ms);
      const month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const per = { aibek: [8, 22000], aizhan: [7, 19000], nurlan: [6, 16000], timur: [5, 13000], dinara: [4, 10000] };
      const plan = { month, team: { count: 0, amount: 0 }, managers: {} };
      for (const [login, [count, amount]] of Object.entries(per)) {
        const p = { count: Math.round(count * factor), amount: Math.round(amount * factor) };
        plan.managers[users[login].id] = p;
        plan.team.count += p.count;
        plan.team.amount += p.amount;
      }
      await trx('settings').insert({ key: 'sales_plan_' + month, value: toJson(plan) }).onConflict('key').merge();
    }
  });

  console.log(`Демо-данные добавлены: заявок ${summary.deals}, сообщений ${summary.messages}, звонков ${summary.calls}, задач ${summary.tasks}.`);
  console.log(`Логины: ${TEAM.map((t) => t[0]).join(', ')}. Пароль у всех: ${password}`);
  await db.destroy();
}

main().catch((err) => { console.error(err); process.exit(1); });
