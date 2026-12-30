import type { Id, Temporal } from '@mondapac/shared-kernel';
import { MAX_RATE_BPS } from './commission';
import { nextStartAfter, valueAt, type DatedValue } from './market-commission';
import type { ChangeDirection } from './payout-settings';

// A commission difference per category (ADR-0077; commission and payout settings PR 8; owner decision
// 26 Dec 2026): points added to the general rate, never to a rate a seller has of its own. A product counts
// in its primary category. The nearest category with a difference, from that one up, decides; none: no points.

/** The most a difference may take off or add: with it any rate from 0 to the highest can be reached. */
export const MAX_DIFFERENCE_BPS = MAX_RATE_BPS;

export const isDifferenceBps = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && Math.abs(value) <= MAX_DIFFERENCE_BPS;

/** One decision about a category's own difference. */
export interface CategoryDifferenceVersion {
  readonly id: Id<'CategoryDifferenceVersion'>;
  readonly categoryId: Id<'Category'>;
  /** Null: none of its own, the category follows the one above it. 0: no points, whatever is above. */
  readonly differenceBps: number | null;
  /** Null on the first version only: the category had no difference before anybody decided one. */
  readonly decided: {
    readonly startsAt: Temporal.Instant;
    readonly supersedesId: Id<'CategoryDifferenceVersion'>;
    /** The names from the root to the category at the time of the decision. */
    readonly categoryPath: string;
    /** The points the category's products carried until the start, and carry from it on. */
    readonly beforeBps: number;
    readonly afterBps: number;
    readonly noticeHours: number;
    readonly by: Id<'Account'>;
    readonly reason: string;
  } | null;
  readonly createdAt: Temporal.Instant;
  readonly cancelled: {
    readonly at: Temporal.Instant;
    readonly by: Id<'Account'>;
    readonly reason: string;
  } | null;
}

/** The uncancelled own differences of the Market's categories, started or still to come. */
export type CategoryDifferences = ReadonlyMap<Id<'Category'>, readonly DatedValue<number | null>[]>;

/** The categories of a product: its primary one first, then each one above it, the root last. */
export type CategoryPath = readonly Id<'Category'>[];

/** Whether any category has points of its own at `now`, or will have. One that ended counts no more. */
export const categoriesInUse = (differences: CategoryDifferences, now: Temporal.Instant): boolean =>
  [...differences.values()].some(
    (versions) =>
      valueAt(versions, now) !== null ||
      versions.some(
        ({ startsAt, value }) =>
          value !== null && startsAt !== null && startsAt.epochMilliseconds > now.epochMilliseconds,
      ),
  );

/** The points of the nearest category with a difference; null: no category of the path has one. */
export function differenceAt(
  differences: CategoryDifferences,
  path: CategoryPath,
  at: Temporal.Instant,
): number | null {
  for (const categoryId of path) {
    const versions = differences.get(categoryId);
    const own = versions === undefined ? null : valueAt(versions, at);
    if (own !== null) return own;
  }
  return null;
}

/** When the difference of a path may be another one: the first start after `at` of any of its categories. */
export function nextDifferenceStart(
  differences: CategoryDifferences,
  path: CategoryPath,
  at: Temporal.Instant,
): Temporal.Instant | null {
  return nextStartAfter(
    path.flatMap((categoryId) => differences.get(categoryId) ?? []),
    at,
  );
}

/** The general rate with the points of a category, never under 0 or over the highest rate. */
export const withDifference = (rateBps: number, differenceBps: number | null): number =>
  Math.min(Math.max(rateBps + (differenceBps ?? 0), 0), MAX_RATE_BPS);

/** More points are worse for sellers, whatever the general rate is by then. */
export const differenceDirection = (beforeBps: number, afterBps: number): ChangeDirection =>
  beforeBps === afterBps ? 'same' : afterBps > beforeBps ? 'worse' : 'better';

/**
 * Every difference that holds at `now` or is planned, without "no points", in order. A change of one seller's own
 * rate is judged under each: with its own rate gone, or not yet there, the seller pays the general rate
 * with them, and which categories it sells in can change any day.
 */
export function differencesInUse(
  differences: CategoryDifferences,
  now: Temporal.Instant,
): readonly number[] {
  const found = new Set<number>();
  for (const versions of differences.values()) {
    const planned = versions.filter(
      ({ startsAt }) => startsAt !== null && startsAt.epochMilliseconds > now.epochMilliseconds,
    );
    for (const value of [valueAt(versions, now), ...planned.map((version) => version.value)]) {
      if (value !== null && value !== 0) found.add(value);
    }
  }
  return [...found].sort((a, b) => a - b);
}

/** The general rate through time as it is with each of these differences. */
export const coursesWith = (
  general: readonly DatedValue<number>[],
  differences: readonly number[],
): readonly (readonly DatedValue<number>[])[] =>
  differences.map((difference) =>
    general.map((version) => ({ ...version, value: withDifference(version.value, difference) })),
  );
