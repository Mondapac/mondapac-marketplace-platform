/**
 * The sales ranking of Offers (showcases phase 1, `ordering.offer_sales_ranks`): pure counting, no
 * I/O. Rebuilt for a Market every 15 minutes from the paid orders of the last 30 days.
 */

/** The periods a ranking is kept for, each ending at the rebuild's now. */
export const SALES_RANK_PERIODS = ['24h', '7d', '30d'] as const;
export type SalesRankPeriod = (typeof SALES_RANK_PERIODS)[number];

/** The length of each period in hours. */
export const SALES_RANK_PERIOD_HOURS: Readonly<Record<SalesRankPeriod, number>> = {
  '24h': 24,
  '7d': 7 * 24,
  '30d': 30 * 24,
};

/** The longest period, the window the rebuild reads. */
export const SALES_RANK_WINDOW_HOURS = SALES_RANK_PERIOD_HOURS['30d'];

/**
 * The fewest distinct buyer accounts an Offer needs in a period to be ranked in it (showcases
 * design, rules: one account placing several orders, or two friends, cannot make an Offer
 * "best-selling"). Also a CHECK on the table.
 */
export const SALES_RANK_MIN_BUYERS = 3;

/**
 * The most ranks kept per period. The storefront filters ranked lists by category over every kept
 * rank (not only the first hundred), so this bounds that read; an Offer past it is simply not
 * ranked.
 */
export const MAX_SALES_RANKS_PER_PERIOD = 5000;

/**
 * The most (Offer, buyer) entries the counter holds: a hard ceiling on memory. When it is hit the
 * rebuild is refused and the old ranking stays (the counter never drops buyers silently). Buyer
 * ids are interned to small integers.
 */
export const MAX_SALES_RANK_ENTRIES = 4_000_000;

/** One paid line as the rebuild reads it. */
export interface SalesLine {
  readonly offerId: string;
  /** The line's seller (its seller order's), to leave out the seller's own team. */
  readonly sellerId: string;
}

/** One paid order as the rebuild reads it: its buyer, its confirmation time and its counted lines. */
export interface SalesOrder {
  /** The buyer account; held in memory only, never returned, stored or logged. */
  readonly accountId: string;
  /** Epoch milliseconds of the order's confirmation (its payment). */
  readonly confirmedAtMs: number;
  /** The lines of its seller orders that are not cancelled. */
  readonly lines: readonly SalesLine[];
}

/**
 * Buyers whose purchases are not sales: an account tied to the platform's staff counts for no
 * Offer; an account tied to a seller's team counts for none of that seller's Offers.
 */
export interface SalesExclusions {
  readonly staffAccounts: ReadonlySet<string>;
  /** Account id to the sellers whose team it is tied to. */
  readonly sellerTies: ReadonlyMap<string, ReadonlySet<string>>;
}

/** What {@link SalesRankCounter.add} did with an order. */
export type SalesAddOutcome = 'counted' | 'excluded' | 'ceiling';

/** One stored rank. `buyers` is kept for the CHECK and for support; it never leaves ordering. */
export interface SalesRankRow {
  readonly period: SalesRankPeriod;
  /** 1 is the best-selling Offer of the period. */
  readonly rank: number;
  readonly offerId: string;
  readonly buyers: number;
}

interface OfferTally {
  /** Buyer index to the epoch milliseconds of that buyer's latest counted order of the Offer. */
  readonly latestByBuyer: Map<number, number>;
  /** Counted lines per period, in {@link SALES_RANK_PERIODS} order. */
  readonly lines: number[];
}

/**
 * Counts paid orders into rankings for every period at once (pure). An Offer's score in a period is
 * its distinct buyer accounts with a counted order in that period; ties go to the Offer with more
 * counted lines in the period (as the old best-sellers count), then to the lower Offer id. Only
 * Offers with at least {@link SALES_RANK_MIN_BUYERS} buyers are ranked, at most
 * {@link MAX_SALES_RANKS_PER_PERIOD} per period. Orders before the 30-day window are the caller's
 * to leave out; an order older than a period simply does not count in it.
 */
export class SalesRankCounter {
  readonly #offers = new Map<string, OfferTally>();
  readonly #buyerIndex = new Map<string, number>();
  readonly #since: readonly number[];
  #entries = 0;

  /**
   * @param nowMs the rebuild's now (epoch milliseconds); each period ends here and starts its
   *   length before it, both ends inclusive.
   */
  constructor(
    nowMs: number,
    private readonly exclusions: SalesExclusions,
    private readonly maxEntries: number = MAX_SALES_RANK_ENTRIES,
  ) {
    this.#since = SALES_RANK_PERIODS.map(
      (period) => nowMs - SALES_RANK_PERIOD_HOURS[period] * 3_600_000,
    );
  }

  /** Adds one order. `ceiling` means the counter is full: stop and refuse the rebuild. */
  add(order: SalesOrder): SalesAddOutcome {
    if (this.exclusions.staffAccounts.has(order.accountId)) return 'excluded';
    const tiedSellers = this.exclusions.sellerTies.get(order.accountId);
    let counted = false;
    let buyer: number | undefined;
    for (const line of order.lines) {
      if (tiedSellers?.has(line.sellerId) === true) continue;
      let tally = this.#offers.get(line.offerId);
      if (tally === undefined) {
        tally = { latestByBuyer: new Map(), lines: SALES_RANK_PERIODS.map(() => 0) };
        this.#offers.set(line.offerId, tally);
      }
      if (buyer === undefined) {
        buyer = this.#buyerIndex.get(order.accountId);
        if (buyer === undefined) {
          buyer = this.#buyerIndex.size;
          this.#buyerIndex.set(order.accountId, buyer);
        }
      }
      const latest = tally.latestByBuyer.get(buyer);
      if (latest === undefined) {
        if (this.#entries >= this.maxEntries) return 'ceiling';
        this.#entries += 1;
        tally.latestByBuyer.set(buyer, order.confirmedAtMs);
      } else if (order.confirmedAtMs > latest) {
        tally.latestByBuyer.set(buyer, order.confirmedAtMs);
      }
      for (let p = 0; p < this.#since.length; p++) {
        if (order.confirmedAtMs >= (this.#since[p] as number)) {
          tally.lines[p] = (tally.lines[p] as number) + 1;
        }
      }
      counted = true;
    }
    return counted ? 'counted' : 'excluded';
  }

  /** The ranks of every period, rank 1 first within each period. */
  ranks(): SalesRankRow[] {
    const rows: SalesRankRow[] = [];
    SALES_RANK_PERIODS.forEach((period, p) => {
      const since = this.#since[p] as number;
      const scored: { offerId: string; buyers: number; lines: number }[] = [];
      for (const [offerId, tally] of this.#offers) {
        let buyers = 0;
        for (const latest of tally.latestByBuyer.values()) if (latest >= since) buyers += 1;
        if (buyers < SALES_RANK_MIN_BUYERS) continue;
        scored.push({ offerId, buyers, lines: tally.lines[p] as number });
      }
      scored.sort(
        (a, b) =>
          b.buyers - a.buyers ||
          b.lines - a.lines ||
          (a.offerId < b.offerId ? -1 : a.offerId > b.offerId ? 1 : 0),
      );
      scored.slice(0, MAX_SALES_RANKS_PER_PERIOD).forEach((entry, at) => {
        rows.push({ period, rank: at + 1, offerId: entry.offerId, buyers: entry.buyers });
      });
    });
    return rows;
  }
}
