import type { Id, Temporal } from '@mondapac/shared-kernel';
import type { DatedValue } from './market-commission';
import { noticeHoursOf } from './market-commission-change';
import {
  effectiveSteps,
  sellerChangeDirection,
  strictest,
  type ChangeDirection,
  type EffectiveStep,
  type PayoutSetting,
} from './payout-settings';

/** One decision about one seller's own value (ADR-0077; commission and payout settings PR 3). */
export interface SellerSettingVersion {
  readonly id: Id<'SellerSettingVersion'>;
  readonly sellerId: Id<'Seller'>;
  readonly setting: PayoutSetting;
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

/** What a change does along this course of the Market's value, and the hours its strictest reading needs. */
function judge(
  setting: PayoutSetting,
  numbers: Numbers,
  startsAt: Temporal.Instant,
  market: readonly DatedValue<number>[],
  now: Temporal.Instant,
) {
  const steps = effectiveSteps({ ...numbers, startsAt, general: market });
  const direction = sellerChangeDirection(setting, steps);
  // A waiting change of the Market can still be cancelled: what the change does without it counts too.
  const withoutIt = sellerChangeDirection(
    setting,
    effectiveSteps({ ...numbers, startsAt: now, general: market }),
  );
  return { steps, direction, needs: noticeHoursOf(strictest([direction, withoutIt])) };
}

/**
 * What a change does to a seller, or null when that depends on a waiting change of the Market's value: it
 * is judged with that change, and must be no gentler without it, because it can still be cancelled.
 */
export function judgeSellerChange(
  setting: PayoutSetting,
  numbers: Numbers,
  startsAt: Temporal.Instant,
  market: readonly DatedValue<number>[],
  now: Temporal.Instant,
): { readonly steps: readonly EffectiveStep[]; readonly direction: ChangeDirection } | null {
  const { steps, direction, needs } = judge(setting, numbers, startsAt, market, now);
  return needs > noticeHoursOf(direction) ? null : { steps, direction };
}

/**
 * Whether a waiting change of a seller, decided with `noticeHours`, would have had to wait longer had this
 * course of the Market's value been known: then the Market cannot take that course while it waits.
 */
export function wouldNeedMore(
  { setting, number, startsAt, noticeHours }: SellerSettingVersion,
  before: number | null,
  market: readonly DatedValue<number>[],
  now: Temporal.Instant,
): boolean {
  if (startsAt === null) return false;
  return (
    judge(setting, { before, after: number }, startsAt, market, now).needs > (noticeHours ?? 0)
  );
}
