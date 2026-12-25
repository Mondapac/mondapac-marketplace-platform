import type { ProgramPromise, RateRow } from './program-terms';
import type { RewardDraft } from './rewards';

// The cost check of a version (marketing plan section 10): what the points of a purchase are worth
// when every buyer takes the reward that gives the most money for them. Free deliveries and months of
// a plan have no fixed price and are not in it. All rounded up.

const up = (value: bigint, by: bigint) => (value + by - 1n) / by;

/** The best money reward that is on: `amountMinor` for `points`. Null without one. */
function bestReward(rewards: readonly RewardDraft[]) {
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
}

/** Null while no reward gives money: the points have no price yet. */
export function costOf(
  promise: ProgramPromise<RewardDraft>,
  minorUnitExponent: number,
): ProgramCost | null {
  const best = bestReward(promise.rewards);
  const rows = promise.rows.filter(({ on }) => on);
  if (best === null || rows.length === 0) return null;
  const perHundred = (rate: number) => up(BigInt(rate) * best.amountMinor, best.points);
  const bps = (rate: number) =>
    Number(
      up(BigInt(rate) * best.amountMinor * 100n, best.points * 10n ** BigInt(minorUnitExponent)),
    );
  const rates = rows.flatMap(({ base, plans }: RateRow) => [base, ...plans.values()]);
  return {
    rows: rows.map(({ fromMinor, base, plans }) => ({
      fromMinor,
      baseMinor: perHundred(base),
      plans: new Map([...plans].map(([id, rate]) => [id, perHundred(rate)])),
    })),
    lowBps: bps(Math.min(...rates)),
    highBps: bps(Math.max(...rates)),
  };
}
