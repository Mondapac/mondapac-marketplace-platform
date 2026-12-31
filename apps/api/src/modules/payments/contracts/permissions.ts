import { declarePermissions, definePermission } from '../../../platform/authz';

// The permission catalogue of payments (Phase 5 package 3). The two seller keys are protected, so
// only the Seller Owner holds them by definition (payments design 6.1, 6.3). The admin view key is
// a plain platform key; the settings key joins with the use case that names it.

/** Create the seller's payout account and open Stripe's onboarding or update page. */
export const PAYMENTS_PAYOUT_ACCOUNT_MANAGE = definePermission('payments', {
  key: 'payments.payout-account.manage',
  scope: 'seller',
  protected: true,
});

/** See the state of the seller's own payout account. */
export const PAYMENTS_PAYOUT_ACCOUNT_VIEW = definePermission('payments', {
  key: 'payments.payout-account.view',
  scope: 'seller',
  protected: true,
});

/**
 * Report a changed payout account for a seller whose owner cannot do it in the panel, and settle such a
 * report. Settling lets Stripe's payouts go on, so it is protected; also needs
 * `payments.connected-account.view`.
 */
export const PAYMENTS_PAYOUT_ACCOUNT_REPORT_MANAGE = definePermission('payments', {
  key: 'payments.payout-account-report.manage',
  scope: 'platform',
  protected: true,
});

/** See the connected accounts of the Market's sellers (state only, never a bank detail). */
export const PAYMENTS_CONNECTED_ACCOUNT_VIEW = definePermission('payments', {
  key: 'payments.connected-account.view',
  scope: 'platform',
  protected: false,
});

/**
 * Close a seller's account at Stripe, for good (condition HP-3). Protected, and behind a two-step code
 * given for this seller; also needs `payments.connected-account.view`.
 */
export const PAYMENTS_CONNECTED_ACCOUNT_CLOSE = definePermission('payments', {
  key: 'payments.connected-account.close',
  scope: 'platform',
  protected: true,
});

/**
 * Follow up a seller's payout account: have it read from Stripe now ("Check now") and ask for a
 * reminder to its Owner. It changes no money and no setting. Also needs
 * `payments.connected-account.view`.
 */
export const PAYMENTS_CONNECTED_ACCOUNT_FOLLOW_UP = definePermission('payments', {
  key: 'payments.connected-account.follow-up',
  scope: 'platform',
  protected: false,
});

/**
 * See one customer's payments (per order: state, amount, the provider's payment id, created; the
 * captured total) and disputes (state, amount, reason, opened, due by) on the customer page
 * (customers management phase 2b). Never a card detail; the provider's dispute ids stay out.
 */
export const PAYMENTS_CUSTOMER_PAYMENT_VIEW = definePermission('payments', {
  key: 'payments.customer-payment.view',
  scope: 'platform',
  protected: false,
});

/**
 * Share a saved filter of the Seller accounts (connected accounts) list or of the Stripe events list
 * with every admin of the Market (and manage one that somebody else shared). Unprotected; also needs
 * the key that shows the list.
 */
export const PAYMENTS_SAVED_FILTER_SHARE = definePermission('payments', {
  key: 'payments.saved-filter.share',
  scope: 'platform',
  protected: false,
});

/**
 * Permit one transfer to a seller above the Market's limit per transfer, with a reason and a fresh
 * two-step code, while approving the payout (accounting 0.4). It opens that one transfer only.
 */
export const PAYMENTS_TRANSFER_PERMIT_ABOVE_LIMIT = definePermission('payments', {
  key: 'payments.transfer.permit-above-limit',
  scope: 'platform',
  protected: true,
});

/** See the Stripe events of the Market that were not applied, or were run again (accounting 1.5). */
export const PAYMENTS_STRIPE_EVENT_VIEW = definePermission('payments', {
  key: 'payments.stripe-event.view',
  scope: 'platform',
  protected: false,
});

/**
 * Put a failed Stripe event back in the queue, with a two-step code given for that event
 * (accounting 1.5). It can finish or cancel a paid order, so it is protected.
 */
export const PAYMENTS_STRIPE_EVENT_RERUN = definePermission('payments', {
  key: 'payments.stripe-event.rerun',
  scope: 'platform',
  protected: true,
});

/**
 * Mark a refused card payment event as reviewed, with a note: it leaves Needs attention. It moves no
 * money and changes no order.
 */
export const PAYMENTS_STRIPE_EVENT_REVIEW = definePermission('payments', {
  key: 'payments.stripe-event.review',
  scope: 'platform',
  protected: false,
});

export const PAYMENTS_PERMISSIONS = declarePermissions('payments', [
  PAYMENTS_CONNECTED_ACCOUNT_CLOSE,
  PAYMENTS_CONNECTED_ACCOUNT_FOLLOW_UP,
  PAYMENTS_CONNECTED_ACCOUNT_VIEW,
  PAYMENTS_CUSTOMER_PAYMENT_VIEW,
  PAYMENTS_PAYOUT_ACCOUNT_MANAGE,
  PAYMENTS_PAYOUT_ACCOUNT_REPORT_MANAGE,
  PAYMENTS_PAYOUT_ACCOUNT_VIEW,
  PAYMENTS_SAVED_FILTER_SHARE,
  PAYMENTS_STRIPE_EVENT_RERUN,
  PAYMENTS_STRIPE_EVENT_REVIEW,
  PAYMENTS_STRIPE_EVENT_VIEW,
  PAYMENTS_TRANSFER_PERMIT_ABOVE_LIMIT,
]);
