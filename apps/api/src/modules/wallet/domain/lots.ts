import type { Id, Temporal } from '@mondapac/shared-kernel';

// Credit lots (customer wallet package 1): one lot per grant. Spending takes the soonest-expiring
// lot first, promo before refund at an equal expiry; a lot past its expiry is never spent.
// Integers (bigint minor units) only.

export type LotSource = 'promo' | 'refund';

export interface Lot {
  readonly id: Id<'WalletLot'>;
  readonly source: LotSource;
  readonly remaining: bigint;
  /** Null for refund credit, which never expires. */
  readonly expiresAt: Temporal.Instant | null;
  readonly createdAt: Temporal.Instant;
}

export interface Take {
  readonly lotId: Id<'WalletLot'>;
  readonly amount: bigint;
}

const expiryKey = (lot: Lot): number =>
  lot.expiresAt === null ? Number.POSITIVE_INFINITY : lot.expiresAt.epochMilliseconds;

/** The order lots are spent in. */
export function spendOrder(a: Lot, b: Lot): number {
  const byExpiry = expiryKey(a) - expiryKey(b);
  if (byExpiry !== 0 && !Number.isNaN(byExpiry)) return byExpiry < 0 ? -1 : 1;
  if (a.source !== b.source) return a.source === 'promo' ? -1 : 1;
  const byCreation = a.createdAt.epochMilliseconds - b.createdAt.epochMilliseconds;
  if (byCreation !== 0) return byCreation < 0 ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export const isExpired = (lot: Lot, now: Temporal.Instant): boolean =>
  lot.expiresAt !== null && lot.expiresAt.epochMilliseconds <= now.epochMilliseconds;

/** The lots that may be spent now, in spend order. */
export const spendable = (lots: readonly Lot[], now: Temporal.Instant): Lot[] =>
  lots.filter((lot) => lot.remaining > 0n && !isExpired(lot, now)).sort(spendOrder);

/** The lots that are not promo credit: only credit from refunds, also when another source is added. */
export const notPromo = (lots: readonly Lot[]): Lot[] =>
  lots.filter((lot) => lot.source === 'refund');

/**
 * Splits `amount` over the spendable lots in spend order. Null when the spendable lots hold less
 * than `amount` (or `amount` is not positive).
 */
export function allocate(
  lots: readonly Lot[],
  amount: bigint,
  now: Temporal.Instant,
): readonly Take[] | null {
  if (amount <= 0n) return null;
  const takes: Take[] = [];
  let left = amount;
  for (const lot of spendable(lots, now)) {
    if (left === 0n) break;
    const take = lot.remaining < left ? lot.remaining : left;
    takes.push({ lotId: lot.id, amount: take });
    left -= take;
  }
  return left === 0n ? takes : null;
}

/** What a captured hold took from one lot, and what earlier returns already gave back of it. */
export interface CapturedTake {
  readonly lot: Lot;
  readonly taken: bigint;
  readonly returned: bigint;
}

export interface GiveBack {
  readonly lotId: Id<'WalletLot'>;
  readonly amount: bigint;
  /** The lot has expired: this part goes to breakage income and the lot is not raised. */
  readonly expired: boolean;
}

/**
 * Splits a return of `amount` over the lots of a captured hold in the reverse of the spend order:
 * the credit that lasts longest comes back first, credit that has expired last. Null when the hold
 * has less than `amount` left to give back (or `amount` is not positive).
 */
export function giveBack(
  takes: readonly CapturedTake[],
  amount: bigint,
  now: Temporal.Instant,
): readonly GiveBack[] | null {
  if (amount <= 0n) return null;
  const out: GiveBack[] = [];
  let left = amount;
  for (const { lot, taken, returned } of [...takes].sort((a, b) => spendOrder(b.lot, a.lot))) {
    const open = taken - returned;
    if (left === 0n) break;
    if (open <= 0n) continue;
    const part = open < left ? open : left;
    out.push({ lotId: lot.id, amount: part, expired: isExpired(lot, now) });
    left -= part;
  }
  return left === 0n ? out : null;
}
