import type { CommissionRate } from '../src/commission/types.ts';

/** A seller without a rate of its own (AU's starting values), or with the own rate given. */
export const sampleRate = (
  setting: Partial<CommissionRate['setting']> = {},
  over: Partial<CommissionRate> = {},
): CommissionRate => {
  const own = setting.own ?? null;
  const rateBps = own ?? 1500;
  return {
    sellerId: '0190a000-0000-7000-8000-0000000000a1',
    now: '2026-12-27T02:00:00Z',
    timeZone: 'Australia/Brisbane',
    rateBps,
    source: own === null ? 'market' : 'seller',
    marketRateBps: 1500,
    exclusive: { rateBps: rateBps / 2, reductionBps: 5000, floorBps: 300, months: 12 },
    setting: {
      ...{ min: 0, max: 3000, own, market: 1500, since: null },
      ...{ versionId: null, next: null, marketNext: null },
      ...setting,
    },
    versions: [],
    ...over,
  };
};
