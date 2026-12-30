import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';

// The buyer's list of what they earned and used (marketing plan PR 3.9). Pure.

/** What a row of the history is; the site has one label for each. */
export const REWARD_EVENT_KINDS = [
  'coupon-used',
  'credit-added',
  'credit-from-cashback',
  'credit-from-invite',
  'credit-from-refund',
  'credit-used',
  'credit-returned',
  'credit-expired',
  'credit-taken-back',
  'credit-corrected',
  'credit-settled',
] as const;
export type RewardEventKind = (typeof REWARD_EVENT_KINDS)[number];

export interface RewardEvent {
  readonly id: string;
  readonly kind: RewardEventKind;
  readonly at: Temporal.Instant;
  /** Signed: a coupon used and credit that left are negative. In the Market's currency. */
  readonly amountMinor: bigint;
  readonly orderId: Id<'Order'> | null;
}

/** The place in the history after which the next page starts. */
export interface RewardHistoryPoint {
  readonly at: Temporal.Instant;
  readonly id: string;
}

export interface RewardHistoryPage {
  readonly items: readonly RewardEvent[];
  readonly next: RewardHistoryPoint | null;
}

/** Newest first, then the higher id: the order of every source, so one point fits them all. */
const newestFirst = (a: RewardHistoryPoint, b: RewardHistoryPoint): number =>
  Temporal.Instant.compare(b.at, a.at) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

/**
 * One page out of several sources, each newest first and read to `limit + 1` rows after the same
 * point. A row of nothing (credit given back after it had expired) is left out after the page is cut,
 * so a page can be shorter than `limit` and still have a next one.
 */
export function pageOf(
  sources: readonly (readonly RewardEvent[])[],
  limit: number,
): RewardHistoryPage {
  const all = sources.flat().sort(newestFirst);
  const page = all.slice(0, limit);
  const last = page.at(-1);
  return {
    items: page.filter(({ amountMinor }) => amountMinor !== 0n),
    next: all.length > limit && last !== undefined ? { at: last.at, id: last.id } : null,
  };
}
