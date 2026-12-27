import type { Id, Temporal } from '@mondapac/shared-kernel';
import type { DeliveryCostStatus } from './delivery-cost';

// The one rule of Mondapac's net revenue (net revenue, PR 2.1): what is left for the platform of the
// money of one paid order, after the sellers, the courier, the payment provider and the credit given
// for it. Everything belongs to the day the order was paid. Money is minor units of the order's
// currency, before GST on Mondapac's own fees and costs: no tax is worked out here.
//
// The sum of the parts is cash: what the buyer paid, less what went back, less the sellers' share,
// less the courier, less the fees, less the credit given, less what a bank took. Tax collected on
// top of the prices is not revenue and is in no part. `order-net-revenue.spec.ts` holds this
// identity to the last cent.

/**
 * How far one part of an order is known. Only `known` has an amount: an unknown is never 0.
 * - `waiting`: a later event settles it (nothing read yet, the seller ledger is behind, no courier
 *   yet, a fee not read yet);
 * - `disputed`: a bank took money and the dispute is not settled;
 * - `unknown`: nobody will tell (a fee in another currency, a courier price that cannot be read);
 * - `not-recorded`: the order is older than the records.
 */
export const PART_STATES = ['known', 'waiting', 'disputed', 'unknown', 'not-recorded'] as const;
export type PartState = (typeof PART_STATES)[number];
type OpenState = Exclude<PartState, 'known'>;

/**
 * Whether an order counts. One part that is not known leaves the WHOLE order out, with all its parts
 * and its GMV: the figure would otherwise look better than it is.
 */
export const NET_REVENUE_STATUSES = [
  'counted',
  'waiting',
  'disputed',
  'unknown',
  'not-recorded',
] as const;
export type NetRevenueStatus = (typeof NET_REVENUE_STATUSES)[number];

/** The statuses that a later read can still settle. */
export const UNSETTLED_NET_REVENUE_STATUSES = [
  'waiting',
  'disputed',
  'unknown',
] as const satisfies readonly NetRevenueStatus[];

/** The state that decides, from the one no event will ever settle to the one that is known. */
const DECIDING: readonly PartState[] = ['not-recorded', 'unknown', 'disputed', 'waiting', 'known'];
const decidingOf = (states: readonly PartState[]): PartState =>
  DECIDING.find((state) => states.includes(state)) ?? 'known';

/** One part of an order: its amount only when it is known. */
export type Part =
  | { readonly state: 'known'; readonly amount: bigint }
  | { readonly state: OpenState; readonly amount: null };

const known = (amount: bigint): Part => ({ state: 'known', amount });
const open = (state: OpenState): Part => ({ state, amount: null });

const sum = (values: Iterable<bigint>): bigint => {
  let total = 0n;
  for (const value of values) total += value;
  return total;
};

// ---------------------------------------------------------------------------------------------
// What the owners report

/** An amount with its tax: `amount` includes the tax. */
interface WithTax {
  readonly amount: bigint;
  readonly tax: bigint;
}

export interface OrderGoodsLine {
  readonly orderLineId: Id<'OrderLine'>;
  /** What the buyer was charged for it. */
  readonly goods: WithTax;
  /** Whether the price includes the tax: the basis of `platformDiscount` and of `refund-sale`. */
  readonly taxInclusive: boolean;
  readonly platformDiscount: bigint;
}

export interface OrderGoodsRefund {
  readonly refundId: Id<'Refund'>;
  readonly lossBearer: 'seller' | 'platform';
  /** The ledger worker has handled it. */
  readonly ledgerRecorded: boolean;
  readonly lines: readonly { readonly orderLineId: Id<'OrderLine'>; readonly goods: WithTax }[];
}

/** One paid order as ordering and then the seller ledger reported it: one read. */
export interface OrderGoodsSource {
  readonly orderId: Id<'Order'>;
  readonly currency: string;
  readonly paidAt: Temporal.Instant;
  readonly sellerOrders: readonly {
    readonly sellerOrderId: Id<'SellerOrder'>;
    readonly ledgerState: 'pending' | 'recorded' | 'not-applicable';
    /** A courier delivers it, so `reporting.delivery_costs` has, or will have, its row. */
    readonly courier: boolean;
    readonly lines: readonly OrderGoodsLine[];
  }[];
  readonly refunds: readonly OrderGoodsRefund[];
  /** The `refund-sale` rows of the seller ledger. */
  readonly refundSales: readonly {
    readonly refundId: string;
    readonly orderLineId: Id<'OrderLine'> | null;
    readonly amount: bigint;
  }[];
  /** `commission` less `refund-commission`, as the seller ledger held it at this read. */
  readonly ledgerCommission: bigint;
}

export interface OrderCashback {
  readonly funding: 'SELLER' | 'PLATFORM' | 'CO_FUNDED';
  readonly state: 'pending' | 'granted' | 'failed';
  readonly amount: bigint;
  /** What was really taken back, never what was asked for. */
  readonly clawedBack: bigint;
  readonly currency: string;
}

export interface OrderFees {
  readonly state: 'read' | 'waiting' | 'unreadable';
  readonly charges: readonly FeeCharge[];
}

/** The kinds of fee Stripe takes for an order, as payments reports them. */
export const FEE_CHARGE_KINDS = ['payment-processing', 'dispute'] as const;
export type FeeChargeKind = (typeof FEE_CHARGE_KINDS)[number];

/** One fee Stripe took. It never changes. */
export interface FeeCharge {
  readonly feeChargeId: Id<'FeeCharge'>;
  readonly kind: FeeChargeKind;
  /** Minor units of `currency`, above zero, the tax included. */
  readonly amount: bigint;
  /** The tax Stripe stated inside it; null when it stated none: unknown, never 0. */
  readonly tax: bigint | null;
  /** The currency of the Stripe balance: it can differ from the Market's. */
  readonly currency: string;
  readonly chargedAt: Temporal.Instant;
}

export interface OrderDispute {
  readonly disputeId: string;
  readonly amount: bigint;
  readonly currency: string;
  readonly fundsWithdrawn: boolean;
  readonly fundsReinstated: boolean;
  readonly outcome: 'won' | 'lost' | null;
  /** It is about the payment the order itself holds. */
  readonly ofOrderPayment: boolean;
}

/** A `dispute-debit` (`repaid`) or `dispute-reinstate` row of the seller ledger. */
export interface DisputeLedgerRow {
  readonly disputeId: string;
  readonly kind: 'repaid' | 'given-back';
  readonly amount: bigint;
}

// ---------------------------------------------------------------------------------------------
// What each owner's read comes to: stored on the order's row until a newer read

/** The order's goods. `state` covers the discounts and the refunds; both are null unless known. */
export interface OrderGoods {
  readonly state: Exclude<PartState, 'disputed' | 'unknown'>;
  /** Goods after discounts, without GST, refunds not taken off: known for every order read. */
  readonly gmv: bigint;
  readonly sellerOrderIds: readonly Id<'SellerOrder'>[];
  /** How many of them a courier delivers. */
  readonly courierSellerOrders: number;
  /** See {@link OrderGoodsSource.ledgerCommission}: reporting's own rows must agree with it. */
  readonly ledgerCommission: bigint;
  readonly platformDiscounts: bigint | null;
  readonly platformRefunds: bigint | null;
}

/**
 * The goods of an order: the discounts the platform paid and the refunds it bore.
 *
 * - The sale and refund rows reach the seller ledger later, by a worker. Until they are all there
 *   the order waits; one older than the ledger never gets them.
 * - A discount comes back only as far as a refund took more from the seller than it gave the buyer.
 *   Both are compared per line on the price as set, so the tax a Market adds on top is taken out of
 *   the buyer's side first. Ordering rounds a partial refund down and the ledger to the nearest, so
 *   a line can be off by one minor unit per refund until all its units are back, below zero too:
 *   that cent is really the platform's, and a complete refund ends exactly at 0.
 * - A refund the platform bears has no ledger row: the seller keeps the sale, the platform pays the
 *   goods. Its delivery part is in the delivery result.
 * - Ordering is read before the ledger. A `refund-sale` of a refund ordering did not report yet
 *   means that a refund landed between the two reads: the order waits for the next read.
 *
 * Throws `RangeError` where the two owners cannot both be right.
 */
export function orderGoodsOf(source: OrderGoodsSource): OrderGoods {
  const lines = source.sellerOrders.flatMap((part) => part.lines);
  const figures = {
    gmv: sum(lines.map((line) => line.goods.amount - line.goods.tax)),
    sellerOrderIds: source.sellerOrders.map((part) => part.sellerOrderId),
    courierSellerOrders: source.sellerOrders.filter((part) => part.courier).length,
    ledgerCommission: source.ledgerCommission,
  };
  const without = (state: 'waiting' | 'not-recorded'): OrderGoods => ({
    ...figures,
    state,
    platformDiscounts: null,
    platformRefunds: null,
  });
  if (source.sellerOrders.some((part) => part.ledgerState === 'not-applicable')) {
    return without('not-recorded');
  }
  const refunds = new Map<string, OrderGoodsRefund>(source.refunds.map((r) => [r.refundId, r]));
  if (
    source.sellerOrders.some((part) => part.ledgerState !== 'recorded') ||
    source.refunds.some((refund) => !refund.ledgerRecorded) ||
    source.refundSales.some((row) => !refunds.has(row.refundId))
  ) {
    return without('waiting');
  }

  const lineIds = new Set<string>(lines.map((line) => line.orderLineId));
  if (
    source.refundSales.some((row) => row.orderLineId === null || !lineIds.has(row.orderLineId)) ||
    source.refunds.some((refund) => refund.lines.some((line) => !lineIds.has(line.orderLineId)))
  ) {
    throw new RangeError(`reporting: a refund of order ${source.orderId} names an unknown line`);
  }
  let platformDiscounts = 0n;
  let platformRefunds = 0n;
  for (const line of lines) {
    const given = (bearer: OrderGoodsRefund['lossBearer']): bigint[] =>
      source.refunds
        .filter((refund) => refund.lossBearer === bearer)
        .flatMap((refund) => refund.lines)
        .filter((part) => part.orderLineId === line.orderLineId)
        .map(({ goods }) => (line.taxInclusive ? goods.amount : goods.amount - goods.tax));
    const bySeller = given('seller');
    const takenFromSeller = sum(
      source.refundSales
        .filter((row) => row.orderLineId === line.orderLineId)
        .map((row) => row.amount),
    );
    const left = line.platformDiscount - (takenFromSeller - sum(bySeller));
    const rounding = BigInt(bySeller.length);
    if (left < -rounding || left > line.platformDiscount + rounding) {
      throw new RangeError(
        `reporting: the refunds of order line ${line.orderLineId} do not add up`,
      );
    }
    platformDiscounts += left;
    platformRefunds += sum(given('platform'));
  }
  return { ...figures, state: 'known', platformDiscounts, platformRefunds };
}

/**
 * The cashback the platform funds: what was given less what was really taken back. One that waits in
 * the wallet is money already committed; a failed one was never paid; a seller's is the seller's.
 */
export function cashbackOf(credits: readonly OrderCashback[], currency: string): Part {
  const ours = credits.filter((credit) => credit.funding !== 'SELLER' && credit.state !== 'failed');
  if (ours.some((credit) => credit.currency !== currency)) return open('unknown');
  return known(
    sum(
      ours.map((credit) => {
        if (credit.clawedBack < 0n || credit.clawedBack > credit.amount) {
          throw new RangeError('reporting: more cashback taken back than given');
        }
        return credit.amount - credit.clawedBack;
      }),
    ),
  );
}

/** What the payment provider took, as it stated it. `read` without a charge is a real zero. */
export function feesOf(fees: OrderFees, currency: string): Part {
  if (fees.state === 'unreadable') return open('unknown');
  if (fees.charges.some((charge) => charge.currency !== currency)) return open('unknown');
  if (fees.state === 'waiting') return open('waiting');
  return known(sum(fees.charges.map((charge) => charge.amount)));
}

/**
 * What the banks took for good: withdrawn, less given back, less what the sellers repaid and still
 * bear. While nobody decided the sellers' share, the whole amount is the platform's.
 *
 * - An inquiry, or a dispute that withdrew nothing, costs nothing; while a seller repays one all the
 *   same, the order is `disputed`.
 * - Money withdrawn without an outcome, or won and not back yet, leaves the order `disputed`; so
 *   does a loss below zero (a bank gave the money back and a seller still repays it): an admin
 *   settles that one.
 * - A dispute that took money for another payment than the order's is a mismatch: `unknown`, unless
 *   payments does not know the order's payment yet (its fees wait).
 *
 * `fees` is a read not newer than the disputes', and the ledger rows one not older.
 */
export function lostDisputesOf(
  disputes: readonly OrderDispute[],
  ledger: readonly DisputeLedgerRow[],
  fees: OrderFees['state'],
  currency: string,
): Part {
  const ids = new Set(disputes.map((dispute) => dispute.disputeId));
  const states: OpenState[] = ledger.some((row) => !ids.has(row.disputeId)) ? ['waiting'] : [];
  let lost = 0n;
  for (const dispute of disputes) {
    const repaid = sum(
      ledger
        .filter((row) => row.disputeId === dispute.disputeId)
        .map((row) => (row.kind === 'repaid' ? row.amount : -row.amount)),
    );
    if (!dispute.fundsWithdrawn) {
      if (dispute.outcome === 'lost' || repaid !== 0n) states.push('disputed');
      continue;
    }
    if (!dispute.ofOrderPayment) {
      states.push(fees === 'waiting' ? 'waiting' : 'unknown');
      continue;
    }
    if (dispute.currency !== currency) {
      states.push('unknown');
      continue;
    }
    const loss = (dispute.fundsReinstated ? 0n : dispute.amount) - repaid;
    const settled =
      dispute.outcome === 'lost' || (dispute.outcome === 'won' && dispute.fundsReinstated);
    if (!settled || loss < 0n) states.push('disputed');
    else lost += loss;
  }
  const state = decidingOf(states);
  return state === 'known' ? known(lost) : open(state);
}

// ---------------------------------------------------------------------------------------------
// The order

/** One courier delivery of the order, as `reporting.delivery_costs` holds it. */
export interface OrderDelivery {
  readonly status: DeliveryCostStatus;
  readonly buyerPaid: bigint;
  readonly fees: bigint;
  readonly creditedByMistake: bigint;
  readonly result: bigint | null;
}

/** Everything an order's figure is made of; an owner not read yet is null. */
export interface OrderNetRevenueInput {
  readonly goods: OrderGoods | null;
  readonly cashback: Part | null;
  readonly fees: Part | null;
  readonly lostDisputes: Part | null;
  /** The delivery cost rows reporting holds for the order. */
  readonly deliveries: readonly OrderDelivery[];
  /** `commission` less `refund-commission` of the ledger rows reporting holds for the order. */
  readonly recordedCommission: bigint;
}

export interface OrderNetRevenue {
  readonly status: NetRevenueStatus;
  /** The signed sum of the parts; null unless `counted`. */
  readonly net: bigint | null;
  /** Added. */
  readonly commission: Part;
  /** Added; the only part that may be below zero for another reason than a rounding cent. */
  readonly deliveryResult: Part;
  /** The rest is taken off. */
  readonly platformDiscounts: Part;
  readonly cashback: Part;
  readonly platformRefunds: Part;
  readonly fees: Part;
  readonly lostDisputes: Part;
}

/**
 * The commission, once reporting's own ledger rows agree with what the ledger held when the order
 * was read. They differ while the ledger worker is behind, and after a refund that was posted since
 * that read: its commission would be gone before the discount it gave back is known.
 */
function commissionOf(goods: OrderGoods | null, recorded: bigint): Part {
  if (goods === null) return open('waiting');
  if (goods.state !== 'known') return open(goods.state);
  return recorded === goods.ledgerCommission ? known(recorded) : open('waiting');
}

/**
 * The delivery result of every courier part, as the delivery cost report has it: free delivery and
 * the fleet's fees are in it already. A pickup has no row and no result. A part closed before a
 * courier was booked has a result of 0, unless money of its delivery stayed with someone: what that
 * paid for will never be known.
 */
function deliveryResultOf(goods: OrderGoods | null, deliveries: readonly OrderDelivery[]): Part {
  if (goods === null) return open('waiting');
  const states: PartState[] = deliveries.length < goods.courierSellerOrders ? ['waiting'] : [];
  let result = 0n;
  for (const delivery of deliveries) {
    if (delivery.status === 'not-counted') {
      const settled =
        delivery.buyerPaid === 0n && delivery.fees === 0n && delivery.creditedByMistake === 0n;
      states.push(settled ? 'known' : 'unknown');
    } else if (delivery.status === 'confirmed' || delivery.status === 'estimate') {
      if (delivery.result === null) throw new RangeError('reporting: a told cost has a result');
      result += delivery.result;
    } else {
      states.push(delivery.status);
    }
  }
  const state = decidingOf(states);
  return state === 'known' ? known(result) : open(state);
}

/** Mondapac's net revenue of one order. The only place where the parts are added up. */
export function orderNetRevenueOf(input: OrderNetRevenueInput): OrderNetRevenue {
  const { goods } = input;
  const ofGoods = (amount: bigint | null): Part => {
    if (goods === null) return open('waiting');
    if (goods.state !== 'known') return open(goods.state);
    if (amount === null) throw new RangeError('reporting: known goods without an amount');
    return known(amount);
  };
  const parts = {
    commission: commissionOf(goods, input.recordedCommission),
    deliveryResult: deliveryResultOf(goods, input.deliveries),
    platformDiscounts: ofGoods(goods?.platformDiscounts ?? null),
    cashback: input.cashback ?? open('waiting'),
    platformRefunds: ofGoods(goods?.platformRefunds ?? null),
    fees: input.fees ?? open('waiting'),
    lostDisputes: input.lostDisputes ?? open('waiting'),
  };
  const state = decidingOf(Object.values(parts).map((part) => part.state));
  if (state !== 'known') return { ...parts, status: state, net: null };
  const of = (part: Part): bigint => part.amount ?? 0n;
  return {
    ...parts,
    status: 'counted',
    net:
      of(parts.commission) +
      of(parts.deliveryResult) -
      of(parts.platformDiscounts) -
      of(parts.cashback) -
      of(parts.platformRefunds) -
      of(parts.fees) -
      of(parts.lostDisputes),
  };
}

// ---------------------------------------------------------------------------------------------
// Credit that belongs to no order

export const PLATFORM_CREDIT_KINDS = [
  'referrer-reward',
  'referee-reward',
  'admin-credit',
  'points-reward',
] as const;
export type PlatformCreditKind = (typeof PLATFORM_CREDIT_KINDS)[number];
/** The owner's list the credit is read from: an id is unique within it only. */
export const PLATFORM_CREDIT_SOURCES = ['promotions', 'wallet', 'wallet-points'] as const;
export type PlatformCreditSource = (typeof PLATFORM_CREDIT_SOURCES)[number];
/** Where each kind comes from; the CHECK of `platform_credits` says the same. */
const SOURCE_OF: Readonly<Record<PlatformCreditKind, PlatformCreditSource>> = {
  'referrer-reward': 'promotions',
  'referee-reward': 'promotions',
  'admin-credit': 'wallet',
  'points-reward': 'wallet-points',
};

/**
 * One credit the platform gave outside an order: it counts on the day it was given. A cashback is
 * never one of these, it belongs to its order.
 */
export interface PlatformCredit {
  readonly source: PlatformCreditSource;
  readonly creditId: string;
  readonly kind: PlatformCreditKind;
  readonly currency: string;
  readonly givenAt: Temporal.Instant;
  /** 0 when it was never paid. */
  readonly amount: bigint;
  /** What was really taken back; the cost is `amount - takenBack`. */
  readonly takenBack: bigint;
}

/** Refuses a malformed credit (a programming error upstream). */
export function checkPlatformCredit(credit: PlatformCredit): void {
  if (
    credit.source !== SOURCE_OF[credit.kind] ||
    credit.amount < 0n ||
    credit.takenBack < 0n ||
    credit.takenBack > credit.amount
  ) {
    throw new RangeError(`reporting: platform credit ${credit.creditId} is malformed`);
  }
}
