import { Temporal } from '@mondapac/shared-kernel';

// The shape of the admin dashboard's "Next 7 days" (dashboard plan PR 3), in platform so that every
// owner module can answer its part from its own facade without importing the dashboard module.

/** What the dashboard asks each owner: what starts, goes out or ends between `now` and `until`. */
export interface ComingUpQuery {
  readonly now: Temporal.Instant;
  /** The end of the last Market day of the window: the first instant after it. */
  readonly until: Temporal.Instant;
  /** The most items one owner answers; `total` counts the rest too. */
  readonly limit: number;
  /** Aborts when the dashboard stops waiting; the owner then answers `access.unavailable`. */
  readonly signal: AbortSignal;
}

/** The first items of one owner, at most `limit`, and how many there are in all. */
export interface ComingUp<Item> {
  readonly items: readonly Item[];
  readonly total: number;
}

/**
 * The last moment of something that ends at `endsAt`, which itself is no longer part of it. What
 * ends at midnight ends on the day before, for a person and in the order of the list.
 */
export const lastMomentOf = (endsAt: Temporal.Instant): Temporal.Instant =>
  endsAt.subtract({ milliseconds: 1 });

/** Where an item stands in the list: a start at its instant, an end at its last moment. */
export const orderInstantOf = (item: {
  readonly at: Temporal.Instant;
  readonly ends: boolean;
}): Temporal.Instant => (item.ends ? lastMomentOf(item.at) : item.at);

/**
 * The Prisma range of an instant that is still ahead. A start at `until` belongs to the day after
 * the window; an end at `until` is the end of its last day.
 */
export const startsAhead = (query: Pick<ComingUpQuery, 'now' | 'until'>) => ({
  gt: new Date(query.now.epochMilliseconds),
  lt: new Date(query.until.epochMilliseconds),
});
export const endsAhead = (query: Pick<ComingUpQuery, 'now' | 'until'>) => ({
  gt: new Date(query.now.epochMilliseconds),
  lte: new Date(query.until.epochMilliseconds),
});

/**
 * The first `limit` rows and how many there are; counted only when the page is full. The two reads
 * share no snapshot, so the count is never taken as less than the rows.
 */
export async function firstRows<Row>(
  limit: number,
  find: (take: number) => Promise<readonly Row[]>,
  count: () => Promise<number>,
): Promise<{ readonly rows: readonly Row[]; readonly total: number }> {
  const rows = await find(limit);
  return { rows, total: rows.length < limit ? rows.length : Math.max(rows.length, await count()) };
}

/** Several lists of one owner as one: the first `limit` of all by {@link orderInstantOf}. */
export function mergeComingUp<
  Item extends { readonly at: Temporal.Instant; readonly ends: boolean },
>(lists: readonly ComingUp<Item>[], limit: number): ComingUp<Item> {
  return {
    items: lists
      .flatMap((list) => list.items)
      .sort((a, b) => Temporal.Instant.compare(orderInstantOf(a), orderInstantOf(b)))
      .slice(0, limit),
    total: lists.reduce((sum, list) => sum + list.total, 0),
  };
}
