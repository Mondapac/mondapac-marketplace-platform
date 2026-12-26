import { waysOn } from './activities';
import type { ProgramPromise, RateRow } from './program-terms';
import type { RewardDraft } from './rewards';

// The cost check of a version (marketing plan section 10): what the points of a purchase are worth
// when every buyer takes the reward that gives the most money for them. Free deliveries and months of
// a plan have no fixed price and are not in it. All rounded up.

const up = (value: bigint, by: bigint) => (value + by - 1n) / by;

/** The best money reward that is on: `amountMinor` for `points`. Null without one. */
export function bestReward(rewards: readonly RewardDraft[]) {
  let best: { readonly amountMinor: bigint; readonly points: bigint } | null = null;
  for (const { on, points, benefit } of rewards) {
    if (!on || !('amountMinor' in benefit)) continue;
    const { amountMinor } = benefit;
    if (best === null || amountMinor * best.points > best.amountMinor * BigInt(points)) {
      best = { amountMinor, points: BigInt(points) };
    }
  }
  return best;
}

/**
 * What points are worth when every buyer takes the reward that gives the most money for them, in minor
 * units, rounded up. Null while no reward gives money: the points have no price yet.
 */
export function moneyOfPoints(rewards: readonly RewardDraft[], points: bigint): bigint | null {
  const best = bestReward(rewards);
  if (best === null) return null;
  return points <= 0n ? 0n : up(points * best.amountMinor, best.points);
}

export interface ProgramCost {
  /** Per range that is on: what 100 major units of goods cost, in minor units. */
  readonly rows: readonly {
    readonly fromMinor: bigint;
    readonly baseMinor: bigint;
    readonly plans: ReadonlyMap<string, bigint>;
  }[];
  /** The lowest and the highest share of the goods, in hundredths of a percent. */
  readonly lowBps: number;
  readonly highBps: number;
  /** What the month's budget of activities and missions costs; null while none is on. */
  readonly activitiesMinor: bigint | null;
}

const shareOf = (
  rate: number,
  best: NonNullable<ReturnType<typeof bestReward>>,
  exponent: number,
) => Number(up(BigInt(rate) * best.amountMinor * 100n, best.points * 10n ** BigInt(exponent)));

const ratesOf = (rows: readonly RateRow[]) =>
  rows.filter(({ on }) => on).flatMap(({ base, plans }) => [base, ...plans.values()]);

/**
 * The most these rewards give back of a purchase that earned at any of these rates, in hundredths of a
 * percent. Buyers keep the points of earlier, higher rates, so those count too.
 */
export function highestReturnBps(
  rewards: readonly RewardDraft[],
  rows: readonly RateRow[],
  minorUnitExponent: number,
): number {
  const best = bestReward(rewards);
  return best === null ? 0 : shareOf(Math.max(0, ...ratesOf(rows)), best, minorUnitExponent);
}

/** Null while no reward gives money: the points have no price yet. */
export function costOf(
  promise: ProgramPromise<RewardDraft>,
  minorUnitExponent: number,
): ProgramCost | null {
  const { activities } = promise;
  const best = bestReward(promise.rewards);
  const rows = promise.rows.filter(({ on }) => on);
  if (best === null || rows.length === 0) return null;
  const perHundred = (rate: number) => up(BigInt(rate) * best.amountMinor, best.points);
  const rates = ratesOf(rows);
  return {
    rows: rows.map(({ fromMinor, base, plans }) => ({
      fromMinor,
      baseMinor: perHundred(base),
      plans: new Map([...plans].map(([id, rate]) => [id, perHundred(rate)])),
    })),
    lowBps: shareOf(Math.min(...rates), best, minorUnitExponent),
    highBps: shareOf(Math.max(...rates), best, minorUnitExponent),
    activitiesMinor:
      activities === null || waysOn(activities).length === 0
        ? null
        : up(BigInt(activities.monthBudget) * best.amountMinor, best.points),
  };
}
