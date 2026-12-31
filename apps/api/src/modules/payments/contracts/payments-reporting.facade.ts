import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';

/** The most orders one read answers; more is refused. */
export const MAX_PAYMENT_REPORT_ORDERS = 100;

export type PaymentsReportFailure = AccessDenied | { readonly code: 'validation.failed' };

/** One fee Stripe took, exactly as Stripe stated it; never worked out from a percentage. */
export interface OrderFeeCharge {
  readonly feeChargeId: Id<'FeeCharge'>;
  readonly kind: 'payment-processing' | 'dispute';
  /** Set for a dispute fee only. */
  readonly disputeId: Id<'Dispute'> | null;
  /** Minor units of `currency`, above zero, the tax included. */
  readonly amount: bigint;
  /** The tax Stripe stated inside `amount`; null when it stated none: do not guess it. */
  readonly tax: bigint | null;
  /** The currency of the Stripe balance: it can differ from the order's. */
  readonly currency: string;
  readonly chargedAt: Temporal.Instant;
}

/** The fees of one order. */
export interface OrderFeeFacts {
  readonly orderId: Id<'Order'>;
  /**
   * `read`: the payment and every dispute that withdrew money were read, so `charges` is complete
   * (and may be empty). `waiting`: something is not read yet, or payments does not know the order.
   * `unreadable`: given up, the fee stays unknown. Never take the last two as a fee of zero.
   */
  readonly state: 'read' | 'waiting' | 'unreadable';
  /** What is known so far, oldest first. */
  readonly charges: readonly OrderFeeCharge[];
}

/**
 * One dispute of an order, as payments stored it from Stripe. An inquiry withdraws nothing. While
 * `fundsWithdrawn` is true and `outcome` null, the loss is not decided. `outcome: 'lost'` with
 * `fundsReinstated: true` is a late win: the amount came back.
 */
export interface OrderDisputeFacts {
  readonly disputeId: Id<'Dispute'>;
  readonly orderId: Id<'Order'>;
  /** The disputed amount in minor units of `currency`. */
  readonly amount: bigint;
  readonly currency: string;
  readonly inquiry: boolean;
  /** Stripe will not change it any more, but for a late win. */
  readonly closed: boolean;
  /** `amount` was taken from the platform; `fundsReinstated`: it came back. */
  readonly fundsWithdrawn: boolean;
  readonly fundsReinstated: boolean;
  readonly outcome: 'won' | 'lost' | null;
  /**
   * The dispute is about the payment the order itself holds. False also while payments does not
   * know that payment yet (the order's fees are `waiting` then); false on an order whose fees are
   * `read` is a mismatch for an admin: do not count its amount.
   */
  readonly ofOrderPayment: boolean;
}

/** Stripe's bills on the platform account that belong to no payment and no dispute. */
export interface AccountFeeTotal {
  /**
   * Minor units of `currency`, the tax included: the Connect fees, the fee for answering a dispute
   * and the like, less what Stripe gave back. Below zero when it gave back more than it took.
   */
  readonly amount: bigint;
  /** The Market's currency. */
  readonly currency: string;
  /** Everything Stripe took before this instant is in; null when nothing was read yet. */
  readonly readTo: Temporal.Instant | null;
}

/**
 * What `reporting` may read of payments (net revenue, PR 1.3). The two methods about orders are rule
 * `system`: only reporting's worker, nightly check and backfill call them, as the Market's system actor.
 * Stored state only, no call to Stripe; ids and money only: no Stripe id, card or buyer. Not
 * exposed over HTTP. `feeChargesOf` of the design stays for commission-payouts (P-f).
 */
export interface PaymentsReportingFacade {
  /** The fees of up to {@link MAX_PAYMENT_REPORT_ORDERS} orders: one answer per order asked for. */
  orderFeeFacts(
    context: CallContext,
    request: { readonly orderIds: readonly Id<'Order'>[] },
  ): Promise<Result<readonly OrderFeeFacts[], PaymentsReportFailure>>;

  /** The disputes of up to {@link MAX_PAYMENT_REPORT_ORDERS} orders; an order can have several. */
  orderDisputeFacts(
    context: CallContext,
    request: { readonly orderIds: readonly Id<'Order'>[] },
  ): Promise<Result<readonly OrderDisputeFacts[], PaymentsReportFailure>>;

  /**
   * What Stripe's own bills of `[from, to)` cost. For an admin with
   * `commission-payouts.settlement.view`, who sees net revenue, too.
   */
  accountFeeTotal(
    context: CallContext,
    window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
  ): Promise<Result<AccountFeeTotal, PaymentsReportFailure>>;
}

/** Nest token of the {@link PaymentsReportingFacade}, provided and exported by `PaymentsModule`. */
export const PAYMENTS_REPORTING_FACADE = Symbol('PAYMENTS_REPORTING_FACADE');
