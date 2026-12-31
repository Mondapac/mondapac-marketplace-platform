import { auditField, defineAuditAction } from '@mondapac/shared-kernel';

// The audited actions of lists, registered at boot with
// `registerAuditActions('lists', LISTS_AUDIT_ACTIONS)`. Ids, codes and booleans only: never a
// filter name or payload. The actor is the account of the context.

/** The audit target type of a saved filter. */
export const LISTS_SAVED_FILTER_TARGET = 'lists.saved-filter';

/**
 * The lists that have saved filters, as audit codes. Audit enums are closed, so a module that
 * registers a list adds its key here too; a test fails for a registered list that is missing.
 */
export const LISTS_AUDIT_LIST_KEYS = [
  'admin.catalog.products',
  'seller.catalog.products',
  'admin.ordering.orders',
  'seller.ordering.orders',
  'admin.ordering.shipments',
  'admin.ordering.pickups',
  'admin.ordering.delivery-costs',
  'admin.ordering.refunds',
  'admin.ordering.documents',
  'admin.system-requests.requests',
  'admin.certification.issuer-requests',
  'admin.certification.review-queue',
  'admin.sellers.health-queue',
  'admin.sellers.list',
  'admin.sellers.seller-activity',
  'admin.sellers.activity-requests',
  'seller.reviews.list',
  'admin.commission-payouts.held-money',
  'admin.commission-payouts.payouts',
  'admin.commission-payouts.disputes',
  'admin.commission-payouts.money-differences',
  'admin.commission-payouts.seller-ledger',
  'admin.commission-payouts.ledger',
  'admin.commission-payouts.seller-holds',
  'admin.commission-payouts.payout-orders',
  'admin.payments.connected-accounts',
  'admin.payments.stripe-events',
  'admin.wallet.credit-requests',
  'admin.memberships.members',
  'admin.loyalty.members',
  'admin.customers.deletion-requests',
  'admin.blog.posts',
  'admin.blog.tags',
  'admin.storefront.pages',
  'admin.storefront.popups',
  'admin.storefront.showcases',
  'admin.storefront.sliders',
  'admin.assistant.insights',
  'admin.catalog.variants',
  'admin.catalog.variant-requests',
  'admin.catalog.attributes',
  'admin.catalog.attribute-changes',
  'admin.catalog.category-changes',
  'admin.catalog.products-missing-details',
  'admin.catalog.attribute-suggestions',
  'admin.catalog.brands',
  'admin.catalog.unlinked-brand-names',
  'admin.catalog.business-activities',
  'admin.catalog.tags',
  'admin.catalog.tag-suggestions',
  'admin.catalog.category-proposals',
  'admin.catalog.review-queue',
  'admin.catalog.offer-changes',
  'admin.catalog.offer-post-reviews',
  'admin.catalog.diet-reviews',
  'seller.catalog.attribute-suggestions',
  'seller.catalog.topic-suggestions',
  'seller.commission-payouts.payouts',
  'seller.commission-payouts.payout-orders',
  'admin.reviews.moderation',
  'admin.security.alerts',
  'admin.security.audit-integrity',
  'admin.security.audit-log',
  'admin.pricing.price-holds',
  'admin.languages.translations',
  'admin.settings.blocked-words',
  'admin.shipping.courier-invoices',
  'admin.shipping.courier-invoice-lines',
  'admin.promotions.promotions',
  'admin.promotions.reviews',
  'admin.promotions.coupons',
  'admin.promotions.referrals',
  'admin.promotions.free-delivery-areas',
  'admin.promotions.free-delivery-sellers',
  'seller.promotions.promotions',
  'admin.marketing.campaigns',
  'admin.marketing.seller-referrals',
  'admin.dashboard.seller-map-postcodes',
  'admin.reporting.seller-tax',
  'admin.notifications.mail-texts',
  'admin.security.backups',
] as const;
export type ListsAuditListKey = (typeof LISTS_AUDIT_LIST_KEYS)[number];

const listKey = auditField.enumOf(LISTS_AUDIT_LIST_KEYS);
const visibility = auditField.enumOf(['me', 'everyone'] as const);

/** A filter was saved for everyone in a list. */
export const ListsFilterSharedAudit = defineAuditAction({
  action: 'lists.saved-filter.shared',
  targetType: LISTS_SAVED_FILTER_TARGET,
  actors: ['authenticated'],
  after: { listKey, visibility },
});

/** A filter that is, or was, shared with everyone was renamed or moved between me and everyone. */
export const ListsFilterChangedAudit = defineAuditAction({
  action: 'lists.saved-filter.changed',
  targetType: LISTS_SAVED_FILTER_TARGET,
  actors: ['authenticated'],
  before: { visibility },
  after: {
    listKey,
    visibility,
    renamed: auditField.boolean(),
    ownedByActor: auditField.boolean(),
  },
});

/** A filter that was shared with everyone was deleted. */
export const ListsFilterRemovedAudit = defineAuditAction({
  action: 'lists.saved-filter.removed',
  targetType: LISTS_SAVED_FILTER_TARGET,
  actors: ['authenticated'],
  before: { listKey, visibility },
  after: { ownedByActor: auditField.boolean() },
});

export const LISTS_AUDIT_ACTIONS = [
  ListsFilterSharedAudit,
  ListsFilterChangedAudit,
  ListsFilterRemovedAudit,
] as const;
