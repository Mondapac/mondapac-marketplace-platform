import { declarePermissions, definePermission } from '../../../platform/authz';

// The permission catalogue of ordering. The admin read key, and the three seller keys for the
// paid seller orders (Phase 5 package 4, SHP-01); the seller keys are not protected, as in the
// ordering design 6.1. Tax step 3 adds the two refund keys, both protected: they give money back,
// so no default role lists them (R11); the Platform Administrator and the Seller Owner hold them.

/** See any order of the Market and its sub-orders (support and oversight). */
export const ORDERING_ORDER_VIEW = definePermission('ordering', {
  key: 'ordering.order.view',
  scope: 'platform',
  protected: false,
});

/** See the shop's own paid seller orders. */
export const ORDERING_SELLER_ORDER_VIEW = definePermission('ordering', {
  key: 'ordering.seller-order.view',
  scope: 'seller',
  protected: false,
  readableWhenActingAs: true,
});

/** Tell the platform that a paid seller order is ready (the seller never delivers). */
export const ORDERING_SELLER_ORDER_MARK_READY = definePermission('ordering', {
  key: 'ordering.seller-order.mark-ready',
  scope: 'seller',
  protected: false,
});

/**
 * Confirm the handover of a ready pickup order by typing the buyer's pickup code (delivery
 * models, package 2). The seller never delivers: the buyer comes to the shop.
 */
export const ORDERING_SELLER_ORDER_CONFIRM_PICKUP = definePermission('ordering', {
  key: 'ordering.seller-order.confirm-pickup',
  scope: 'seller',
  protected: false,
});

/** Mark a shipped seller order delivered. */
export const ORDERING_SELLER_ORDER_MARK_DELIVERED = definePermission('ordering', {
  key: 'ordering.seller-order.mark-delivered',
  scope: 'seller',
  protected: false,
});

/**
 * Mark units of the shop's own paid seller order unavailable before it is ready (order detail
 * decision 6): they are refunded to the customer at once, borne by the seller. Protected: it gives
 * money back, so only the Seller Owner holds it until a role is given it on purpose (R11).
 */
export const ORDERING_SELLER_ORDER_MARK_UNAVAILABLE = definePermission('ordering', {
  key: 'ordering.seller-order.mark-unavailable',
  scope: 'seller',
  protected: true,
});

/**
 * Write a note on the shop's own paid seller order (order detail decision 3). Reading the notes
 * needs only `ordering.seller-order.view`. Not protected (no money moves); the Seller Owner holds
 * it, and identity's seed gives it to Order Fulfilment with the other unprotected seller order keys.
 */
export const ORDERING_SELLER_ORDER_NOTE = definePermission('ordering', {
  key: 'ordering.seller-order.note',
  scope: 'seller',
  protected: false,
});

/** Refund part or all of a paid seller order of any order of the Market (tax step 3). */
export const ORDERING_ORDER_REFUND = definePermission('ordering', {
  key: 'ordering.order.refund',
  scope: 'platform',
  protected: true,
});

/**
 * Write an internal note on any order of the Market (order detail decision 3). Reading the notes
 * needs only `ordering.order.view`. Not protected (no money moves); no default role lists it yet,
 * so the Platform Administrator holds it until a role is given it.
 */
export const ORDERING_ORDER_NOTE = definePermission('ordering', {
  key: 'ordering.order.note',
  scope: 'platform',
  protected: false,
});

/**
 * Share a saved filter of the admin order list with every admin of the Market (the same idea as
 * `catalog.saved-filter.share`). Unprotected. No default role lists it yet: the Platform
 * Administrator grants it to the roles that should (which also need `ordering.order.view`).
 */
export const ORDERING_SAVED_FILTER_SHARE = definePermission('ordering', {
  key: 'ordering.saved-filter.share',
  scope: 'platform',
  protected: false,
});

/**
 * See the caps on seller refunds (decision 6; Hassan F2): the Market default and each seller's own,
 * and the admin notice when a seller reaches one.
 */
export const ORDERING_REFUND_LIMITS_VIEW = definePermission('ordering', {
  key: 'ordering.refund-limits.view',
  scope: 'platform',
  protected: false,
});

/**
 * Set or remove the caps on seller refunds (owner decision 2026-11-11). Protected: a cap decides how
 * much seller money may go back unchecked, so no default role lists it (R11).
 */
export const ORDERING_REFUND_LIMITS_MANAGE = definePermission('ordering', {
  key: 'ordering.refund-limits.manage',
  scope: 'platform',
  protected: true,
});

/** See how long a new order waits for its card payment. Protected: no default role lists it. */
export const ORDERING_PAYMENT_WINDOW_VIEW = definePermission('ordering', {
  key: 'ordering.payment-window.view',
  scope: 'platform',
  protected: true,
});

/** Change how long a new order waits for its card payment. Protected, with a two-step code. */
export const ORDERING_PAYMENT_WINDOW_MANAGE = definePermission('ordering', {
  key: 'ordering.payment-window.manage',
  scope: 'platform',
  protected: true,
});

/**
 * See the Market's ship-to retention setting (owner decision 2026-11-15): whether, and after how
 * many months, the sealed delivery address of a settled order is deleted.
 */
export const ORDERING_SHIP_TO_RETENTION_VIEW = definePermission('ordering', {
  key: 'ordering.ship-to-retention.view',
  scope: 'platform',
  protected: false,
});

/**
 * Change the ship-to retention setting (owner decision 2026-11-15). Protected, with a fresh two-step
 * code on every change: switched on, a daily job deletes delivery addresses for good, so no default
 * role lists it (R11).
 */
export const ORDERING_SHIP_TO_RETENTION_MANAGE = definePermission('ordering', {
  key: 'ordering.ship-to-retention.manage',
  scope: 'platform',
  protected: true,
});

/**
 * Give the buyer of a ready pickup order a new pickup code (BUG-016, test G-41): the old code stops
 * working and a lock is lifted. Protected, with a fresh two-step code on every use: whoever holds the
 * order's new code can collect the goods, so no default role lists it (R11). The admin never sees it.
 */
export const ORDERING_ORDER_PICKUP_CODE_REISSUE = definePermission('ordering', {
  key: 'ordering.order.pickup-code-reissue',
  scope: 'platform',
  protected: true,
});

/**
 * Mark a delivery flag as checked (Fulfilment phase 6): clears `carrier-unknown` or `cancel-unknown`
 * on a seller order with a reason. Books and cancels nothing, so it is not protected.
 */
export const ORDERING_ORDER_DELIVERY_CHECK = definePermission('ordering', {
  key: 'ordering.order.delivery-check',
  scope: 'platform',
  protected: false,
});

/**
 * Book another courier for a part whose delivery failed, was cancelled or found no fleet
 * (Fulfilment phase 6). Protected, with a fresh two-step code on every use: the platform absorbs what
 * the new fleet costs above what the buyer paid, so no default role lists it (R11).
 */
export const ORDERING_ORDER_DELIVERY_REBOOK = definePermission('ordering', {
  key: 'ordering.order.delivery-rebook',
  scope: 'platform',
  protected: true,
});

export const ORDERING_PERMISSIONS = declarePermissions('ordering', [
  ORDERING_ORDER_DELIVERY_CHECK,
  ORDERING_ORDER_DELIVERY_REBOOK,
  ORDERING_ORDER_PICKUP_CODE_REISSUE,
  ORDERING_ORDER_NOTE,
  ORDERING_ORDER_REFUND,
  ORDERING_SAVED_FILTER_SHARE,
  ORDERING_ORDER_VIEW,
  ORDERING_PAYMENT_WINDOW_MANAGE,
  ORDERING_PAYMENT_WINDOW_VIEW,
  ORDERING_REFUND_LIMITS_MANAGE,
  ORDERING_REFUND_LIMITS_VIEW,
  ORDERING_SELLER_ORDER_CONFIRM_PICKUP,
  ORDERING_SELLER_ORDER_MARK_DELIVERED,
  ORDERING_SELLER_ORDER_MARK_READY,
  ORDERING_SELLER_ORDER_MARK_UNAVAILABLE,
  ORDERING_SELLER_ORDER_NOTE,
  ORDERING_SELLER_ORDER_VIEW,
  ORDERING_SHIP_TO_RETENTION_MANAGE,
  ORDERING_SHIP_TO_RETENTION_VIEW,
]);
