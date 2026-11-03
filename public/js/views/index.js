// Разделы CRM и кому они доступны. Меню строится из этого списка.
// Доступ к данным всё равно проверяет сервер — скрытие пункта меню лишь удобство.
const ALL = ['manager', 'rop', 'admin'];
const LEAD = ['rop', 'admin'];

export const VIEWS = [
  { path: 'kanban', title: 'Воронка', icon: 'kanban', roles: ALL, load: () => import('./kanban.js') },
  { path: 'inbox', title: 'Входящие', icon: 'inbox', roles: ALL, badge: 'inbox', load: () => import('./inbox.js') },
  { path: 'deals', title: 'Заявки', icon: 'list', roles: ALL, load: () => import('./deals.js') },
  { path: 'tasks', title: 'Задачи', icon: 'tasks', roles: ALL, badge: 'tasks', load: () => import('./tasks.js') },
  { path: 'calls', title: 'Звонки', icon: 'phone', roles: ALL, load: () => import('./calls.js') },
  { path: 'distribution', title: 'Распределение', icon: 'swap', roles: LEAD, group: 'Управление', load: () => import('./distribution.js') }
];
