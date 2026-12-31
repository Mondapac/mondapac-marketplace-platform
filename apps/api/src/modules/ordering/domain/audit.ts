import { auditField, defineAuditAction } from '@mondapac/shared-kernel';
import { LOSS_BEARERS, LOSS_REASON_CODES } from './reason-codes';
import { ADMIN_REFUND_REASONS, REFUND_REASONS } from './refund';

// The audited actions of refunds (tax step 3; Hassan M3), registered at boot with
// `registerAuditActions('ordering', ORDERING_AUDIT_ACTIONS)`. Ids, codes, counts and money only:
// never a Stripe id, a card detail or a customer's name.

/** The audit target type of a refund; the target id is the refund id. */
export const REFUND_TARGET = 'ordering.refund';

/** An admin asked for a refund: it is written, with the refunded sum raised, before Stripe. */
export const RefundRequested = defineAuditAction({
  action: 'ordering.refund.requested',
  targetType: REFUND_TARGET,
  // The system: the deadline job's refund of a seller order its seller never answered.
  actors: ['authenticated', 'system'],
  after: {
    sellerOrderId: auditField.id(),
    amount: auditField.money(),
    /** The part of `amount` that goes back as store credit; null when all of it goes to the card. */
    credit: auditField.optional(auditField.money()),
    /** Null when the refund reverses no tax (a zero rate). */
    tax: auditField.optional(auditField.money()),
    reason: auditField.enumOf(REFUND_REASONS),
    /** Who bears the loss: the seller (reversed in its ledger) or the platform (nothing posted). */
    lossBearer: auditField.enumOf(LOSS_BEARERS),
    /** Null for a seller-borne refund; the closed-list code when the platform bears it. */
    lossReasonCode: auditField.optional(auditField.enumOf(LOSS_REASON_CODES)),
    lineCount: auditField.integer(),
  },
});

/** Stripe's answer settled the refund: succeeded with its credit note, or failed. */
export const RefundSettled = defineAuditAction({
  action: 'ordering.refund.settled',
  targetType: REFUND_TARGET,
  actors: ['authenticated', 'system'],
  after: {
    outcome: auditField.enumOf(['succeeded', 'failed'] as const),
    creditNoteId: auditField.optional(auditField.id()),
  },
});

/** The audit target type of a refund cap; the target id is the cap's row. */
export const REFUND_LIMIT_TARGET = 'ordering.seller-refund-limit';

const limitFields = {
  maxCount: auditField.integer(),
  maxAmount: auditField.money(),
};

/**
 * An admin set the Market's default cap or a seller's own (decision 6; Hassan F2). The target is
 * the cap's row; `before` is null on a first set.
 */
export const RefundLimitSet = defineAuditAction({
  action: 'ordering.refund-limit.set',
  targetType: REFUND_LIMIT_TARGET,
  actors: ['authenticated'],
  before: {
    maxCount: auditField.optional(auditField.integer()),
    maxAmount: auditField.optional(auditField.money()),
  },
  after: {
    ...limitFields,
    scope: auditField.enumOf(['market', 'seller'] as const),
    sellerId: auditField.optional(auditField.id()),
    version: auditField.integer(),
    /** The admin's two-step proof spent on this change (BUG-006). */
    stepUpSessionId: auditField.id(),
    stepUpVerifiedAt: auditField.instant(),
  },
});

/** An admin removed a seller's own cap: the Market default is in force again. */
export const RefundLimitRemoved = defineAuditAction({
  action: 'ordering.refund-limit.removed',
  targetType: REFUND_LIMIT_TARGET,
  actors: ['authenticated'],
  before: { ...limitFields, sellerId: auditField.id() },
  /** The admin's two-step proof spent on this removal (BUG-006). */
  after: { stepUpSessionId: auditField.id(), stepUpVerifiedAt: auditField.instant() },
});

/** The audit target type of an order; the target id is the order id. */
export const ORDER_TARGET = 'ordering.order';

/**
 * An admin cancelled a paid order before any seller started on it (order detail decision 1):
 * one refund of everything left per seller order, each also audited as `refund.requested`.
 */
export const OrderCancelRequested = defineAuditAction({
  action: 'ordering.order.cancel-requested',
  targetType: ORDER_TARGET,
  actors: ['authenticated'],
  after: {
    /** The sum of the refunds written. */
    amount: auditField.money(),
    reason: auditField.enumOf(ADMIN_REFUND_REASONS),
    lossBearer: auditField.enumOf(LOSS_BEARERS),
    lossReasonCode: auditField.optional(auditField.enumOf(LOSS_REASON_CODES)),
    refundCount: auditField.integer(),
  },
});

/** An admin wrote an internal note on an order (order detail decision 3). Never the text. */
export const OrderNoteAdded = defineAuditAction({
  action: 'ordering.order.note-added',
  targetType: ORDER_TARGET,
  actors: ['authenticated'],
  after: {
    noteId: auditField.id(),
    length: auditField.integer(),
  },
});

/** The audit target type of a seller order; the target id is the seller order id. */
export const SELLER_ORDER_TARGET = 'ordering.seller-order';

/**
 * A seller member wrote a note on its own seller order (order detail decision 3). Never the text.
 */
export const SellerOrderNoteAdded = defineAuditAction({
  action: 'ordering.seller-order.note-added',
  targetType: SELLER_ORDER_TARGET,
  actors: ['authenticated'],
  after: {
    noteId: auditField.id(),
    length: auditField.integer(),
  },
});

/** The audit target type of a saved filter of an order list. */
export const ORDERING_SAVED_FILTER_TARGET = 'ordering.saved-filter';

const savedFilterVisibility = auditField.enumOf(['me', 'everyone'] as const);

/** The lists whose filters can be shared with everyone (the admin ones, see `saved-view-lists.ts`). */
export const SAVED_FILTER_AUDIT_LISTS = [
  'admin.ordering.orders',
  'admin.ordering.shipments',
  'admin.ordering.pickups',
  'admin.ordering.delivery-costs',
  'admin.ordering.refunds',
  'admin.ordering.documents',
] as const;
export type SavedFilterAuditList = (typeof SAVED_FILTER_AUDIT_LISTS)[number];
const savedFilterList = auditField.enumOf(SAVED_FILTER_AUDIT_LISTS);

/** An admin saved an order filter for everyone. The name is not audited: ids and codes only. */
export const SavedFilterSharedAudit = defineAuditAction({
  action: 'ordering.saved-filter.shared',
  targetType: ORDERING_SAVED_FILTER_TARGET,
  actors: ['authenticated'],
  after: { listKey: savedFilterList, visibility: savedFilterVisibility },
});

/**
 * An admin changed an order filter that is, or was, shared with everyone: renamed it or moved it
 * between "me" and "everyone". `ownedByActor` is false when an admin with the share key changed
 * somebody else's filter.
 */
export const SavedFilterChangedAudit = defineAuditAction({
  action: 'ordering.saved-filter.changed',
  targetType: ORDERING_SAVED_FILTER_TARGET,
  actors: ['authenticated'],
  before: { visibility: savedFilterVisibility },
  after: {
    listKey: savedFilterList,
    visibility: savedFilterVisibility,
    renamed: auditField.boolean(),
    ownedByActor: auditField.boolean(),
  },
});

/** An admin deleted an order filter that was shared with everyone. */
export const SavedFilterRemovedAudit = defineAuditAction({
  action: 'ordering.saved-filter.removed',
  targetType: ORDERING_SAVED_FILTER_TARGET,
  actors: ['authenticated'],
  before: { listKey: savedFilterList, visibility: savedFilterVisibility },
  after: { ownedByActor: auditField.boolean() },
});

/** The audit target type of the ship-to retention setting; the target id is the setting's row. */
export const SHIP_TO_RETENTION_TARGET = 'ordering.ship-to-retention';

/**
 * An admin set the Market's ship-to retention (owner decision 2026-11-15), after a fresh two-step
 * code; the row names the proof. `before` is null on a first set (the Market was off, 24 months).
 */
export const ShipToRetentionChanged = defineAuditAction({
  action: 'ordering.ship-to-retention.changed',
  targetType: SHIP_TO_RETENTION_TARGET,
  actors: ['authenticated'],
  before: {
    enabled: auditField.optional(auditField.boolean()),
    months: auditField.optional(auditField.integer()),
  },
  after: {
    enabled: auditField.boolean(),
    months: auditField.integer(),
    version: auditField.integer(),
    stepUpSessionId: auditField.id(),
    stepUpVerifiedAt: auditField.instant(),
  },
});

/**
 * One run of the daily purge of a Market with the retention on: how many sealed ship-to it
 * cleared, under which setting and cutoff. A count only: no order id, no address.
 */
export const ShipToPurged = defineAuditAction({
  action: 'ordering.ship-to.purged',
  targetType: SHIP_TO_RETENTION_TARGET,
  actors: ['system'],
  after: {
    months: auditField.integer(),
    cutoff: auditField.instant(),
    cleared: auditField.integer(),
    /** False when the run stopped at its batch bound: the next run goes on. */
    complete: auditField.boolean(),
  },
});

/**
 * An admin changed how long new orders wait for their card payment, after a two-step code for this
 * change. Version 0 before is the value of the code. The reason is kept with the change, in
 * `ordering.payment_window_versions`: an audit row holds no free text.
 */
export const PaymentWindowChanged = defineAuditAction({
  action: 'ordering.payment-window.changed',
  targetType: 'ordering.payment-window',
  targetId: auditField.enumOf(['payment-window'] as const),
  actors: ['authenticated'],
  before: { minutes: auditField.integer(), version: auditField.integer() },
  after: {
    minutes: auditField.integer(),
    version: auditField.integer(),
    stepUpSessionId: auditField.id(),
    stepUpVerifiedAt: auditField.instant(),
  },
});

/**
 * An admin gave the buyer of a ready pickup order a new pickup code (BUG-016), after a fresh
 * two-step code. The target is the seller order. Never the code, never a hash.
 */
export const PickupCodeReissued = defineAuditAction({
  action: 'ordering.pickup-code.reissued',
  targetType: SELLER_ORDER_TARGET,
  actors: ['authenticated'],
  after: {
    orderId: auditField.id(),
    stepUpSessionId: auditField.id(),
    stepUpVerifiedAt: auditField.instant(),
  },
});

/** The reasons an admin gives when marking a delivery flag as checked. */
export const DELIVERY_CHECK_REASONS = [
  'delivered-confirmed',
  'cancelled-confirmed',
  'handled-outside',
  'false-alarm',
  // Only for `carrier-unknown`: the courier says it holds nothing, so another may be booked.
  'not-booked',
] as const;

/**
 * An admin checked a delivery flag the system could not settle (`carrier-unknown`,
 * `cancel-unknown`) and cleared it, with a reason from a fixed list. Books and cancels nothing.
 * The target is the seller order.
 */
export const DeliveryFlagChecked = defineAuditAction({
  action: 'ordering.delivery-flag.checked',
  targetType: SELLER_ORDER_TARGET,
  actors: ['authenticated'],
  before: { attention: auditField.enumOf(['carrier-unknown', 'cancel-unknown'] as const) },
  after: {
    orderId: auditField.id(),
    reason: auditField.enumOf(DELIVERY_CHECK_REASONS),
  },
});

/** The attentions an admin can rebook, and what a rebook can come to. */
export const DELIVERY_REBOOK_OUTCOMES = ['booked', 'no-carrier', 'unknown'] as const;

/**
 * An admin booked another courier for a part (Fulfilment phase 6), after a fresh two-step code. The
 * flag it had before, how the booking came out, and the proof spent. The target is the seller order.
 * No address, no fleet reference, no price.
 */
export const DeliveryRebooked = defineAuditAction({
  action: 'ordering.delivery.rebooked',
  targetType: SELLER_ORDER_TARGET,
  actors: ['authenticated'],
  before: {
    attention: auditField.enumOf(['no-carrier', 'carrier-exception', 'carrier-cancelled'] as const),
  },
  after: {
    orderId: auditField.id(),
    outcome: auditField.enumOf(DELIVERY_REBOOK_OUTCOMES),
    stepUpSessionId: auditField.id(),
    stepUpVerifiedAt: auditField.instant(),
  },
});

/** The audit target type of a customer's data an admin exported; the target id is the account id. */
export const CUSTOMER_ACCOUNT_TARGET = 'ordering.customer-account';

/**
 * An admin exported the refunds of one customer's orders from the customer page (customers
 * management phase 2b). The format, how many rows and the step-up proof spent; no refund data.
 */
export const CustomerRefundsExported = defineAuditAction({
  action: 'ordering.customer-refunds.exported',
  targetType: CUSTOMER_ACCOUNT_TARGET,
  actors: ['authenticated'],
  after: {
    format: auditField.enumOf(['csv', 'xlsx'] as const),
    rowCount: auditField.integer(),
    stepUpSessionId: auditField.id(),
    stepUpVerifiedAt: auditField.instant(),
  },
});

/** The audit target type of an export of the admin Sales lists. */
export const SALES_LIST_EXPORT_TARGET = 'ordering.sales-list-export';
/** The admin Sales lists whose file can hold the names and emails of customers. */
export const SALES_LIST_EXPORTS = [
  'shipments',
  'order-parts',
  'order-confirmations',
  'credit-notes',
  'refunds',
  'delivery-costs',
] as const;
export type SalesListExportName = (typeof SALES_LIST_EXPORTS)[number];

/**
 * An admin took a Sales list out as a file. The list, the format, how many rows, how they were picked
 * and whether the customer column (name and email) was asked for: the cells stay empty for an admin who
 * may not see customers. No search text, no filter value and no id of a row.
 */
export const SalesListExported = defineAuditAction({
  action: 'ordering.sales-list.exported',
  targetType: SALES_LIST_EXPORT_TARGET,
  targetId: auditField.enumOf(['sales-list-export'] as const),
  actors: ['authenticated'],
  after: {
    list: auditField.enumOf(SALES_LIST_EXPORTS),
    format: auditField.enumOf(['csv', 'xlsx'] as const),
    rowCount: auditField.integer(),
    selection: auditField.enumOf(['ids', 'filter'] as const),
    withCustomers: auditField.boolean(),
  },
});

export const ORDERING_AUDIT_ACTIONS = [
  RefundRequested,
  RefundSettled,
  OrderCancelRequested,
  OrderNoteAdded,
  SellerOrderNoteAdded,
  RefundLimitSet,
  RefundLimitRemoved,
  SavedFilterSharedAudit,
  SavedFilterChangedAudit,
  SavedFilterRemovedAudit,
  ShipToRetentionChanged,
  ShipToPurged,
  PaymentWindowChanged,
  CustomerRefundsExported,
  SalesListExported,
  PickupCodeReissued,
  DeliveryFlagChecked,
  DeliveryRebooked,
] as const;
