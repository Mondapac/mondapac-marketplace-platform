import type { Id, Temporal } from '@mondapac/shared-kernel';
import type { BlockReason } from './payout';
import type { HoldOrigin, HoldReason } from './payout-hold';

// The admin Held money list (accounting PR 2.2): everything that stops money on its way to a
// seller. A row is an active payout hold (over a whole seller or one seller order), or a seller the
// last payout run could not pay. No amount is stored: each is worked out here from the ledger.
//
// Each seller order's money is counted in one row only, so the rows add up: the oldest hold on
// that order, else the oldest hold over the whole seller, else the blocked seller. A hold whose
// money another row carries says so (`alsoStopped`).

/** Why a run did not pay, as far as this list shows it: a payout that waits for approval is on the Payouts page. */
export const BLOCKED_REASONS = [
  'account-not-ready',
  'zone-missing',
  'below-minimum',
  'payouts-paused',
  'second-factor-required',
  'business-id-recheck',
  'cooling-off',
] as const satisfies readonly BlockReason[];
export type BlockedReason = (typeof BLOCKED_REASONS)[number];

export type HeldReason = HoldReason | BlockedReason;

export const HELD_VIEWS = ['all', 'held', 'blocked', 'over-14-days'] as const;
export type HeldView = (typeof HELD_VIEWS)[number];
export const LONG_WAIT_HOURS = 14 * 24;

export const HELD_SCOPES = ['seller', 'order'] as const;
export type HeldScope = (typeof HELD_SCOPES)[number];

export const HELD_SORT_KEYS = ['since', 'amount'] as const;
export type HeldSortKey = (typeof HELD_SORT_KEYS)[number];

export const HELD_EXPORT_COLUMNS = ['order', 'scope', 'placed-by', 'seller-id'] as const;
export type HeldExportColumn = (typeof HELD_EXPORT_COLUMNS)[number];

/** A seller order's money that is in no payout. */
export interface OpenMoney {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly net: bigint;
  /** Null while it is not delivered. */
  readonly eligibleAt: Temporal.Instant | null;
}

export interface SellerMoney {
  readonly open: readonly OpenMoney[];
  /** What the seller owes the platform now. */
  readonly receivable: bigint;
}

export interface ActiveHold {
  readonly id: Id<'PayoutHold'>;
  readonly sellerId: Id<'Seller'>;
  readonly sellerOrderId: Id<'SellerOrder'> | null;
  readonly reason: HoldReason;
  readonly origin: HoldOrigin;
  /** What the system placed it for (a dispute's hold: the dispute). */
  readonly sourceRef: string;
  readonly placedAt: Temporal.Instant;
}

export interface BlockedSeller {
  readonly sellerId: Id<'Seller'>;
  readonly reason: BlockedReason;
}

export interface HeldRow {
  /** `hold:<hold id>` or `seller:<seller id>`. */
  readonly key: string;
  readonly kind: 'held' | 'blocked';
  readonly sellerId: Id<'Seller'>;
  readonly sellerOrderId: Id<'SellerOrder'> | null;
  readonly reason: HeldReason;
  readonly amountMinor: bigint;
  readonly since: Temporal.Instant;
  readonly alsoStopped: boolean;
  readonly hold: ActiveHold | null;
}

export interface HeldFacts {
  /** Every active hold, the oldest first. */
  readonly holds: readonly ActiveHold[];
  readonly blocked: readonly BlockedSeller[];
  /** The sellers with a hold over the whole seller, and the blocked ones. */
  readonly sellers: ReadonlyMap<Id<'Seller'>, SellerMoney>;
  /** The open money of the held seller orders of any other seller; absent is none. */
  readonly orders: ReadonlyMap<Id<'SellerOrder'>, bigint>;
  readonly now: Temporal.Instant;
}

/** What the seller owes: orders worth less than what was paid for them, less what was taken back. */
export function receivableOf(
  nets: readonly { readonly sellerOrderId: Id<'SellerOrder'>; readonly net: bigint }[],
  takenAmounts: ReadonlyMap<Id<'SellerOrder'>, bigint>,
  nettedTotal: bigint,
): bigint {
  let owed = 0n;
  for (const { sellerOrderId, net } of nets) {
    const shortfall = (takenAmounts.get(sellerOrderId) ?? 0n) - net;
    if (shortfall > 0n) owed += shortfall;
  }
  return owed > nettedTotal ? owed - nettedTotal : 0n;
}

const isDue = (
  money: OpenMoney,
  now: Temporal.Instant,
): money is OpenMoney & {
  readonly eligibleAt: Temporal.Instant;
} => money.eligibleAt !== null && money.eligibleAt.epochNanoseconds <= now.epochNanoseconds;

/** The rows of the list, in no particular order (see the file comment). */
export function heldRows({ holds, blocked, sellers, orders, now }: HeldFacts): HeldRow[] {
  const wholeSeller = new Map<Id<'Seller'>, ActiveHold>();
  const byOrder = new Map<Id<'SellerOrder'>, ActiveHold>();
  for (const hold of holds) {
    if (hold.sellerOrderId === null) {
      if (!wholeSeller.has(hold.sellerId)) wholeSeller.set(hold.sellerId, hold);
    } else if (!byOrder.has(hold.sellerOrderId)) byOrder.set(hold.sellerOrderId, hold);
  }
  const openByOrder = new Map(orders);
  for (const money of sellers.values()) {
    for (const { sellerOrderId, net } of money.open) openByOrder.set(sellerOrderId, net);
  }

  // Counted once each: a second hold on an order is another reason, not another order's money.
  const holdsOn = new Map<string, number>();
  for (const hold of holds) {
    const on = hold.sellerOrderId ?? hold.sellerId;
    holdsOn.set(on, (holdsOn.get(on) ?? 0) + 1);
  }

  const rows = holds.map((hold): HeldRow => {
    const { sellerId, sellerOrderId } = hold;
    let amountMinor = 0n;
    if (sellerOrderId !== null) {
      if (byOrder.get(sellerOrderId) === hold) amountMinor = openByOrder.get(sellerOrderId) ?? 0n;
    } else if (wholeSeller.get(sellerId) === hold) {
      const money = sellers.get(sellerId);
      const open = (money?.open ?? [])
        .filter((item) => !byOrder.has(item.sellerOrderId))
        .reduce((sum, item) => sum + item.net, 0n);
      // The run takes what the seller owes out of the payout, so that part is not held for them.
      const left = open - (money?.receivable ?? 0n);
      amountMinor = left > 0n ? left : 0n;
    }
    return {
      key: `hold:${hold.id}`,
      kind: 'held',
      sellerId,
      sellerOrderId,
      reason: hold.reason,
      amountMinor,
      since: hold.placedAt,
      alsoStopped:
        holdsOn.get(sellerOrderId ?? sellerId)! > 1 ||
        (sellerOrderId !== null && wholeSeller.has(sellerId)),
      hold,
    };
  });

  for (const { sellerId, reason } of blocked) {
    // The run says "paused" because of the hold, which has its own row.
    if (wholeSeller.has(sellerId)) continue;
    const money = sellers.get(sellerId);
    if (money === undefined) continue;
    const due = money.open
      .filter((item) => !byOrder.has(item.sellerOrderId))
      .filter((item) => isDue(item, now)) as (OpenMoney & {
      readonly eligibleAt: Temporal.Instant;
    })[];
    const amountMinor = due.reduce((sum, item) => sum + item.net, 0n) - money.receivable;
    if (amountMinor <= 0n) continue;
    const since = due.reduce(
      (oldest, item) =>
        item.eligibleAt.epochNanoseconds < oldest.epochNanoseconds ? item.eligibleAt : oldest,
      due[0]!.eligibleAt,
    );
    rows.push({
      key: `seller:${sellerId}`,
      kind: 'blocked',
      sellerId,
      sellerOrderId: null,
      reason,
      amountMinor,
      since,
      alsoStopped: false,
      hold: null,
    });
  }
  return rows;
}

/** Every field is an AND; null leaves it out. The view is apart: the counts are per view. */
export interface HeldFilter {
  readonly reason: HeldReason | null;
  readonly scope: HeldScope | null;
  readonly sellerId: Id<'Seller'> | null;
  /** The sellers a store-name search found. */
  readonly sellerIds: ReadonlySet<string> | null;
  /** The seller orders of the order a reference names. */
  readonly sellerOrderIds: ReadonlySet<string> | null;
  /** Held or due at or after `from`, before `to`. */
  readonly from: Temporal.Instant | null;
  readonly to: Temporal.Instant | null;
  readonly minAmount: bigint | null;
  readonly maxAmount: bigint | null;
}

export function matchesFilter(row: HeldRow, filter: HeldFilter): boolean {
  const since = row.since.epochNanoseconds;
  return (
    (filter.reason === null || row.reason === filter.reason) &&
    (filter.scope === null || (row.sellerOrderId === null ? 'seller' : 'order') === filter.scope) &&
    (filter.sellerId === null || row.sellerId === filter.sellerId) &&
    (filter.sellerIds === null || filter.sellerIds.has(row.sellerId)) &&
    (filter.sellerOrderIds === null ||
      (row.sellerOrderId !== null && filter.sellerOrderIds.has(row.sellerOrderId))) &&
    (filter.from === null || since >= filter.from.epochNanoseconds) &&
    (filter.to === null || since < filter.to.epochNanoseconds) &&
    (filter.minAmount === null || row.amountMinor >= filter.minAmount) &&
    (filter.maxAmount === null || row.amountMinor <= filter.maxAmount)
  );
}

export function inView(row: HeldRow, view: HeldView, now: Temporal.Instant): boolean {
  switch (view) {
    case 'all':
      return true;
    case 'held':
    case 'blocked':
      return row.kind === view;
    case 'over-14-days':
      return row.since.epochNanoseconds < now.subtract({ hours: LONG_WAIT_HOURS }).epochNanoseconds;
  }
}

const compare = (a: bigint | string, b: bigint | string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Sorted by the key; the row's own key breaks every tie, so pages never repeat a row. */
export function sortRows(
  rows: readonly HeldRow[],
  key: HeldSortKey,
  direction: 'asc' | 'desc',
): HeldRow[] {
  const sign = direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const first =
      key === 'since'
        ? compare(a.since.epochNanoseconds, b.since.epochNanoseconds)
        : compare(a.amountMinor, b.amountMinor);
    return sign * (first || compare(a.key, b.key));
  });
}
