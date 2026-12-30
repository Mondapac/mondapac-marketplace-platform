import { Temporal, type Id } from '@mondapac/shared-kernel';
import { MAX_RATE_BPS } from './commission';
import { nextStartAfter, valueAt, type DatedValue } from './market-commission';
import { noticeHoursOf, WORSE_NOTICE_HOURS } from './market-commission-change';
import {
  effectiveSteps,
  isPayoutSetting,
  PAYOUT_SETTINGS,
  payoutDirection,
  payoutRangeOf,
  strictest,
  type ChangeDirection,
  type EffectiveStep,
  type NumberRange,
  type PayoutSetting,
} from './payout-settings';

/** A seller's own commission rate, in basis points; without one the general rate holds. */
export const SELLER_RATE_SETTING = 'commission-rate';

/** Everything one seller may have a value of its own for. */
export const SELLER_SETTINGS = [...PAYOUT_SETTINGS, SELLER_RATE_SETTING] as const;
export type SellerSetting = PayoutSetting | typeof SELLER_RATE_SETTING;

export const isSellerSetting = (value: unknown): value is SellerSetting =>
  value === SELLER_RATE_SETTING || isPayoutSetting(value);

/** The numbers a setting allows; `minimumCap`: the most a payout minimum may be in the Market. */
export const sellerRangeOf = (setting: SellerSetting, minimumCap: number): NumberRange =>
  setting === SELLER_RATE_SETTING
    ? { min: 0, max: MAX_RATE_BPS }
    : payoutRangeOf(setting, minimumCap);

/** A higher rate is worse for the seller; a lower one costs Mondapac, so another admin can stop it. */
function directionOf(setting: SellerSetting, from: number, to: number): ChangeDirection {
  if (setting !== SELLER_RATE_SETTING) return payoutDirection(setting, from, to);
  return from === to ? 'same' : to > from ? 'worse' : 'better';
}

export const sellerChangeDirection = (
  setting: SellerSetting,
  steps: readonly EffectiveStep[],
): ChangeDirection =>
  strictest(steps.map(({ before, after }) => directionOf(setting, before, after)));

/** One decision about one seller's own value (ADR-0077; commission and payout settings PR 3 and 5). */
export interface SellerSettingVersion {
  readonly id: Id<'SellerSettingVersion'>;
  readonly sellerId: Id<'Seller'>;
  readonly setting: SellerSetting;
  /** Null: the Market's value from then on. */
  readonly number: number | null;
  /** The wait it needed when it was decided: 720 hours means the seller was told ahead. Null: the first. */
  readonly noticeHours: number | null;
  /** Null on the first version of a setting: what the seller had before anybody decided here. */
  readonly startsAt: Temporal.Instant | null;
  readonly supersedesId: Id<'SellerSettingVersion'> | null;
  readonly createdAt: Temporal.Instant;
  readonly scheduledBy: Id<'Account'> | null;
  readonly reason: string | null;
  readonly cancelled: {
    readonly at: Temporal.Instant;
    readonly by: Id<'Account'>;
    readonly reason: string;
  } | null;
}

type Numbers = { readonly before: number | null; readonly after: number | null };

/** A Market's value through time. */
type Course = readonly DatedValue<number>[];

/** What a change from `from` on does to a seller at worst, whichever of these courses it meets. */
export const strictestDirection = (
  setting: SellerSetting,
  numbers: Numbers,
  from: Temporal.Instant,
  courses: readonly Course[],
): ChangeDirection =>
  sellerChangeDirection(
    setting,
    courses.flatMap((general) => effectiveSteps({ ...numbers, startsAt: from, general })),
  );

/**
 * What a change does along this course of the Market's value, and the hours its strictest reading needs.
 * `others`: the courses the Market's value also takes for some products (a category's difference). The
 * strictest of all counts, the steps are those of the first.
 */
function judge(
  setting: SellerSetting,
  numbers: Numbers,
  startsAt: Temporal.Instant,
  market: Course,
  now: Temporal.Instant,
  others: readonly Course[],
) {
  const steps = effectiveSteps({ ...numbers, startsAt, general: market });
  const over = (from: Temporal.Instant) =>
    strictestDirection(setting, numbers, from, [market, ...others]);
  const direction = over(startsAt);
  // A waiting change of the Market can still be cancelled: what the change does without it counts too.
  const withoutIt = over(now);
  return { steps, direction, needs: noticeHoursOf(strictest([direction, withoutIt])) };
}

/**
 * What a change does to a seller, or null when that depends on a waiting change of the Market's value: it
 * is judged with that change, and must be no gentler without it, because it can still be cancelled.
 */
export function judgeSellerChange(
  setting: SellerSetting,
  numbers: Numbers,
  startsAt: Temporal.Instant,
  market: Course,
  now: Temporal.Instant,
  others: readonly Course[] = [],
): { readonly steps: readonly EffectiveStep[]; readonly direction: ChangeDirection } | null {
  const { steps, direction, needs } = judge(setting, numbers, startsAt, market, now, others);
  return needs > noticeHoursOf(direction) ? null : { steps, direction };
}

/**
 * Whether a waiting change of a seller, decided with `noticeHours`, would have had to wait longer had this
 * course of the Market's value been known: then the Market cannot take that course while it waits.
 */
export function wouldNeedMore(
  { setting, number, startsAt, noticeHours }: SellerSettingVersion,
  before: number | null,
  market: Course,
  now: Temporal.Instant,
  others: readonly Course[] = [],
): boolean {
  if (startsAt === null) return false;
  const { needs } = judge(setting, { before, after: number }, startsAt, market, now, others);
  return needs > (noticeHours ?? 0);
}

/** By then the notices about a change of the Market are out: their job runs every 15 minutes. */
const TOLD_WITHIN = { hours: 1 };

/**
 * Whether a seller would meet a planned change of the Market's value with less than the notice it is promised
 * if its own waiting change were taken away now. While that one waits, the seller is not told of a change of
 * the Market it would never have met. A change decided before its own one, long enough for the notice, was told.
 */
export function exposesToMarket(
  {
    setting,
    number,
    startsAt,
    createdAt,
  }: Pick<SellerSettingVersion, 'setting' | 'number' | 'startsAt' | 'createdAt'>,
  before: number | null,
  market: readonly DatedValue<number>[],
  now: Temporal.Instant,
): boolean {
  if (startsAt === null || number === null || before !== null) return false;
  const present = valueAt(market, now);
  const promised = now.add({ hours: WORSE_NOTICE_HOURS });
  const toldBefore = (at: Temporal.Instant) => {
    const decidedAt = market.find((version) => version.startsAt?.equals(at))?.decidedAt;
    return (
      decidedAt !== undefined && Temporal.Instant.compare(decidedAt.add(TOLD_WITHIN), createdAt) < 0
    );
  };
  for (let at = nextStartAfter(market, now); at !== null; at = nextStartAfter(market, at)) {
    if (Temporal.Instant.compare(at, promised) >= 0) return false;
    const met = valueAt(market, at);
    const worseThan = (value: number) => directionOf(setting, value, met) === 'worse';
    const kept = Temporal.Instant.compare(startsAt, at) <= 0;
    if (kept && !toldBefore(at) && worseThan(present) && worseThan(number)) return true;
  }
  return false;
}
