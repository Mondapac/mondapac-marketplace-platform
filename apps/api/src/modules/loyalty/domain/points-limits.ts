// The limits of the points program an admin changes on Marketing > Points program (commission, payouts
// and money settings, PR 7). Money is minor units of the Market currency, shares are basis points. `min`
// and `max` are the hard limits: limit_versions_amount_check holds the same numbers, so a change here
// needs a migration.

/**
 * The most money one reward of the points program may ever give, in minor units: no admin can set the
 * limit of the program above it. Promotions, which makes the coupon of a reward, refuses more too.
 */
export const POINTS_REWARD_HARD_MAX_MINOR = 10_000n;

export const POINTS_LIMIT_NAMES = [
  'max-reward',
  'max-return',
  'min-delivery-points',
  'min-plan-month-points',
  'correction-buyer-month',
  'correction-staff-month',
  'correction-max',
] as const;
export type PointsLimit = (typeof POINTS_LIMIT_NAMES)[number];

const limit = (
  setting: PointsLimit,
  unit: 'money' | 'bps' | 'points',
  min: bigint,
  max: bigint,
  waits: 'raise' | 'lower' = 'raise',
  secondAdmin = false,
) => ({ setting, unit, min, max, waits, secondAdmin }) as const;

export const POINTS_LIMITS = [
  limit('max-reward', 'money', 100n, POINTS_REWARD_HARD_MAX_MINOR),
  limit('max-return', 'bps', 100n, 3_000n),
  // These rewards have no price of their own: too few points for one is a loss.
  limit('min-delivery-points', 'points', 100n, 10_000n, 'lower'),
  limit('min-plan-month-points', 'points', 100n, 10_000n, 'lower'),
  // What an admin gives or takes by hand: raising these needs a second admin.
  limit('correction-buyer-month', 'points', 1n, 20_000n, 'raise', true),
  limit('correction-staff-month', 'points', 1n, 200_000n, 'raise', true),
  limit('correction-max', 'points', 1n, 200_000n, 'raise', true),
];

/**
 * What one buyer gets by hand in a month is set at or below the month of an admin and the most of one
 * correction, now and after every change that waits. Lowering one of those two is never held up by it:
 * the lowest of the three counts.
 */
export function pointsLimitConflict(
  setting: PointsLimit,
  amount: bigint,
  others: (setting: PointsLimit) => readonly bigint[],
): 'order' | null {
  if (setting !== 'correction-buyer-month') return null;
  const most = [...others('correction-staff-month'), ...others('correction-max')];
  return most.some((one) => amount > one) ? 'order' : null;
}
