import type { StepUpActionDeclaration } from '../../../platform/authz';

/**
 * The step-up actions ordering owns. All are admin actions: a platform admin presents a fresh
 * two-step code (`POST identity/admin/step-up/verify`) before the action, which is spent in the use
 * case's unit (ADR-0018).
 * - `ordering.ship-to-retention.change`: setting how long the sealed delivery address of a
 *   settled order is kept (`PUT /ordering/admin/ship-to-retention`); switched on, a daily job
 *   deletes addresses for good (owner decision 2026-11-15).
 * - `ordering.refund-limits.change`: setting the Market's default cap on seller refunds or one
 *   seller's own, or removing a seller's own (`PUT /ordering/admin/refund-limits`,
 *   `PUT/DELETE /ordering/admin/refund-limits/sellers/:sellerId`; BUG-006, test G-07: the cap
 *   decides how much money a seller can send back on its own).
 * - `ordering.pickup-code.reissue`: giving the buyer of a ready pickup order a new pickup code
 *   (`POST /ordering/admin/orders/:orderId/seller-orders/:sellerOrderId/pickup-code/reissue`;
 *   BUG-016, test G-41): whoever holds the code can collect the goods.
 * - `ordering.delivery.rebook`: booking another courier for a part whose delivery failed, was
 *   cancelled or found no fleet (`POST /ordering/admin/orders/:orderId/seller-orders/:sellerOrderId/
 *   delivery-rebook`; Fulfilment phase 6): it can cost the platform money.
 * - `ordering.payment-window.change`: setting how long new orders wait for their card payment
 *   (`PUT /ordering/admin/payment-window`): a wrong value stops buyers from paying. The code opens
 *   these minutes over that version only (`paymentWindowProofSubject`).
 */
export const ORDERING_STEP_UP_ACTIONS: readonly StepUpActionDeclaration[] = [
  {
    key: 'ordering.ship-to-retention.change',
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  {
    key: 'ordering.refund-limits.change',
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  {
    key: 'ordering.pickup-code.reissue',
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  {
    key: 'ordering.delivery.rebook',
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  {
    key: 'ordering.payment-window.change',
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    subjectBound: true,
  },
];

export const ORDERING_PAYMENT_WINDOW_STEP_UP = 'ordering.payment-window.change';

export const ORDERING_DELIVERY_REBOOK_STEP_UP = 'ordering.delivery.rebook';

export const ORDERING_PICKUP_CODE_REISSUE_STEP_UP = 'ordering.pickup-code.reissue';

export const ORDERING_SHIP_TO_RETENTION_STEP_UP = 'ordering.ship-to-retention.change';

export const ORDERING_REFUND_LIMITS_STEP_UP = 'ordering.refund-limits.change';
