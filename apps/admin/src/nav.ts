import type { NavConfig } from '@mondapac/ui';
import { ANALYTICS_GROUP, analyticsNavItems } from './analytics/pages.ts';
import { settingsViewKeys } from './settings/settings-nav.ts';
import { SELLER_VIEW_PERMISSION } from './sellers/health-types.ts';
import { TAX_VIEW_PERMISSION } from './sellers/tax-registration-types.ts';
import { ADMIN_QUEUES } from './work-queue/queues.ts';

/** Every key that opens a queue: the Work queue item shows for an admin holding any of them. */
const INBOX_WORK_QUEUE_KEYS = [...new Set(ADMIN_QUEUES.map((queue) => queue.requires))];

// Admin nav config (panels IA 3.1). The menu is daily work; what is set once and changed rarely
// lives under Settings, one item pinned to the sidebar footer (the hub, settings/settings-nav.ts).
// Items of a phase that has not shipped are absent, not disabled; each item is added with its screen. Items sit under topic groups; a group with one
// visible item shows that item flat (navSections).
export const adminNav: NavConfig = {
  groups: [
    // Daily triage first: every queue that waits on an admin decision (john, 15 Nov 2026).
    { id: 'inbox', labelKey: 'nav.group.inbox', icon: 'inbox', compact: true },
    // Platform totals for a period, one page for each topic (analytics/pages.ts). Always a group, so
    // its Sales is never mistaken for the Sales group below.
    {
      id: ANALYTICS_GROUP,
      labelKey: 'nav.group.analytics',
      icon: 'chart',
      alwaysGroup: true,
    },
    { id: 'sales', labelKey: 'nav.group.sales', icon: 'clipboard' },
    // Delivery work under Sales' orders (john, 4 Dec 2026): Shipments and Pickups now; Delivery
    // costs joins in phase 5. Always a group, even while it holds one item.
    { id: 'fulfilment', labelKey: 'nav.group.fulfilment', icon: 'map-pin', alwaysGroup: true },
    { id: 'catalogue', labelKey: 'nav.group.catalogue', icon: 'package' },
    { id: 'sellers', labelKey: 'nav.group.sellers', icon: 'store' },
    { id: 'customers', labelKey: 'nav.group.customers', icon: 'users' },
    // Marketing: a page per subject (marketing plan), Promotions first.
    { id: 'marketing', labelKey: 'nav.group.marketing', icon: 'tag' },
    { id: 'accounting', labelKey: 'nav.group.accounting', icon: 'wallet' },
    // The plan builder (membership plan phase 0): the buyer club and the seller plans.
    { id: 'memberships', labelKey: 'nav.group.memberships', icon: 'star', alwaysGroup: true },
    { id: 'cms', labelKey: 'nav.group.cms', icon: 'layout' },
    // The security centre (SOC package 5; john 2026-11-15: a group of its own, Security first).
    { id: 'audit-logs', labelKey: 'nav.group.audit-logs', icon: 'lock', alwaysGroup: true },
  ],
  items: [
    { id: 'home', icon: 'home', labelKey: 'nav.home', href: '/' },
    // First in Inbox (john, 7 Dec 2026): the whole work queue, badge = queues that need action.
    {
      id: 'work-queue',
      icon: 'inbox',
      labelKey: 'nav.work-queue',
      href: '/work-queue',
      group: 'inbox',
      anyOf: [...INBOX_WORK_QUEUE_KEYS],
      badgeSource: 'work-queue',
    },
    {
      id: 'seller-requests',
      icon: 'store',
      labelKey: 'nav.seller-requests',
      href: '/sellers?tab=awaiting-review',
      group: 'inbox',
      anyOf: ['sellers.seller.view'],
      badgeSource: 'inbox-seller-requests',
    },
    // Sellers whose tax registration the business register does not confirm (tax section PR 1.2).
    {
      id: 'tax-checks',
      icon: 'receipt',
      labelKey: 'nav.tax-checks',
      href: '/sellers?taxCheck=open',
      group: 'inbox',
      // The page is the Sellers list, which needs its own key too.
      allOf: [[TAX_VIEW_PERMISSION, SELLER_VIEW_PERMISSION]],
      badgeSource: 'inbox-tax-checks',
    },
    {
      id: 'certificates',
      icon: 'shield-check',
      labelKey: 'nav.certificates',
      href: '/certificates',
      group: 'inbox',
      anyOf: ['certification.seller-certificate.view', 'certification.issuer.view'],
      badgeSource: 'inbox-certificates',
    },
    {
      id: 'review-queue',
      icon: 'inbox',
      labelKey: 'nav.review-queue',
      href: '/review',
      group: 'inbox',
      anyOf: ['catalog.product.view', 'promotions.promotion.manage'],
      badgeSource: 'inbox-review-queue',
    },
    {
      id: 'offer-reviews',
      icon: 'inbox',
      labelKey: 'nav.offer-reviews',
      href: '/offer-reviews',
      group: 'inbox',
      anyOf: ['catalog.product.view'],
      badgeSource: 'inbox-offer-reviews',
    },
    // The Diet review queue of food facts (diet and allergen DA3): legal claims, high-risk
    // allergens and the sample, checked against the pack label.
    {
      id: 'diet-reviews',
      icon: 'inbox',
      labelKey: 'nav.diet-reviews',
      href: '/diet-reviews',
      group: 'inbox',
      badgeSource: 'inbox-diet-reviews',
      anyOf: ['catalog.product.view'],
    },
    {
      id: 'price-holds',
      icon: 'clock',
      labelKey: 'nav.price-holds',
      href: '/price-holds',
      group: 'inbox',
      anyOf: ['pricing.price-hold.view'],
      badgeSource: 'inbox-price-holds',
    },
    {
      id: 'system-requests',
      icon: 'clipboard',
      labelKey: 'nav.system-requests',
      href: '/system-requests',
      group: 'inbox',
      anyOf: ['system-requests.request.view'],
      keywordsKey: 'palette.page.system-requests-words',
      badgeSource: 'system-requests',
    },
    // Built from the section's own page list, so its pages never disagree with their own check.
    ...analyticsNavItems(),
    {
      id: 'orders',
      icon: 'receipt',
      labelKey: 'nav.orders',
      href: '/orders',
      // Orders in the Needs action group (inbox-badges).
      badgeSource: 'orders',
      group: 'sales',
      anyOf: ['ordering.order.view'],
    },
    {
      id: 'shipments',
      icon: 'package',
      labelKey: 'nav.shipments',
      href: '/shipments',
      // Orders awaiting acceptance, delivery problems and uncollected pickups (work queue).
      badgeSource: 'shipments',
      group: 'fulfilment',
      anyOf: ['ordering.order.view'],
    },
    {
      id: 'pickups',
      icon: 'store',
      labelKey: 'nav.pickups',
      href: '/pickups',
      group: 'fulfilment',
      anyOf: ['ordering.order.view'],
    },
    {
      id: 'delivery-costs',
      icon: 'wallet',
      labelKey: 'nav.delivery-costs',
      href: '/delivery-costs',
      group: 'fulfilment',
      // The list of deliveries or the courier invoices, each on its own. The report over them is
      // Analytics > Delivery costs.
      anyOf: ['ordering.order.view', 'shipping.courier-invoice.view'],
      keywordsKey: 'palette.page.delivery-costs-words',
    },
    // The Transactions item goes between Shipments and Refunds when its page ships.
    {
      id: 'refunds',
      icon: 'wallet',
      labelKey: 'nav.refunds',
      href: '/refunds',
      group: 'sales',
      anyOf: ['ordering.order.view'],
    },
    {
      id: 'invoices',
      icon: 'file',
      labelKey: 'nav.invoices',
      href: '/invoices',
      group: 'sales',
      anyOf: ['ordering.order.view'],
    },
    {
      id: 'products',
      icon: 'package',
      labelKey: 'nav.products',
      href: '/catalog/products',
      group: 'catalogue',
      anyOf: ['catalog.product.view'],
    },
    {
      id: 'categories',
      icon: 'layout',
      labelKey: 'nav.categories',
      href: '/catalog/categories',
      group: 'catalogue',
      anyOf: ['catalog.category-tree.view'],
    },
    {
      id: 'attributes',
      icon: 'sliders',
      labelKey: 'nav.attributes',
      href: '/catalog/attributes',
      group: 'catalogue',
      anyOf: ['catalog.attribute.view'],
    },
    {
      id: 'feature-sets',
      icon: 'layout',
      labelKey: 'nav.feature-sets',
      href: '/catalog/attribute-sets',
      group: 'catalogue',
      anyOf: ['catalog.attribute.view'],
    },
    {
      id: 'variants',
      icon: 'columns',
      labelKey: 'nav.variants',
      href: '/catalog/variants',
      group: 'catalogue',
      anyOf: ['catalog.variant.view'],
    },
    {
      id: 'brands',
      icon: 'tag',
      labelKey: 'nav.brands',
      href: '/catalog/brands',
      group: 'catalogue',
      anyOf: ['catalog.brand.read'],
    },
    {
      id: 'tags',
      icon: 'star',
      labelKey: 'nav.tags',
      href: '/catalog/tags',
      group: 'catalogue',
      anyOf: ['catalog.topic.read'],
    },
    {
      id: 'business-activities',
      icon: 'store',
      labelKey: 'nav.business-activities',
      href: '/catalog/business-activities',
      group: 'catalogue',
      anyOf: ['catalog.business-activity.read'],
    },
    {
      id: 'sellers',
      icon: 'store',
      labelKey: 'nav.sellers',
      href: '/sellers',
      group: 'sellers',
      anyOf: ['sellers.seller.view'],
    },
    {
      id: 'customers',
      icon: 'users',
      labelKey: 'nav.customers',
      href: '/customers',
      group: 'customers',
      anyOf: ['customers.customers.view'],
    },
    {
      // Customers management phase 2a: the manual customer groups, under Customers.
      id: 'customer-groups',
      icon: 'users',
      labelKey: 'nav.customer-groups',
      href: '/customers/groups',
      group: 'customers',
      anyOf: ['customers.customers.view'],
    },
    {
      // Settings navigation design phase 2a: buyer account deletion requests are daily work, so
      // they sit under Customers (they were a page below Settings › Account deletion).
      id: 'deletion-requests',
      icon: 'trash',
      labelKey: 'nav.deletion-requests',
      href: '/customers/deletion-requests',
      group: 'customers',
      anyOf: ['customers.account-deletion-requests.view'],
    },
    {
      // Customers management phase 4a: customers who joined a seller by its invite link.
      id: 'customer-attributions',
      icon: 'shield-check',
      labelKey: 'nav.customer-attributions',
      href: '/customers/attributions',
      group: 'customers',
      anyOf: ['customers.customers.view'],
    },
    {
      id: 'review-moderation',
      icon: 'shield-check',
      labelKey: 'nav.review-moderation',
      href: '/reviews/moderation',
      group: 'customers',
      anyOf: ['reviews.moderation.queue'],
    },
    {
      // Marketing plan PR 0.3.
      id: 'promotions',
      icon: 'tag',
      labelKey: 'nav.promotions',
      href: '/promotions',
      group: 'marketing',
      anyOf: ['promotions.promotion.view'],
    },
    {
      // Marketing plan PR 1.4: the platform's codes and the coupons of customers.
      id: 'coupons',
      icon: 'tag',
      labelKey: 'nav.coupons',
      href: '/coupons',
      group: 'marketing',
      anyOf: ['promotions.promotion.view'],
    },
    {
      // Marketing plan PR 3.3: the reward for inviting a friend, and the referrals.
      id: 'buyer-referral',
      icon: 'tag',
      labelKey: 'nav.buyer-referral',
      href: '/buyer-referral',
      group: 'marketing',
      anyOf: ['promotions.referral.view'],
    },
    {
      // Marketing plan PR 3.7: the terms for a shop that invites a shop, and the referrals.
      id: 'seller-referral',
      icon: 'tag',
      labelKey: 'nav.seller-referral',
      href: '/seller-referral',
      group: 'marketing',
      anyOf: ['marketing.seller-referral.view'],
    },
    {
      // Marketing plan PR 6.2: the rates, rewards and name of the points.
      id: 'points-program',
      icon: 'tag',
      labelKey: 'nav.points-program',
      href: '/points-program',
      group: 'marketing',
      // Members alone (PR 6.6): the page sends them on.
      anyOf: ['loyalty.program.view', 'loyalty.member.view'],
    },
    {
      // Marketing plan PR 4.1: campaigns and, from there, the occasion calendar.
      id: 'campaigns',
      icon: 'tag',
      labelKey: 'nav.campaigns',
      href: '/campaigns',
      group: 'marketing',
      anyOf: ['marketing.campaign.view'],
    },
    {
      // Marketing plan PR 5.4: the emails to customers that go out by themselves.
      id: 'automatic-emails',
      icon: 'tag',
      labelKey: 'nav.automatic-emails',
      href: '/automatic-emails',
      group: 'marketing',
      anyOf: ['notifications.automatic-mail.view'],
    },
    {
      // Accounting PR 2.1: the keys of `src/accounting/types.ts`; each part needs its own.
      id: 'accounting-overview',
      icon: 'chart',
      labelKey: 'nav.accounting-overview',
      href: '/accounting',
      group: 'accounting',
      anyOf: [
        'commission-payouts.payout.view',
        'commission-payouts.settlement.view',
        'commission-payouts.dispute.view',
        'commission-payouts.money-check.view',
        'wallet.credit.view',
      ],
    },
    {
      id: 'payouts',
      icon: 'receipt',
      labelKey: 'nav.payouts',
      href: '/payouts',
      group: 'accounting',
      anyOf: ['commission-payouts.payout.view'],
      // Payouts waiting for approval (work queue).
      badgeSource: 'payouts',
    },
    {
      // Accounting PR 2.2: what stops money on its way to a seller.
      id: 'held-money',
      icon: 'lock',
      labelKey: 'nav.held-money',
      href: '/held-money',
      group: 'accounting',
      anyOf: ['commission-payouts.settlement.view'],
      // Active payout holds (work queue).
      badgeSource: 'held-money',
    },
    {
      id: 'payout-accounts',
      icon: 'wallet',
      labelKey: 'nav.payout-accounts',
      href: '/payout-accounts',
      group: 'accounting',
      anyOf: ['payments.connected-account.view'],
    },
    {
      id: 'disputes',
      icon: 'shield-check',
      labelKey: 'nav.disputes',
      href: '/disputes',
      group: 'accounting',
      anyOf: ['commission-payouts.dispute.view'],
      // Disputes with a reply due within 24 hours, or past due (work queue).
      badgeSource: 'disputes',
    },
    {
      // Accounting 1.4: the nightly checks of the books; the badge counts the open differences.
      id: 'money-checks',
      icon: 'clipboard',
      labelKey: 'nav.money-checks',
      href: '/money-checks',
      group: 'accounting',
      anyOf: ['commission-payouts.money-check.view'],
      badgeSource: 'money-checks',
    },
    {
      // Accounting 1.5: events of Stripe that were not applied; the badge counts what needs a person.
      id: 'stripe-events',
      icon: 'zap',
      labelKey: 'nav.stripe-events',
      href: '/stripe-events',
      group: 'accounting',
      anyOf: ['payments.stripe-event.view'],
      badgeSource: 'stripe-events',
    },
    {
      id: 'store-credit',
      icon: 'receipt',
      labelKey: 'nav.store-credit',
      href: '/store-credit',
      group: 'accounting',
      anyOf: ['wallet.credit.view'],
      // Credit requests waiting for a second admin (work queue).
      badgeSource: 'store-credit',
    },
    {
      // Accounting plan 2.3: the ledger rows of every seller.
      id: 'ledger',
      icon: 'receipt',
      labelKey: 'nav.ledger',
      href: '/ledger',
      group: 'accounting',
      anyOf: ['commission-payouts.settlement.view'],
    },
    {
      // Accounting 3.2: the files of every ended month for the accountant. Last in the group.
      id: 'month-end',
      icon: 'file',
      labelKey: 'nav.month-end',
      href: '/month-end',
      group: 'accounting',
      anyOf: ['reporting.month-end.view'],
    },
    {
      id: 'membership-programs',
      icon: 'star',
      labelKey: 'nav.membership-programs',
      href: '/memberships/programs',
      group: 'memberships',
      anyOf: ['memberships.plan.view'],
    },
    {
      id: 'membership-plans',
      icon: 'clipboard',
      labelKey: 'nav.membership-plans',
      href: '/memberships/plans',
      group: 'memberships',
      anyOf: ['memberships.plan.view'],
    },
    {
      id: 'membership-members',
      icon: 'users',
      labelKey: 'nav.membership-members',
      href: '/memberships/members',
      group: 'memberships',
      anyOf: ['memberships.member.view'],
    },
    {
      id: 'membership-library',
      icon: 'layout',
      labelKey: 'nav.membership-library',
      href: '/memberships/library',
      group: 'memberships',
      anyOf: ['memberships.plan.view'],
    },
    {
      id: 'content',
      icon: 'file',
      labelKey: 'nav.content',
      href: '/content',
      group: 'cms',
      anyOf: ['storefront.page.read'],
    },
    {
      id: 'blog',
      icon: 'file',
      labelKey: 'nav.blog',
      href: '/content/blog',
      group: 'cms',
      anyOf: ['blog.post.read'],
      // Posts in review that someone else wrote and sent, for a role that may review (PR 1.3).
      badgeSource: 'blog',
    },
    {
      id: 'sliders',
      icon: 'image',
      labelKey: 'nav.sliders',
      href: '/content/sliders',
      group: 'cms',
      anyOf: ['storefront.slide.read'],
    },
    {
      id: 'popups',
      icon: 'bell',
      labelKey: 'nav.popups',
      href: '/content/popups',
      group: 'cms',
      anyOf: ['storefront.popup.read'],
    },
    {
      id: 'showcases',
      icon: 'layout',
      labelKey: 'nav.showcases',
      href: '/content/showcases',
      group: 'cms',
      anyOf: ['storefront.showcase.read'],
    },
    {
      id: 'menus',
      icon: 'link',
      labelKey: 'nav.menus',
      href: '/content/menus',
      group: 'cms',
      anyOf: ['storefront.page.read'],
    },
    {
      id: 'mega-menus',
      icon: 'menu',
      labelKey: 'nav.mega-menus',
      href: '/content/mega-menus',
      group: 'cms',
      anyOf: ['storefront.mega-menu.read'],
    },
    {
      id: 'footer',
      icon: 'layout',
      labelKey: 'nav.footer',
      href: '/content/footer',
      group: 'cms',
      anyOf: ['storefront.footer.read'],
    },
    {
      id: 'translations',
      icon: 'file',
      labelKey: 'nav.translations',
      href: '/content/translations',
      group: 'cms',
      anyOf: ['languages.translation.edit'],
    },
    {
      id: 'security',
      icon: 'shield-check',
      labelKey: 'nav.security',
      href: '/security/alerts',
      group: 'audit-logs',
      anyOf: ['security.centre.view'],
    },
    {
      id: 'activity',
      icon: 'clock',
      labelKey: 'nav.activity',
      href: '/security/activity',
      group: 'audit-logs',
      anyOf: ['security.audit-log.view'],
    },
    {
      id: 'integrity',
      icon: 'list-checks',
      labelKey: 'nav.integrity',
      href: '/security/integrity',
      group: 'audit-logs',
      anyOf: ['security.audit-integrity.view'],
    },
    {
      // The last of the group: the audit log pages come before it.
      id: 'backups',
      icon: 'copy',
      labelKey: 'nav.backups',
      href: '/security/backups',
      group: 'audit-logs',
      anyOf: ['security.backups.view'],
    },
    {
      id: 'settings',
      icon: 'sliders',
      labelKey: 'nav.settings',
      href: '/settings',
      placement: 'footer',
      anyOf: settingsViewKeys,
    },
  ],
};
