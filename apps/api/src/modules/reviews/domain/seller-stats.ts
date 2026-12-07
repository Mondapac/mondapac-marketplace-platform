import type { Temporal } from '@mondapac/shared-kernel';
import { SELLER_RATING_REASONS, type SellerRatingReason } from './rules';

// The numbers on top of the seller's Reviews page (reviews v2 phase 7, design section 4.5): the
// average rating over 30 and 90 days, the share of rated orders that "arrived in good order" with
// the reasons given, the share of reviews the shop has answered and the average time it took.
// Pure: the repository hands over plain facts and the use case passes the Market's minimum.

/** The two windows of the averages, in days; the others are over the longer one. */
export const STATS_WINDOW_DAYS = [30, 90] as const;
/** How far back the shares and the answer time look: the longer window. */
export const STATS_LOOKBACK_DAYS = 90;

/** A published review of the shop in the look-back window, and when its reply was written. */
export interface StatsReviewFact {
  readonly rating: number;
  readonly publishedAt: Temporal.Instant;
  /** The shop's published reply; null when none. */
  readonly repliedAt: Temporal.Instant | null;
}

/** Seller ratings of the look-back window, grouped by answer and reason. */
export interface StatsArrivalGroup {
  readonly arrivedOk: boolean | null;
  readonly reasonCode: SellerRatingReason | null;
  readonly count: number;
}

export interface SellerStatsWindow {
  readonly days: number;
  readonly reviews: number;
  /** Hundredths of a star (4.25 is 425); null with no review. */
  readonly averageHundredths: number | null;
}

export interface SellerStats {
  readonly windows: readonly SellerStatsWindow[];
  readonly answers: {
    readonly days: number;
    /** Published reviews in the look-back window. */
    readonly reviews: number;
    readonly answered: number;
    /** Basis points of the reviews answered; null with no review. */
    readonly answeredBasisPoints: number | null;
    /** Mean seconds from publishing to the first reply, over the answered; null with none. */
    readonly averageReplySeconds: number | null;
  };
  /**
   * The "arrived in good order" answers of the window. Shown only from the Market's minimum of
   * answers, so a shop cannot read one buyer's "no" out of the numbers (owner decision 2 Nov 2026:
   * the shop never ties a delivery problem to one buyer); below it `shown` is false and the rest is
   * empty. The share and the counts are rounded to steps of 5.
   */
  readonly arrival: {
    readonly days: number;
    readonly answers: number;
    readonly minimumAnswers: number;
    readonly shown: boolean;
    readonly okBasisPoints: number | null;
    readonly reasons: readonly { readonly code: SellerRatingReason; readonly count: number }[];
  };
}

const roundDiv = (a: number, b: number): number => Math.round(a / b);

/**
 * The arrival numbers are coarse on purpose (owner decision 7 Dec 2026): a daily difference of the
 * exact share or count would show one buyer's answer once the minimum is reached. The share moves in
 * steps of 5 points; the answer count and each reason count in steps of 5 (a reason that happened
 * never shows less than 5).
 */
const ARRIVAL_STEP = 5;
const roundToStep = (n: number): number => Math.round(n / ARRIVAL_STEP) * ARRIVAL_STEP;

/** Builds the page's numbers from the facts at `now`. */
export function computeSellerStats(input: {
  readonly now: Temporal.Instant;
  readonly reviews: readonly StatsReviewFact[];
  readonly arrival: readonly StatsArrivalGroup[];
  readonly minimumAnswers: number;
}): SellerStats {
  const { now, reviews } = input;
  const since = (days: number) => now.subtract({ hours: days * 24 }).epochMilliseconds;
  const windows = STATS_WINDOW_DAYS.map((days): SellerStatsWindow => {
    const inside = reviews.filter((r) => r.publishedAt.epochMilliseconds >= since(days));
    const sum = inside.reduce((total, r) => total + r.rating, 0);
    return {
      days,
      reviews: inside.length,
      averageHundredths: inside.length === 0 ? null : roundDiv(sum * 100, inside.length),
    };
  });

  const looked = reviews.filter(
    (r) => r.publishedAt.epochMilliseconds >= since(STATS_LOOKBACK_DAYS),
  );
  const answeredOnes = looked.filter((r) => r.repliedAt !== null);
  const waits = answeredOnes.map((r) =>
    Math.max(0, (r.repliedAt!.epochMilliseconds - r.publishedAt.epochMilliseconds) / 1000),
  );

  const answered = input.arrival.filter((g) => g.arrivedOk !== null);
  const answers = answered.reduce((total, g) => total + g.count, 0);
  const shown = answers > 0 && answers >= input.minimumAnswers;
  const ok = answered.filter((g) => g.arrivedOk === true).reduce((t, g) => t + g.count, 0);
  const reasonCounts = new Map<SellerRatingReason, number>();
  for (const group of answered) {
    if (group.arrivedOk === false && group.reasonCode !== null) {
      reasonCounts.set(group.reasonCode, (reasonCounts.get(group.reasonCode) ?? 0) + group.count);
    }
  }

  return {
    windows,
    answers: {
      days: STATS_LOOKBACK_DAYS,
      reviews: looked.length,
      answered: answeredOnes.length,
      answeredBasisPoints:
        looked.length === 0 ? null : roundDiv(answeredOnes.length * 10000, looked.length),
      averageReplySeconds:
        waits.length === 0 ? null : Math.round(waits.reduce((t, w) => t + w, 0) / waits.length),
    },
    arrival: {
      days: STATS_LOOKBACK_DAYS,
      answers: shown ? Math.max(ARRIVAL_STEP, roundToStep(answers)) : answers,
      minimumAnswers: input.minimumAnswers,
      shown,
      okBasisPoints: shown ? roundDiv(ok * 100, answers * ARRIVAL_STEP) * ARRIVAL_STEP * 100 : null,
      reasons: shown
        ? SELLER_RATING_REASONS.filter((code) => (reasonCounts.get(code) ?? 0) > 0).map((code) => ({
            code,
            count: Math.max(ARRIVAL_STEP, roundToStep(reasonCounts.get(code)!)),
          }))
        : [],
    },
  };
}
