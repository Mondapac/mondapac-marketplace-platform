import type { SellerTerm } from '../src/payouts/seller-types.ts';

/** The general payout terms of a seller with nothing of its own (AU's starting values). */
export const GENERAL_TERMS: readonly SellerTerm[] = (
  [
    ['payout-days', 1, 127, 0b10],
    ['payout-time', 0, 1439, 600],
    ['payout-minimum', 1, 100_000, 5000],
    ['payout-hold-carrier', 7, 60, 7],
    ['payout-hold-seller-click', 7, 60, 14],
    ['payout-approval', 0, 1, 0],
  ] as const
).map(([setting, min, max, market]) => ({
  setting,
  min,
  max,
  market,
  ...{ own: null, since: null, versionId: null, next: null, marketNext: null },
}));
