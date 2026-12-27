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
import { EXTRA_POINTS_HREF, SHOP_POINTS_PERMISSION } from './extra-points/types.ts';
import { REFER_SELLER_HREF, SELLER_REFERRAL_PERMISSION } from './referrals/types.ts';
import { settingsViewKeys } from './settings/settings-nav.ts';
import { STORE_HOURS_HREF, STORE_HOURS_VIEW_PERMISSION } from './store-hours/types.ts';
import { STORE_PROFILE_VIEW_PERMISSION } from './store-profile/types.ts';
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
      id: 's_extra_points',
      icon: 'star',
      labelKey: 'nav.extraPoints',
      keywordsKey: 'nav.extraPointsWords',
      href: EXTRA_POINTS_HREF,
      group: 'marketing',
      // Taken from the session while shops cannot give extra points (extra-points-switch.ts).
      anyOf: [SHOP_POINTS_PERMISSION],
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
    // Before approval only (sellerNavItems).
    { id: 's_setup', icon: 'briefcase', labelKey: 'nav.setup', href: '/account-setup' },
  ],
};

const SETUP_ID = 's_setup';

/** Importing needs both keys (catalog design 14c); the menu config only holds one, so the filter checks both. */
const IMPORT_ID = 's_import';
const PRODUCT_EDIT_PERMISSION = 'catalog.own-product.edit';
const IMPORT_KEYS = ['catalog.own-import.run', PRODUCT_EDIT_PERMISSION] as const;

/** What a waiting seller may prepare now (ADR-0071 decision 2), as the API answers it. */
export interface OpenBeforeApproval {
  readonly products: boolean;
  readonly storeHours: boolean;
  readonly storeProfile: boolean;
}

export const NOTHING_OPEN: OpenBeforeApproval = {
  products: false,
  storeHours: false,
  storeProfile: false,
};

/** The items of `/settings` pages that open before approval, when there is no Settings item yet. */
export const PREPARE_ITEM_IDS: Readonly<Record<string, string>> = {
  'store-hours': 's_prepare_hours',
  'store-profile': 's_prepare_profile',
};

const PRODUCTS_ID = 's_products';
const prepareItems: readonly (NavItem & { readonly part: keyof OpenBeforeApproval })[] = [
  {
    id: 's_prepare_hours',
    part: 'storeHours',
    icon: 'clock',
    labelKey: 'settings.hub.link.store-hours',
    href: STORE_HOURS_HREF,
    anyOf: [STORE_HOURS_VIEW_PERMISSION],
  },
  {
    id: 's_prepare_profile',
    part: 'storeProfile',
    icon: 'store',
    labelKey: 'settings.hub.link.store-profile',
    href: '/settings/store-profile',
    anyOf: [STORE_PROFILE_VIEW_PERMISSION],
  },
];

/**
 * The items the shell shows. After approval every item but the setup one. Before it only what opens
 * (a link that can only bounce back is not shown): the setup, and for a waiting seller the pages the
 * API lets it prepare.
 */
export function sellerNavItems(
  accessState: 'pending' | 'approved' | 'rejected',
  permissionKeys: readonly string[],
  open: OpenBeforeApproval = NOTHING_OPEN,
): readonly NavItem[] {
  const held = new Set(permissionKeys);
  const visible = visibleNavItems(sellerNav, held);
  if (accessState !== 'approved') {
    const setup = visible.filter((item) => item.id === SETUP_ID);
    if (accessState === 'rejected') return setup;
    // The Products page opens before approval only to a member who may edit products.
    const products = open.products && held.has(PRODUCT_EDIT_PERMISSION);
    return [
      ...setup,
      ...visible.filter((item) => products && item.id === PRODUCTS_ID),
      ...visibleNavItems({ items: prepareItems.filter(({ part }) => open[part]) }, held),
    ];
  }
  return visible
    .filter((item) => item.id !== SETUP_ID)
    .filter((item) => item.id !== IMPORT_ID || IMPORT_KEYS.every((key) => held.has(key)));
}
