import { groupsWithPages } from './pages-in.mjs';

// The groups of the panel menu, in its order and with its icons (apps/admin/src/nav.ts). The pages of
// a group are the files in its folder: a new page needs no line here.
export const admin = groupsWithPages([
  { label: 'Get started', icon: 'flag', folder: 'admin/get-started' },
  { label: 'Inbox', icon: 'inbox', folder: 'admin/inbox' },
  { label: 'Analytics', icon: 'chart', folder: 'admin/analytics' },
  { label: 'Sales', icon: 'clipboard', folder: 'admin/sales' },
  { label: 'Fulfilment', icon: 'map-pin', folder: 'admin/fulfilment' },
  { label: 'Catalog', icon: 'package', folder: 'admin/catalog' },
  { label: 'Sellers', icon: 'store', folder: 'admin/sellers' },
  { label: 'Customers', icon: 'users', folder: 'admin/customers' },
  { label: 'Marketing', icon: 'tag', folder: 'admin/marketing' },
  { label: 'Accounting', icon: 'wallet', folder: 'admin/accounting' },
  { label: 'Memberships', icon: 'star', folder: 'admin/memberships' },
  { label: 'Content', icon: 'layout', folder: 'admin/content' },
  { label: 'Audit Logs', icon: 'lock', folder: 'admin/audit-logs' },
  { label: 'Settings', icon: 'sliders', folder: 'admin/settings' },
]);
