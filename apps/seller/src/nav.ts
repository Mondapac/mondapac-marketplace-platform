import { CAMPAIGNS_HREF } from './campaigns/types.ts';
import { PERKS_VIEW_PERMISSIONS } from './customers/perk-access.ts';
import {
  CUSTOMERS_VIEW_PERMISSION,
  EXCLUSIVE_PERKS_HREF,
  INVITE_CUSTOMERS_HREF,
  INVITE_LINK_PERMISSION,
} from './customers/types.ts';
import { DISCOUNTS_HREF, DISCOUNTS_MANAGE } from './discounts/types.ts';
import { PAYOUT_ACCOUNT_PATH, PAYOUT_VIEW_PERMISSION } from './payout/types.ts';
import { REFER_SELLER_HREF, SELLER_REFERRAL_PERMISSION } from './referrals/types.ts';
import { settingsViewKeys } from './settings/settings-nav.ts';
import { SELLER_QUEUES } from './work-queue/queues.ts';
import { visibleNavItems, type NavConfig, type NavItem } from '@mondapac/ui';

/** Every key that opens a task: the Today's tasks item shows for a member holding any of them. */
const TASK_KEYS = [...new Set(SELLER_QUEUES.map((queue) => queue.requires))];

// Seller nav config (panels IA 3.2). The menu is daily work; what is set once and changed rarely
// lives under Settings, one item pinned to the sidebar footer (the hub, settings/settings-nav.ts).
// Personal account pages (profile, security, sessions) are in the account menu only. Items of a
// phase that has not shipped are absent, not disabled; each item is added with its screen. Items
// sit under topic groups; a group with one visible item shows that item flat (navSections).
export const sellerNav: NavConfig = {
  groups: [
    // Menu order (john, 26 Nov 2026, Marketing added 24 Dec 2026): Dashboard, Orders, Catalogue,
    // Marketing, Requests, Customers, Performance, Accounting. The order of the items below sets
    // the menu order; a group takes the place of its first visible item. Marketing holds what
    // brings buyers to the store; Requests holds what the seller sent and waits on.
    { id: 'sales', labelKey: 'nav.group.sales', icon: 'clipboard' },
    { id: 'catalogue', labelKey: 'nav.group.catalogue', icon: 'store' },
    { id: 'marketing', labelKey: 'nav.group.marketing', icon: 'tag' },
    { id: 'requests', labelKey: 'nav.group.requests', icon: 'inbox' },
    // Customers and Reviews (two items, so the group shows as a group).
    { id: 'customers', labelKey: 'nav.group.customers', icon: 'users' },
    { id: 'accounting', labelKey: 'nav.group.accounting', icon: 'wallet' },
  ],
  items: [
    { id: 's_home', icon: 'home', labelKey: 'nav.home', href: '/' },
    // Right under Dashboard (john, 7 Dec 2026): the store's own work, badge = tasks that need you.
    {
      id: 's_tasks',
      icon: 'inbox',
      labelKey: 'nav.tasks',
      href: '/tasks',
      anyOf: [...TASK_KEYS],
      badgeSource: 'tasks',
    },
    {
      id: 's_orders',
      icon: 'clipboard',
      labelKey: 'nav.orders',
      href: '/orders',
      group: 'sales',
      anyOf: ['ordering.seller-order.view'],
    },
    {
      id: 's_products',
      icon: 'package',
      labelKey: 'nav.products',
      href: '/products',
      group: 'catalogue',
      anyOf: ['catalog.own-product.view'],
    },
    {
      id: 's_offers',
      icon: 'tag',
      labelKey: 'nav.offers',
      href: '/offers',
      group: 'catalogue',
      anyOf: ['catalog.own-product.view'],
    },
    {
      id: 's_import',
      icon: 'file',
      labelKey: 'nav.import',
      href: '/products/import',
      group: 'catalogue',
      // The menu takes any one key; the import needs both (see `IMPORT_KEYS`), checked in sellerNavItems.
      anyOf: ['catalog.own-import.run'],
    },
    {
      id: 's_discounts',
      icon: 'zap',
      labelKey: 'nav.discounts',
      keywordsKey: 'nav.discountsWords',
      href: DISCOUNTS_HREF,
      group: 'marketing',
      anyOf: [DISCOUNTS_MANAGE],
    },
    {
      id: 's_campaigns',
      icon: 'flag',
      labelKey: 'nav.campaigns',
      keywordsKey: 'nav.campaignsWords',
      href: CAMPAIGNS_HREF,
      group: 'marketing',
      anyOf: [DISCOUNTS_MANAGE],
    },
    {
      id: 's_invite_customers',
      icon: 'link',
      labelKey: 'nav.inviteCustomers',
      keywordsKey: 'nav.inviteCustomersWords',
      href: INVITE_CUSTOMERS_HREF,
      group: 'marketing',
      anyOf: [INVITE_LINK_PERMISSION],
    },
    {
      id: 's_perks',
      icon: 'star',
      labelKey: 'nav.exclusivePerks',
      keywordsKey: 'nav.exclusivePerksWords',
      href: EXCLUSIVE_PERKS_HREF,
      group: 'marketing',
      // The discount and cashback cards need the promotions key, the commission card the earnings
      // key; each card hides on its own key.
      anyOf: PERKS_VIEW_PERMISSIONS,
    },
    {
      id: 's_refer_seller',
      icon: 'briefcase',
      labelKey: 'nav.referSeller',
      keywordsKey: 'nav.referSellerWords',
      href: REFER_SELLER_HREF,
      group: 'marketing',
      // Taken from the session while the store has nothing to see there (referral-program-switch.ts).
      anyOf: [SELLER_REFERRAL_PERMISSION],
    },
    {
      id: 's_categories',
      icon: 'layout',
      labelKey: 'nav.categories',
      href: '/category-proposals',
      group: 'requests',
      anyOf: ['catalog.own-category.propose'],
    },
    {
      id: 's_suggestions',
      icon: 'inbox',
      labelKey: 'nav.suggestions',
      href: '/value-suggestions',
      group: 'requests',
      anyOf: ['catalog.own-product.view'],
    },
    {
      id: 's_tag_suggestions',
      icon: 'tag',
      labelKey: 'nav.tagSuggestions',
      href: '/tag-suggestions',
      group: 'requests',
      anyOf: ['catalog.own-product.view'],
    },
    {
      id: 's_customers',
      icon: 'users',
      labelKey: 'nav.customers',
      href: '/customers',
      group: 'customers',
      anyOf: [CUSTOMERS_VIEW_PERMISSION],
    },
    {
      id: 's_reviews',
      icon: 'star',
      labelKey: 'nav.reviews',
      href: '/reviews',
      group: 'customers',
      anyOf: ['reviews.seller.view'],
    },
    // Own-resources route (no permission key): shown to every approved seller (health only informs).
    {
      id: 's_performance',
      icon: 'shield-check',
      labelKey: 'nav.performance',
      href: '/performance',
    },
    {
      id: 's_earnings',
      icon: 'receipt',
      labelKey: 'nav.earnings',
      href: '/earnings',
      group: 'accounting',
      anyOf: ['commission-payouts.earnings.view'],
    },
    {
      id: 's_payout',
      icon: 'wallet',
      labelKey: 'nav.payoutAccount',
      // The palette found this page by these words while it was a Settings page.
      keywordsKey: 'nav.payoutAccountWords',
      href: PAYOUT_ACCOUNT_PATH,
      group: 'accounting',
      anyOf: [PAYOUT_VIEW_PERMISSION],
    },
    {
      id: 's_settings',
      icon: 'sliders',
      labelKey: 'nav.settings',
      href: '/settings',
      placement: 'footer',
      anyOf: settingsViewKeys,
    },
    // The only item before approval (sellerNavItems).
    { id: 's_setup', icon: 'briefcase', labelKey: 'nav.setup', href: '/account-setup' },
  ],
};

const SETUP_ID = 's_setup';

/** Importing needs both keys (catalog design 14c); the menu config only holds one, so the filter checks both. */
const IMPORT_ID = 's_import';
const IMPORT_KEYS = ['catalog.own-import.run', 'catalog.own-product.edit'] as const;

/**
 * The items the shell shows. Every page but the setup pages sends a seller who is not approved
 * yet to `/account-setup`, so before approval the setup item is the only one (a link that can
 * only bounce back is not shown); after approval it is the one item hidden.
 */
export function sellerNavItems(
  accessState: 'pending' | 'approved' | 'rejected',
  permissionKeys: readonly string[],
): readonly NavItem[] {
  const held = new Set(permissionKeys);
  return visibleNavItems(sellerNav, held)
    .filter((item) => (accessState === 'approved' ? item.id !== SETUP_ID : item.id === SETUP_ID))
    .filter((item) => item.id !== IMPORT_ID || IMPORT_KEYS.every((key) => held.has(key)));
}
