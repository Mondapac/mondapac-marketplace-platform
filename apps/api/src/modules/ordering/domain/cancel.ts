import type { Fulfilment } from './order';
import {
  LOSS_BEARERS,
  LOSS_REASON_CODES,
  type LossBearer,
  type LossReasonCode,
} from './reason-codes';
import {
  ACCEPTANCE_EXPIRED_REASON,
  ADMIN_REFUND_REASONS,
  NOT_READY_REASON,
  NOT_COLLECTED_REASON,
  CUSTOMER_CANCELLED_REASON,
  SELLER_REJECTED_REASON,
  shippingGross,
  type RefundRequest,
  type RefundTarget,
} from './refund';

// An admin cancels a paid order and gives all of it back (order detail decision 1, 31 Oct 2026):
// allowed only while no seller has started on it (every seller order still `to-ship` and not
// marked ready). The cancellation is a full refund of every seller order, built from the same
// frozen values as a refund by hand: every unit not yet refunded and the shipping not yet given
// back. The order itself stays `confirmed` (the ledger and the carrier steps follow refunds, not
// the status); every seller order is stamped `cancelledAt` in the same unit (BUG-017), so it can no
// longer be marked ready, its stock goes back to inventory and the views show it cancelled.

/** A paid order's seller order as the cancellation checks it. */
export interface CancelPart {
  readonly target: RefundTarget;
  readonly fulfilment: Fulfilment;
  readonly ready: boolean;
}

export interface CancelRequest {
  /** An admin's reason: `item-unavailable` is the seller's own. */
  readonly reason: (typeof ADMIN_REFUND_REASONS)[number];
  readonly lossBearer: LossBearer;
  readonly lossReasonCode: LossReasonCode | null;
}

export type CancelRefusal =
  /** The order was never paid or the money was not captured. */
  | { readonly code: 'ordering.refund-not-allowed' }
  /** A seller has marked its part ready or it has left the shop: refund per seller instead. */
  | { readonly code: 'ordering.cancel-too-late' }
  /** A refund of a seller order is still waiting for Stripe. */
  | { readonly code: 'ordering.refund-in-progress' }
  /** Everything was refunded already. */
  | { readonly code: 'ordering.cancel-nothing-left' };

/** The body: a refund reason and who bears the loss (the seller by default). */
export function parseCancelRequest(input: {
  readonly reason: unknown;
  readonly lossBearer?: unknown;
  readonly lossReasonCode?: unknown;
}):
  | { readonly ok: true; readonly request: CancelRequest }
  | { readonly ok: false; readonly fields: readonly { path: string; code: string }[] } {
  const fields: { path: string; code: string }[] = [];
  const reason = input?.reason;
  // An admin's reasons only: item-unavailable is the seller's own (decision 6).
  if (!(ADMIN_REFUND_REASONS as readonly unknown[]).includes(reason)) {
    fields.push({ path: 'reason', code: 'value' });
  }
  let lossBearer: LossBearer = 'seller';
  const bearer = input?.lossBearer;
  if (bearer !== undefined && bearer !== null) {
    if (LOSS_BEARERS.includes(bearer as LossBearer)) lossBearer = bearer as LossBearer;
    else fields.push({ path: 'lossBearer', code: 'value' });
  }
  let lossReasonCode: LossReasonCode | null = null;
  const code = input?.lossReasonCode;
  const hasCode = code !== undefined && code !== null;
  const bearerValid = fields.every((f) => f.path !== 'lossBearer');
  if (lossBearer === 'platform' && !hasCode && bearerValid) {
    fields.push({ path: 'lossReasonCode', code: 'required' });
  } else if (hasCode && lossBearer === 'seller' && bearerValid) {
    fields.push({ path: 'lossReasonCode', code: 'unexpected' });
  } else if (hasCode && bearerValid) {
    if (LOSS_REASON_CODES.includes(code as LossReasonCode)) {
      lossReasonCode = code as LossReasonCode;
    } else fields.push({ path: 'lossReasonCode', code: 'value' });
  }
  return fields.length > 0
    ? { ok: false, fields }
    : {
        ok: true,
        request: {
          reason: reason as (typeof ADMIN_REFUND_REASONS)[number],
          lossBearer,
          lossReasonCode,
        },
      };
}

/** Whether a seller order may still be cancelled: nothing about it has started. */
export const notStarted = (part: Pick<CancelPart, 'fulfilment' | 'ready'>): boolean =>
  part.fulfilment === 'to-ship' && !part.ready;

/**
 * One refund request per seller order with something left to give back: every unit not refunded
 * by a refund that has not failed, and the rest of the shipping fee. Fails closed on anything a
 * person must look at first. A part fully refunded already is skipped.
 */
export function planCancel(
  parts: readonly CancelPart[],
  request: CancelRequest,
):
  | {
      readonly ok: true;
      readonly refunds: readonly {
        readonly target: RefundTarget;
        readonly request: RefundRequest;
      }[];
    }
  | { readonly ok: false; readonly error: CancelRefusal } {
  if (
    parts.length === 0 ||
    parts.some(
      ({ target }) =>
        target.orderStatus !== 'confirmed' ||
        target.paymentState !== 'captured' ||
        target.paymentIntentId === null,
    )
  ) {
    return { ok: false, error: { code: 'ordering.refund-not-allowed' } };
  }
  if (!parts.every(notStarted)) return { ok: false, error: { code: 'ordering.cancel-too-late' } };
  if (parts.some(({ target }) => target.pending)) {
    return { ok: false, error: { code: 'ordering.refund-in-progress' } };
  }
  const refunds = parts.flatMap(({ target }) => {
    const rest = restOf(target);
    return rest === null ? [] : [{ target, request: { ...rest, ...request } }];
  });
  if (refunds.length === 0) return { ok: false, error: { code: 'ordering.cancel-nothing-left' } };
  return { ok: true, refunds };
}

/**
 * What is left to give back of one seller order: every unit not refunded by a refund that has not
 * failed, and the rest of the shipping fee; null when nothing is left. An unknown shipping tax (an
 * older order) leaves a fee that cannot be refunded on a guess: the planning step refuses it with
 * ordering.refund-tax-unknown.
 */
function restOf(target: RefundTarget): Pick<RefundRequest, 'lines' | 'shipping'> | null {
  const lines = target.lines.flatMap((line) => {
    const left = line.quantity - (target.refundedUnits.get(line.id) ?? 0);
    return left > 0 ? [{ orderLineId: line.id, quantity: left }] : [];
  });
  const gross = target.shipping === 0n ? 0n : (shippingGross(target) ?? target.shipping);
  const shipping = gross > target.refundedShipping ? gross - target.refundedShipping : 0n;
  return lines.length === 0 && shipping === 0n ? null : { lines, shipping };
}

/**
 * Who cancels one seller order on its own (seller accept flow), and the refund reason it gives:
 * its seller (a rejection), the buyer, or the platform: when the seller did not answer by the
 * acceptance deadline (`expired`, phase 2), did not get the accepted order ready in time
 * (`not-ready`), or the buyer did not collect a ready pickup order in time (`uncollected`, part B2).
 */
export type PartCancelKind =
  'seller-rejected' | 'customer' | 'expired' | 'not-ready' | 'uncollected';

const PART_CANCEL_REASON = {
  'seller-rejected': SELLER_REJECTED_REASON,
  customer: CUSTOMER_CANCELLED_REASON,
  expired: ACCEPTANCE_EXPIRED_REASON,
  'not-ready': NOT_READY_REASON,
  uncollected: NOT_COLLECTED_REASON,
} as const;

/** Whether the kind cancels only a seller order its seller has not accepted. */
export const cancelsOnlyUnaccepted = (kind: PartCancelKind): boolean =>
  kind === 'seller-rejected' || kind === 'expired';

/**
 * One seller order cancelled on its own, by its seller rejecting it, by the buyer, or by the
 * platform at the acceptance deadline (seller accept flow, owner decisions of 30 Nov 2026):
 * allowed only while the order is paid and captured and the part is still to ship, not ready and
 * not cancelled; a rejection or an expiry also only before the seller accepted it, and a
 * cancellation for not being ready only after. The one exception is `uncollected` (part B2): only
 * an accepted pickup order that IS ready and still waits for its buyer (`to-ship`). The refund
 * gives back everything left (units and shipping), and the loss is the seller's (decision Q5; for the buyer's cancel the platform loses only the card fee). Null
 * `request` when everything was refunded already (units the seller marked unavailable): the part
 * is still cancelled, with nothing to send to Stripe.
 */
export function planPartCancel(
  part: CancelPart & {
    readonly accepted: boolean;
    readonly cancelled: boolean;
    /** The buyer's method is `pickup` (only `uncollected` looks at it). */
    readonly pickup: boolean;
  },
  kind: PartCancelKind,
):
  | { readonly ok: true; readonly request: RefundRequest | null }
  | { readonly ok: false; readonly error: PartCancelRefusal } {
  const { target } = part;
  if (
    target.orderStatus !== 'confirmed' ||
    target.paymentState !== 'captured' ||
    target.paymentIntentId === null
  ) {
    return { ok: false, error: { code: 'ordering.refund-not-allowed' } };
  }
  if (part.cancelled) return { ok: false, error: { code: 'ordering.seller-order-cancelled' } };
  if (kind === 'uncollected') {
    // Collected (or gone another way): too late. Not a ready pickup: nothing waits for a buyer.
    if (part.fulfilment !== 'to-ship')
      return { ok: false, error: { code: 'ordering.cancel-too-late' } };
    if (!part.pickup || !part.ready || !part.accepted) {
      return { ok: false, error: { code: 'ordering.pickup-not-waiting' } };
    }
  } else if (!notStarted(part)) return { ok: false, error: { code: 'ordering.cancel-too-late' } };
  if (cancelsOnlyUnaccepted(kind) && part.accepted) {
    return { ok: false, error: { code: 'ordering.seller-order-accepted' } };
  }
  if (kind === 'not-ready' && !part.accepted) {
    return { ok: false, error: { code: 'ordering.seller-order-not-accepted' } };
  }
  if (target.pending) return { ok: false, error: { code: 'ordering.refund-in-progress' } };
  const rest = restOf(target);
  return {
    ok: true,
    request:
      rest === null
        ? null
        : { ...rest, reason: PART_CANCEL_REASON[kind], lossBearer: 'seller', lossReasonCode: null },
  };
}

export type PartCancelRefusal =
  | CancelRefusal
  /** The seller order was cancelled already (by anyone). */
  | { readonly code: 'ordering.seller-order-cancelled' }
  /** The seller accepted the order: it can no longer reject it, and it no longer expires. */
  | { readonly code: 'ordering.seller-order-accepted' }
  /** The seller has not accepted the order: it is not late for being ready yet. */
  | { readonly code: 'ordering.seller-order-not-accepted' }
  /** Not a ready pickup order waiting for its buyer: it cannot be left uncollected (part B2). */
  | { readonly code: 'ordering.pickup-not-waiting' };
