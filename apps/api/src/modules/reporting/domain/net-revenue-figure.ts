import { MIN_MONEY_BASE, rateDelta, ratioBp } from './admin-kpi';
import type { LedgerReadiness } from './ledger';
import type { NetRevenueStatus } from './order-net-revenue';
import { delta, type Delta } from './period';

// Mondapac's net revenue of a range of Market days (net revenue, PR 3.1): the orders paid in it that
// count (`orderNetRevenueOf` decides that, one order at a time), added up, less the credits given in
// the range without an order. Before GST on Mondapac's own fees and costs. An amount is either whole
// or withheld with its reason; it is never shown early, partial, or as 0.

/**
 * The smallest share of the range's orders, and of their GMV, that must count before an amount shows
 * (basis points). Below it the figure would be mostly guesswork.
 */
export const MIN_COVERAGE_BP = 8_000;

/** The seven rows of the breakdown, in order. The last five are costs, sent as positive amounts. */
export const NET_REVENUE_PARTS = [
  'commission',
  'deliveryResult',
  'platformDiscounts',
  'cashbackAndCredits',
  'platformRefunds',
  'fees',
  'lostDisputes',
] as const;
export type NetRevenuePart = (typeof NET_REVENUE_PARTS)[number];
export type NetRevenueParts = Readonly<Record<NetRevenuePart, bigint>>;

export const NET_REVENUE_PART_SIGN: Readonly<Record<NetRevenuePart, 1n | -1n>> = {
  commission: 1n,
  deliveryResult: 1n,
  platformDiscounts: -1n,
  cashbackAndCredits: -1n,
  platformRefunds: -1n,
  fees: -1n,
  lostDisputes: -1n,
};

/** The orders of a range with one status, whose commission is all known or all not. */
export interface OrderGroup {
  readonly status: NetRevenueStatus;
  readonly commissionKnown: boolean;
  readonly orders: number;
  /** GMV without GST; an order whose goods were never read adds nothing. */
  readonly gmv: bigint;
  /** The stored parts, summed: all there on `counted` orders; `cashback` is the orders' own. */
  readonly commission: bigint;
  readonly deliveryResult: bigint;
  readonly platformDiscounts: bigint;
  readonly cashback: bigint;
  readonly platformRefunds: bigint;
  readonly fees: bigint;
  readonly lostDisputes: bigint;
}

/** What reporting holds of a range of Market days. */
export interface NetRevenueSums {
  readonly groups: readonly OrderGroup[];
  /** GMV without GST of the same days by the sales facts, which know an order before this does. */
  readonly salesGmv: bigint;
  /** Credits given on these days without an order, less what was taken back. */
  readonly credits: bigint;
}

/** One history that has to be read before any amount shows (`backfill_progress`). */
export interface HistoryState {
  readonly finished: boolean;
  /** Rows it refused and passed over. */
  readonly failedFacts: number;
}

export interface NetRevenueHistory {
  readonly orders: HistoryState;
  readonly referralCredits: HistoryState;
  readonly adminCredits: HistoryState;
  readonly pointsCredits: HistoryState;
}

/**
 * Why no amount shows:
 * - `history-not-loaded`: a backfill of the Market has not finished; `missing` names the parts;
 * - `ledger-not-ready`: the seller ledger has not matched the sales for a week (`LedgerReadiness`);
 * - `too-few-orders`: under {@link MIN_COVERAGE_BP} of the range's orders or GMV counts.
 */
export type Withheld = {
  readonly status: 'withheld';
  readonly reason: 'history-not-loaded' | 'ledger-not-ready' | 'too-few-orders';
  readonly missing: readonly NetRevenuePart[];
};

/**
 * The reason that holds for the whole Market, whatever the range; null when amounts may show.
 *
 * A credit the backfill refused is in no row and in no count, so it keeps the figure back until its
 * cause is fixed and the kind is read again. A refused order does not: it stays `waiting`, and the
 * coverage shows it.
 */
export function marketGateOf(
  history: NetRevenueHistory,
  readiness: LedgerReadiness,
): Withheld | null {
  if (!history.orders.finished) {
    return { status: 'withheld', reason: 'history-not-loaded', missing: NET_REVENUE_PARTS };
  }
  const credits = [history.referralCredits, history.adminCredits, history.pointsCredits];
  if (credits.some((kind) => !kind.finished || kind.failedFacts > 0)) {
    return { status: 'withheld', reason: 'history-not-loaded', missing: ['cashbackAndCredits'] };
  }
  return readiness.ready ? null : { status: 'withheld', reason: 'ledger-not-ready', missing: [] };
}

/** How many of the range's paid orders are in the amounts, and why the others are not. */
export interface NetRevenueCoverage {
  readonly orders: number;
  readonly counted: number;
  readonly leftOut: Readonly<Record<'waiting' | 'disputed' | 'unknown' | 'notRecorded', number>>;
}

const sumBy = <T>(rows: readonly T[], of: (row: T) => bigint): bigint =>
  rows.reduce((total, row) => total + of(row), 0n);
/** What the coverage of a set of orders is told by. */
export type CoverageGroup = Pick<OrderGroup, 'status' | 'orders' | 'gmv'>;

const ordersIn = (groups: readonly CoverageGroup[]): number =>
  groups.reduce((total, group) => total + group.orders, 0);

export function coverageOf(groups: readonly CoverageGroup[]): NetRevenueCoverage {
  const of = (status: NetRevenueStatus) => ordersIn(groups.filter((g) => g.status === status));
  return {
    orders: ordersIn(groups),
    counted: of('counted'),
    leftOut: {
      waiting: of('waiting'),
      disputed: of('disputed'),
      unknown: of('unknown'),
      notRecorded: of('not-recorded'),
    },
  };
}

/**
 * Whether `inside` is enough of the range, by orders and by GMV. An order never read has no GMV of
 * its own: the sales facts know it, so the larger of the two totals is the whole.
 */
export function isEnough(
  sums: { readonly groups: readonly CoverageGroup[]; readonly salesGmv: bigint },
  inside: readonly CoverageGroup[],
): boolean {
  const gmv = (groups: readonly CoverageGroup[]) => sumBy(groups, (group) => group.gmv);
  const ofOrders = gmv(sums.groups);
  const allGmv = sums.salesGmv > ofOrders ? sums.salesGmv : ofOrders;
  const reaches = (part: bigint, whole: bigint) =>
    part * 10_000n >= whole * BigInt(MIN_COVERAGE_BP);
  return (
    reaches(BigInt(ordersIn(inside)), BigInt(ordersIn(sums.groups))) && reaches(gmv(inside), allGmv)
  );
}

const TOO_FEW: Withheld = { status: 'withheld', reason: 'too-few-orders', missing: [] };

export type NetRevenueFigure =
  | Withheld
  | {
      readonly status: 'complete';
      readonly total: bigint;
      readonly parts: NetRevenueParts;
      /** The part of `cashbackAndCredits` that was given without an order. */
      readonly creditsWithoutOrder: bigint;
      /** GMV without GST of the counted orders: what the take rate is measured against. */
      readonly gmv: bigint;
      /** Net revenue ÷ `gmv`, basis points, below 0 on a loss; null with no sales. */
      readonly takeRateBp: number | null;
    };

/** Half up like {@link ratioBp}, and the same size on both sides of zero. */
const signedRatioBp = (amount: bigint, base: bigint): number | null => {
  if (amount >= 0n) return ratioBp(amount, base);
  const loss = ratioBp(-amount, base);
  return loss === null || loss === 0 ? loss : -loss;
};

/** Net revenue of a range. `gate` is {@link marketGateOf}. */
export function netRevenueFigureOf(sums: NetRevenueSums, gate: Withheld | null): NetRevenueFigure {
  if (gate !== null) return gate;
  const counted = sums.groups.filter((group) => group.status === 'counted');
  if (!isEnough(sums, counted)) return TOO_FEW;
  const parts: NetRevenueParts = {
    commission: sumBy(counted, (g) => g.commission),
    deliveryResult: sumBy(counted, (g) => g.deliveryResult),
    platformDiscounts: sumBy(counted, (g) => g.platformDiscounts),
    cashbackAndCredits: sumBy(counted, (g) => g.cashback) + sums.credits,
    platformRefunds: sumBy(counted, (g) => g.platformRefunds),
    fees: sumBy(counted, (g) => g.fees),
    lostDisputes: sumBy(counted, (g) => g.lostDisputes),
  };
  const total = sumBy(NET_REVENUE_PARTS, (part) => NET_REVENUE_PART_SIGN[part] * parts[part]);
  const gmv = sumBy(counted, (g) => g.gmv);
  return {
    status: 'complete',
    total,
    parts,
    creditsWithoutOrder: sums.credits,
    gmv,
    takeRateBp: signedRatioBp(total, gmv),
  };
}

export interface NetRevenueDeltas {
  /** Relative change; `na` unless both periods have an amount. */
  readonly total: Delta;
  /** Basis points of difference. */
  readonly takeRateBp: Delta;
}

const NA: Delta = { value: 0, direction: 'flat', state: 'na' };

export function netRevenueDeltasOf(
  current: NetRevenueFigure,
  previous: NetRevenueFigure,
): NetRevenueDeltas {
  if (current.status !== 'complete' || previous.status !== 'complete') {
    return { total: NA, takeRateBp: NA };
  }
  return {
    total: delta(current.total, previous.total, MIN_MONEY_BASE),
    takeRateBp: rateDelta(current.takeRateBp, previous.takeRateBp, previous.gmv >= MIN_MONEY_BASE),
  };
}

export type CommissionFigure =
  | { readonly status: 'withheld'; readonly reason: Withheld['reason'] }
  | { readonly status: 'complete'; readonly amount: bigint };

/** The commission of a range on its own, for a viewer who may see no other part. */
export interface RangeCommission {
  readonly figure: CommissionFigure;
  readonly orders: number;
  /** Of them, the orders whose commission is known. */
  readonly known: number;
}

/**
 * The commission of every order whose commission is known, after what refunds gave back, whether or
 * not the order's other parts are known. It says nothing about them, so it needs only the ledger's
 * key; and it can differ from the `commission` row of the breakdown, which holds counted orders only.
 */
export function commissionOf(sums: NetRevenueSums, gate: Withheld | null): RangeCommission {
  const known = sums.groups.filter((group) => group.commissionKnown);
  const reason = gate?.reason ?? (isEnough(sums, known) ? null : TOO_FEW.reason);
  return {
    figure:
      reason === null
        ? { status: 'complete', amount: sumBy(known, (g) => g.commission) }
        : { status: 'withheld', reason },
    orders: ordersIn(sums.groups),
    known: ordersIn(known),
  };
}

export function commissionDeltaOf(current: CommissionFigure, previous: CommissionFigure): Delta {
  return current.status === 'complete' && previous.status === 'complete'
    ? delta(current.amount, previous.amount, MIN_MONEY_BASE)
    : NA;
}
