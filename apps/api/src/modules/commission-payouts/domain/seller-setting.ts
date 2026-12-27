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

/**
 * What a change does to a seller, or null when that depends on a waiting change of the Market's value: it
 * is judged with that change, and must be no gentler without it, because it can still be cancelled.
 */
export function judgeSellerChange(
  setting: PayoutSetting,
  numbers: { readonly before: number | null; readonly after: number | null },
  startsAt: Temporal.Instant,
  market: readonly DatedValue<number>[],
  now: Temporal.Instant,
): { readonly steps: readonly EffectiveStep[]; readonly direction: ChangeDirection } | null {
  const steps = effectiveSteps({ ...numbers, startsAt, general: market });
  const direction = sellerChangeDirection(setting, steps);
  const withoutIt = sellerChangeDirection(
    setting,
    effectiveSteps({ ...numbers, startsAt: now, general: market }),
  );
  const strict = strictest([direction, withoutIt]);
  return noticeHoursOf(strict) > noticeHoursOf(direction) ? null : { steps, direction };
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
  const judged = judgeSellerChange(setting, { before, after: number }, startsAt, market, now);
  return judged === null || noticeHoursOf(judged.direction) > (noticeHours ?? 0);
}
