import type { FleetCode } from './fleet';

// The limits of a delivery an admin changes under Settings > Delivery (commission, payouts and money
// settings, PR 7). The amounts are minor units of the Market currency. `min` and `max` are the hard
// limits: limit_versions_amount_check holds the same numbers, so a change here needs a migration.

/** The fleets with a highest order value of their own, and the hard limit of each. */
export const FLEET_ORDER_VALUE_HARD_MAX = {
  uber_direct: 100_000n,
  zoom2u: 100_000n,
  doordash_drive: 100_000n,
  // Australia Post sells cover for a domestic parcel up to this value.
  auspost: 500_000n,
} as const satisfies Partial<Record<FleetCode, bigint>>;

export type LimitedFleet = keyof typeof FLEET_ORDER_VALUE_HARD_MAX;

export const DELIVERY_LIMIT_NAMES = [
  'fallback-cap',
  'quote-min',
  'quote-max',
  'uber-direct-max-order',
  'zoom2u-max-order',
  'doordash-drive-max-order',
  'auspost-max-order',
] as const;
export type DeliveryLimit = (typeof DELIVERY_LIMIT_NAMES)[number];

export const FLEET_LIMITS: readonly (readonly [LimitedFleet, DeliveryLimit])[] = [
  ['uber_direct', 'uber-direct-max-order'],
  ['zoom2u', 'zoom2u-max-order'],
  ['doordash_drive', 'doordash-drive-max-order'],
  ['auspost', 'auspost-max-order'],
];

const limit = (setting: DeliveryLimit, min: bigint, max: bigint, waits: 'raise' | 'lower') =>
  ({ setting, unit: 'money', min, max, waits, secondAdmin: false }) as const;

export const DELIVERY_LIMITS = [
  // What Mondapac pays when a dearer fleet carries a delivery the buyer already paid for.
  limit('fallback-cap', 0n, 5_000n, 'raise'),
  // A price outside these two is a fault of the fleet and is never charged.
  limit('quote-min', 100n, 5_000n, 'lower'),
  limit('quote-max', 1_000n, 50_000n, 'raise'),
  ...FLEET_LIMITS.map(([fleet, setting]) =>
    limit(setting, 100n, FLEET_ORDER_VALUE_HARD_MAX[fleet], 'raise'),
  ),
];

/** The lowest price stays below the highest one, now and after every change that waits. */
export function deliveryLimitConflict(
  setting: DeliveryLimit,
  amount: bigint,
  others: (setting: DeliveryLimit) => readonly bigint[],
): 'order' | null {
  const crossed =
    (setting === 'quote-min' && others('quote-max').some((highest) => amount >= highest)) ||
    (setting === 'quote-max' && others('quote-min').some((lowest) => amount <= lowest));
  return crossed ? 'order' : null;
}
