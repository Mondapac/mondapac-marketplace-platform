import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { UsableReward } from '../domain/commission-reward';

export type CommissionPayoutsFailure =
  | AccessDenied
  | { readonly code: 'validation.failed' }
  /** The Market has no commission settings or the read failed: callers fail closed. */
  | { readonly code: 'commission-payouts.rate-unavailable' }
  /** The seller order's ledger rows are missing or do not fit the refund: nothing is posted. */
  | { readonly code: 'commission-payouts.ledger-inconsistent' }
  /**
   * The Market has no usable payout terms (none configured, or a stored value outside the hold
   * bounds): nothing is anchored and the caller tries again later.
   */
  | { readonly code: 'commission-payouts.terms-unavailable' }
  /**
   * The seller order is not in the ledger, or has no eligibility anchor yet (its delivery is not
   * recorded): the caller tries again later.
   */
  | { readonly code: 'commission-payouts.not-anchored' };

/**
 * Why a line carries its rate: `standard` (the rate in force) or `exclusive` (the lower rate for
 * the seller's exclusive customer, customers phase 4b).
 */
export type CommissionRateReason = 'standard' | 'exclusive';

/** The rate a line of one Offer carries now, and what it was worked out from. */
export interface OfferCommissionRate {
  readonly rateBps: number;
  /**
   * The rate in force before the exclusive-customer lowering: equal to `rateBps` when `reason` is
   * `standard`. Checkout freezes it on a lowered line, so the ledger can show the seller's saving.
   */
  readonly standardRateBps: number;
  readonly reason: CommissionRateReason;
  /**
   * The points of the product's category in that rate (ADR-0077), to freeze with it; null: none, also for
   * a seller on its own rate.
   */
  readonly categoryDifferenceBps: number | null;
}

/**
 * The rates in force for a seller now: its own rate if an admin set one, else the Market's with the
 * difference of the category of each Offer; for the seller whose exclusive customer the buyer is, the
 * Market's lower rate on top (`reason`).
 */
export interface CommissionRate {
  /** Every requested Offer of the seller is present. */
  readonly offers: ReadonlyMap<Id<'Offer'>, OfferCommissionRate>;
  readonly source: 'seller' | 'market';
  /**
   * When the Market's general rate or a category's difference these are worked out from ends, because another is scheduled
   * (ADR-0077); absent when nothing is, or for a seller on its own rate. An order placed at or after
   * it must not carry these rates: checkout refuses, and the buyer tries again.
   */
  readonly validUntil?: Temporal.Instant;
  /**
   * What the seller may use now of its commission rewards (marketing plan PR 3.6), in the order they
   * are used; absent when it has none. For checkout's own sums only: it never reaches the buyer.
   */
  readonly rewards?: readonly UsableReward[];
}

/** The Offers of one seller in a cart. */
export interface SellerOffers {
  readonly sellerId: Id<'Seller'>;
  readonly offerIds: readonly Id<'Offer'>[];
}

/** The buyer's exclusive seller, as checkout read it from customers (customers phase 4b). */
export interface ExclusiveBuyer {
  readonly sellerId: Id<'Seller'>;
  /** When the buyer joined the seller (its attribution). */
  readonly since: Temporal.Instant;
}

/** The rate of every requested seller (each requested seller is present). */
export type CommissionRateMap = ReadonlyMap<Id<'Seller'>, CommissionRate>;

/** What the signed-in seller's commission would be on an amount (see `ownCommissionOn`). */
export interface OwnCommissionPreview {
  readonly rateBps: number;
  readonly source: 'seller' | 'market';
  /** The tax rate taken off an amount that includes tax (the one the caller passed), basis points. */
  readonly taxRateBps: number;
  /** The amount the rate is applied to: the amount, less its tax when it includes tax. */
  readonly commissionBase: bigint;
  /** `commissionBase × rate`, rounded the way the ledger rounds. */
  readonly commission: bigint;
  /** The tax on the commission in force now, or null: none. */
  readonly commissionTaxRateBps: number | null;
  /** True when that tax is inside the rate, not added to it. False without a tax. */
  readonly commissionTaxIncluded: boolean;
  /** That tax on this commission, rounded the way the ledger rounds; 0 without one. */
  readonly commissionTax: bigint;
  /**
   * `amount − commission − commissionTax`: what the ledger credits the seller for a line of that amount (it
   * includes the tax the seller owes when the amount includes tax).
   */
  readonly sellerReceives: bigint;
}

/** One paid line of a seller order, with the rate ordering froze on it at placement. */
export interface PaidLine {
  readonly orderLineId: Id<'OrderLine'>;
  /** Unit price × quantity after discounts, in minor units of the order currency. */
  readonly lineAmount: bigint;
  readonly taxInclusive: boolean;
  /**
   * The line's tax rate in basis points, frozen at placement by its tax category (0 for a
   * GST-free product). The commission base takes out this rate, never a flat one. Null only for
   * a line placed before the rate was frozen: the Market's provisional rate is used. Required, so
   * a caller can never leave it out and fall back to the flat rate by accident.
   */
  readonly taxRateBps: number | null;
  readonly commissionRateBps: number;
  /**
   * A line whose rate was lowered for the buyer's exclusive seller: the rate it would have carried
   * (never below `commissionRateBps`). Absent or null on every other line.
   */
  readonly commissionStandardRateBps?: number | null;
  /** The category difference its rate was worked out with; absent or null: none. */
  readonly commissionCategoryDifferenceBps?: number | null;
}

/** The facts of one paid seller order, as ordering stored them. */
export interface PaidSellerOrder {
  readonly orderId: Id<'Order'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
  readonly currency: string;
  /**
   * The delivery fee on this seller order that is the seller's money. 0 when the platform's
   * carrier delivers: the platform pays the carrier, so the fee is never the seller's.
   */
  readonly shipping: bigint;
  readonly paidAt: Temporal.Instant;
  /**
   * The tax on the commission that ordering froze at placement; null: none. Required, so that a caller
   * can never leave it out and lose the tax by accident.
   */
  readonly commissionTax: {
    readonly rateBps: number;
    readonly method: 'on-top' | 'included';
  } | null;
  readonly lines: readonly PaidLine[];
}

/**
 * A seller's cashback, credited to its exclusive customer's wallet on delivery (customers phase
 * 4c): the seller pays it from the payout of the same seller order.
 */
export interface SellerCashback {
  /** The promotions credit (the ledger row's source: one row per credit). */
  readonly creditId: Id<'PromotionCredit'>;
  readonly orderId: Id<'Order'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
  readonly amount: bigint;
  readonly currency: string;
  /** When the customer's wallet was credited. */
  readonly creditedAt: Temporal.Instant;
}

/**
 * What a refund took back of a seller's cashback from the customer's wallet (customers phase
 * 4c-2): returned to the seller on the payout of the same seller order.
 */
export interface SellerCashbackReturn {
  /** The promotions clawback (the ledger row's source: one row per clawback). */
  readonly clawbackId: Id<'CreditClawback'>;
  /** The cashback credit it takes back from (its `cashback-seller` row must exist). */
  readonly creditId: Id<'PromotionCredit'>;
  readonly orderId: Id<'Order'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
  readonly amount: bigint;
  readonly currency: string;
  /** When the customer's wallet gave it back. */
  readonly returnedAt: Temporal.Instant;
}

/**
 * What a seller pays for the extra points it gave a buyer, when they are final (`charge`), or gets
 * back when a later refund took some back (`return`): marketing PR 6.8, ADR-0081.
 */
export interface SellerPointsEntry {
  /** The charge of the points program (the ledger rows' source: once per entry). */
  readonly entryId: Id<'LoyaltyShopCharge'>;
  readonly kind: 'charge' | 'return';
  readonly orderId: Id<'Order'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
  /** Without tax. */
  readonly amount: bigint;
  readonly currency: string;
  /** The tax goes on top of a `charge` at this rate; a `return` gives back its share of that tax. */
  readonly taxRateBps: number;
  readonly at: Temporal.Instant;
}

/**
 * When a delivered seller order's money is released to the seller (its eligibility anchor), for
 * promotions' cashback (customers phase 4c): the credit waits for it, so a refund or a dispute
 * inside the hold can still lower or cancel it. Answered only for a seller order the ledger holds.
 */
export interface SellerOrderPayoutAnchor {
  readonly orderId: Id<'Order'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
  readonly eligibleAt: Temporal.Instant;
  /**
   * An active payout hold covers the seller order now (on the seller order, such as a dispute's,
   * or on the whole seller): the seller's money is frozen, so a cashback waits too (Hassan M-2).
   */
  readonly onHold: boolean;
  /**
   * A chargeback was lost on the seller order: a dispute decision names it (whoever bears the
   * loss), or its dispute debits exceed what was reinstated.
   */
  readonly disputeLost: boolean;
}

/** How far a paid seller order's money is (marketing PR 6.1). */
export interface SellerOrderRelease {
  /** When its refund window ends; null while it is not delivered, or not known to the ledger. */
  readonly eligibleAt: Temporal.Instant | null;
  /** As {@link SellerOrderPayoutAnchor.onHold}. */
  readonly onHold: boolean;
  /** As {@link SellerOrderPayoutAnchor.disputeLost}; it stays true when the loss is reversed later. */
  readonly disputeLost: boolean;
}

export type SellerOrderReleaseFailure = AccessDenied | { readonly code: 'validation.failed' };

/** Who bears the loss of a refund (ordering's closed list). */
export type RefundLossBearer = 'seller' | 'platform';

/** The units of one order line a refund gives back, with the line's refunds before it. */
export interface RefundedLine {
  readonly orderLineId: Id<'OrderLine'>;
  /** The order line's own quantity. */
  readonly lineQuantity: number;
  /** Units of the line refunded by earlier refunds that had not failed. */
  readonly unitsBefore: number;
  /** Units this refund gives back (1 up to what is left). */
  readonly units: number;
}

/** The shipping part of a refund, as cumulative amounts of the shipping charge. */
export interface RefundedShipping {
  /** The shipping charge refunded by earlier refunds that had not failed (tax included). */
  readonly refundedBefore: bigint;
  /** The same after this refund (above `refundedBefore`). */
  readonly refundedAfter: bigint;
  /**
   * What the customer paid for delivery on the seller order, tax included: the whole that
   * `refundedAfter` runs up to. The ledger's `shipping` row is reversed in this proportion.
   */
  readonly charge: bigint;
  /**
   * Whether the platform's carrier delivers the seller order (it has a frozen delivery quote).
   * Such an order has no `shipping` row and nothing of its fee is reversed, except an order paid
   * before this rule: its row is there, and is reversed like any other.
   */
  readonly platformDelivered: boolean;
}

/**
 * The facts of one succeeded refund, as ordering stored them: ids, numbers and the loss bearer. No
 * price: every amount is worked out from the ledger rows of the seller order.
 */
export interface RefundedSellerOrder {
  readonly refundId: Id<'Refund'>;
  readonly orderId: Id<'Order'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
  readonly currency: string;
  readonly lossBearer: RefundLossBearer;
  /** When Stripe confirmed the refund. */
  readonly settledAt: Temporal.Instant;
  readonly lines: readonly RefundedLine[];
  readonly shipping: RefundedShipping | null;
}

/** Who confirmed a delivery: the carrier's booking reached `delivered`, or the seller clicked. */
export type DeliverySource = 'carrier' | 'seller-click';

/**
 * The delivery of one seller order, as ordering stored it (package 6b). `source` is `carrier` when
 * the seller order's carrier booking reached progress `delivered`; every other delivery (the
 * seller's click, a pickup handover) is `seller-click`.
 */
export interface SellerOrderDelivered {
  readonly orderId: Id<'Order'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
  /** When the buyer placed the order: the hold days in force then are the ones that apply. */
  readonly orderedAt: Temporal.Instant;
  readonly deliveredAt: Temporal.Instant;
  readonly source: DeliverySource;
}

/** The disputes a seller lost in one window (the seller health feed). */
export interface SellerLostDisputeCount {
  readonly lost: number;
}

/** Why the seller health feed failed. */
export type SellerLostDisputesFailure = AccessDenied | { readonly code: 'validation.failed' };

/**
 * What `ordering` calls. Each method takes the caller's `CallContext` unchanged and is not
 * exposed over HTTP.
 */
export interface CommissionPayoutsFacade {
  /**
   * The commission rate in force for each Offer of each seller (at most 100 distinct sellers), for
   * ordering to freeze on the order lines at checkout. Any failure fails the whole call (fail closed),
   * also a product whose category cannot be read while categories have a difference. Not inside a unit.
   */
  commissionRates(
    context: CallContext,
    sellers: readonly SellerOffers[],
    exclusive?: ExclusiveBuyer | null,
  ): Promise<Result<CommissionRateMap, CommissionPayoutsFailure>>;

  /**
   * The commission the signed-in seller would pay on `amount` (minor units of the Market
   * currency, 0 up to 10^12): its own rate or the Market's, the provisional tax taken out of a
   * tax-inclusive amount, and the ledger's rounding, so a screen shows the number the ledger will
   * post. The seller comes from the session only (an approved seller, never an acting-as session);
   * nobody else's rate can be asked. Read only. Used by `promotions`' payout preview and by
   * `pricing`'s "You receive (est.)" of the seller's Offer page (behind its own seller route).
   */
  ownCommissionOn(
    context: CallContext,
    request: {
      readonly amount: bigint;
      readonly taxInclusive: boolean;
      /** The line's own tax rate (0..5000), looked up on the server. Required: no fallback. */
      readonly taxRateBps: number;
      /**
       * The Offer the amount is for: the difference of its category counts. Null: no Offer is chosen, so
       * the general rate is the estimate.
       */
      readonly offerId: Id<'Offer'> | null;
    },
  ): Promise<Result<OwnCommissionPreview, CommissionPayoutsFailure>>;

  /** The same for up to 100 amounts in one reading, in their order: every line at the same rates. */
  ownCommissionsOn(
    context: CallContext,
    request: {
      readonly amounts: readonly bigint[];
      readonly taxInclusive: boolean;
      readonly taxRateBps: number;
      readonly offerId: Id<'Offer'> | null;
    },
  ): Promise<Result<readonly OwnCommissionPreview[], CommissionPayoutsFailure>>;

  /**
   * Writes the ledger rows of a paid seller order (system actor only). Idempotent: a seller order
   * already in the ledger writes nothing and answers `already-recorded`.
   */
  recordSellerOrderPaid(
    context: CallContext,
    paid: PaidSellerOrder,
  ): Promise<Result<'recorded' | 'already-recorded', CommissionPayoutsFailure>>;

  /**
   * Debits a seller's cashback from the seller order's payout (system actor only; promotions'
   * delivery handler). Idempotent per credit: a credit already in the ledger writes nothing and
   * answers `already-recorded`. The seller order must already be in the ledger, and be the
   * seller's (otherwise `commission-payouts.ledger-inconsistent`, nothing written; the caller
   * retries).
   */
  recordSellerCashback(
    context: CallContext,
    cashback: SellerCashback,
  ): Promise<Result<'recorded' | 'already-recorded', CommissionPayoutsFailure>>;

  /**
   * Credits back to the seller what a refund took back of its cashback (system actor only;
   * promotions' refund handler, phase 4c-2). Idempotent per clawback: `already-recorded`. The
   * cashback's own row must exist for that seller order, seller and order, and what is returned in
   * all is at most the cashback (otherwise `commission-payouts.ledger-inconsistent`, nothing
   * written).
   */
  recordSellerCashbackReturn(
    context: CallContext,
    returned: SellerCashbackReturn,
  ): Promise<Result<'recorded' | 'already-recorded', CommissionPayoutsFailure>>;

  /**
   * Debits a seller for its extra points from the payout of the seller order they came with, tax on
   * top, or credits a part of it back (system actor only; loyalty). A debit after that payout is
   * taken from the next one. Idempotent per entry: `already-recorded`. One charge a seller order, at
   * most its goods, and no more back than was charged (otherwise
   * `commission-payouts.ledger-inconsistent`, nothing written).
   */
  recordSellerPoints(
    context: CallContext,
    entry: SellerPointsEntry,
  ): Promise<Result<'recorded' | 'already-recorded', CommissionPayoutsFailure>>;

  /**
   * The eligibility anchor of a seller order the ledger holds (system actor only; customers phase
   * 4c). `commission-payouts.not-anchored` when the ledger has no such seller order or its
   * delivery is not anchored yet.
   */
  sellerOrderPayoutAnchor(
    context: CallContext,
    sellerOrderId: Id<'SellerOrder'>,
  ): Promise<Result<SellerOrderPayoutAnchor, CommissionPayoutsFailure>>;

  /**
   * How far a paid seller order's money is (rule `system`): {@link sellerOrderPayoutAnchor} for a
   * caller that also asks before the delivery.
   */
  sellerOrderRelease(
    context: CallContext,
    sellerOrderId: Id<'SellerOrder'>,
  ): Promise<Result<SellerOrderRelease, SellerOrderReleaseFailure>>;

  /**
   * The seller orders a lost chargeback was decided on since an instant, the newest first and at
   * most 1000 (rule `system`).
   */
  sellerOrdersLostToDisputes(
    context: CallContext,
    since: Temporal.Instant,
  ): Promise<Result<readonly Id<'SellerOrder'>[], SellerOrderReleaseFailure>>;

  /**
   * Writes the ledger reversal rows of a succeeded refund (system actor only), in one unit. When
   * the platform bears the loss, or the refund reverses nothing, no row is written
   * (`nothing-to-post`). Idempotent: a refund already in the ledger writes nothing and answers
   * `already-recorded`.
   */
  recordRefund(
    context: CallContext,
    refund: RefundedSellerOrder,
  ): Promise<Result<'recorded' | 'already-recorded' | 'nothing-to-post', CommissionPayoutsFailure>>;

  /**
   * Freezes the eligibility anchor of a delivered seller order (system actor only): the delivery
   * instant plus the hold days of the seller's effective payout terms (carrier hold or
   * seller-click hold by `source`). Set once and idempotent: a seller order already anchored
   * changes nothing and answers `already-anchored`.
   */
  recordSellerOrderDelivered(
    context: CallContext,
    delivered: SellerOrderDelivered,
  ): Promise<Result<'anchored' | 'already-anchored', CommissionPayoutsFailure>>;

  /**
   * The seller health feed (rule `system`): for each window `[from, to)` the disputes the seller
   * lost, counted from the seller-fault decisions an admin took in it that no later decision
   * reversed, in one read (at most 8 windows). The caller works the windows out in the seller's
   * own zone (ADR-0005). Counters only.
   */
  sellerLostDisputes(
    context: CallContext,
    sellerId: Id<'Seller'>,
    windows: readonly { readonly from: Temporal.Instant; readonly to: Temporal.Instant }[],
  ): Promise<Result<readonly SellerLostDisputeCount[], SellerLostDisputesFailure>>;
}

/** Nest token of the {@link CommissionPayoutsFacade}, provided by `CommissionPayoutsModule`. */
export const COMMISSION_PAYOUTS_FACADE = Symbol('COMMISSION_PAYOUTS_FACADE');
