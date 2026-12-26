// Why an approved seller is not selling (seller map PR 5; design v3, section 6). Pure. A seller has at
// most one reason, the first that holds in the order of the checks below, so that the reasons add up
// and each opens a list of its own.

export const NOT_SELLING_REASONS = ['no-product', 'no-order', 'paused', 'recent'] as const;
export type NotSellingReason = (typeof NOT_SELLING_REASONS)[number];

/** Approved for fewer days than this: too early to ask why. */
export const RECENT_DAYS = 14;

export interface NotSellingFacts {
  /** Active Offers; null when the viewer may not know (no product key). */
  readonly activeOffers: number | null;
  /** On a break (paused or closed for days) now; null when the store's hours cannot be read. */
  readonly onBreak: boolean | null;
  /** Approved under {@link RECENT_DAYS} days ago. */
  readonly recent: boolean;
}

/**
 * Null: it cannot be said. "On sale, no order yet" is what is left once every other reason is known
 * not to hold, so anything unknown before it leaves no reason, never that one.
 */
export function reasonOf({
  activeOffers,
  onBreak,
  recent,
}: NotSellingFacts): NotSellingReason | null {
  if (activeOffers === 0) return 'no-product';
  if (onBreak === true) return 'paused';
  if (recent) return 'recent';
  return activeOffers === null || onBreak === null ? null : 'no-order';
}

/** How many sellers have each reason; `unknown`: those for whom it cannot be said. */
export interface ReasonCounts {
  /** Null without the product key, as is `noOrder`: both say something about the seller's Offers. */
  readonly noProduct: number | null;
  readonly noOrder: number | null;
  readonly paused: number;
  readonly recent: number;
  readonly unknown: number;
}

export function countReasons(
  reasons: Iterable<NotSellingReason | null>,
  offersKnown: boolean,
): ReasonCounts {
  const counts = { 'no-product': 0, 'no-order': 0, paused: 0, recent: 0, unknown: 0 };
  for (const reason of reasons) counts[reason ?? 'unknown'] += 1;
  return {
    noProduct: offersKnown ? counts['no-product'] : null,
    noOrder: offersKnown ? counts['no-order'] : null,
    paused: counts.paused,
    recent: counts.recent,
    unknown: counts.unknown,
  };
}
