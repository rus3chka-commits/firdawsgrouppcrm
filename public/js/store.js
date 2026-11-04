// Общее состояние интерфейса и простая шина событий между модулями
export const store = {
  me: null,
  users: [],
  stages: [],
  fields: [],
  features: {},
  sla_minutes: 5,
  sources: [],
  phone_lines: [] // номера компании (SIM-карты) для ручного режима звонков
};

const subs = new Map();
export function on(evt, fn) {
  if (!subs.has(evt)) subs.set(evt, new Set());
  subs.get(evt).add(fn);
  return () => subs.get(evt).delete(fn);
}
export function emit(evt, data) {
  for (const fn of subs.get(evt) || []) {
    try { fn(data); } catch (e) { console.error(e); }
  }
}

export const role = () => store.me && store.me.role;
export const isManager = () => role() === 'manager';
export const seesAll = () => role() === 'rop' || role() === 'admin';
export const isAdmin = () => role() === 'admin';

export function userById(id) { return store.users.find((u) => u.id === id) || null; }
export function userName(id) { const u = userById(id); return u ? u.name : (id ? '—' : 'Общий пул'); }
export function stageById(id) { return store.stages.find((s) => s.id === id) || null; }
export const activeStages = () => store.stages.filter((s) => s.active);
export const activeFields = () => store.fields.filter((f) => f.active);
export const managers = () => store.users.filter((u) => u.active && u.role === 'manager');

export const ROLE_NAMES = { manager: 'Менеджер', rop: 'РОП', admin: 'Администратор' };
export const SOURCE_NAMES = { whatsapp: 'WhatsApp', instagram: 'Instagram', call: 'Звонок', site: 'Сайт', manual: 'Вручную' };
export const lineName = (phone) => { const l = store.phone_lines.find((x) => x.phone === phone); return l && l.label ? l.label : phone; };
export const sourceName = (s) => SOURCE_NAMES[s] || s || '—';

// Краткое описание машины из полей заявки: «BYD Song Plus 2024»
export function carTitle(fields) {
  return [fields.brand, fields.model, fields.year].filter(Boolean).join(' ');
}
