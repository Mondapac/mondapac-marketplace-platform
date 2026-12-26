import { Temporal, type Id } from '@mondapac/shared-kernel';
import type { ReferralRules } from './promotion';
import {
  cappedReward,
  monthStart,
  pointsWorth,
  readReferralTerms,
  referralCost,
  type ReferralTermsDraft,
} from './referral-terms';

const PROMOTION = '01990000-0000-7000-8000-000000000001' as Id<'Promotion'>;
const limits: ReferralRules = {
  maxRewardMinor: 2000n,
  maxRewardedPerReferrer: 10,
  qualifyWithinDays: 30,
  codeLength: 12,
  alphabet: 'ABC',
};
/** 500 points are worth 5.00. */
const PRICE = { points: 500, amountMinor: 500n };
const body = (extra: Record<string, unknown> = {}) => ({
  enabled: true,
  testMode: false,
  minFirstOrderMinor: '5000',
  qualifyWithinDays: 30,
  maxRewardedPerReferrer: 10,
  monthlyBudgetMinor: '100000',
  referrer: { creditMinor: '1000', coupon: null },
  referee: { creditMinor: null, coupon: { promotionId: PROMOTION, amountMinor: '1000', days: 30 } },
  ...extra,
});
const problems = (extra: Record<string, unknown>) => {
  const read = readReferralTerms(body(extra), limits, PRICE);
  return read.ok ? [] : read.fields.map((one) => `${one.path}:${one.code}`);
};
const draft = (extra: Record<string, unknown> = {}): ReferralTermsDraft => {
  const read = readReferralTerms(body(extra), limits, PRICE);
  if (!read.ok) throw new Error(JSON.stringify(read.fields));
  return read.value;
};

describe('the terms of the buyer referral reward', () => {
  it('reads valid terms', () => {
    expect(draft()).toEqual({
      enabled: true,
      testMode: false,
      minFirstOrderMinor: 5000n,
      qualifyWithinDays: 30,
      maxRewardedPerReferrer: 10,
      monthlyBudgetMinor: 100000n,
      referrer: { creditMinor: 1000n, coupon: null, points: null },
      referee: {
        creditMinor: null,
        coupon: { promotionId: PROMOTION, amountMinor: 1000n, days: 30 },
        points: null,
      },
    });
  });

  it('counts credit and coupon together against the hard cap of the Market', () => {
    const coupon = { promotionId: PROMOTION, amountMinor: '1000', days: null };
    expect(problems({ referrer: { creditMinor: '1000', coupon } })).toEqual([]);
    expect(problems({ referrer: { creditMinor: '1001', coupon } })).toEqual(['referrer:too-much']);
    expect(problems({ referee: { creditMinor: '2001', coupon: null } })).toEqual([
      'referee:too-much',
    ]);
  });

  it('names every problem', () => {
    expect(
      problems({
        enabled: 'yes',
        qualifyWithinDays: 31,
        maxRewardedPerReferrer: 0,
        referrer: { creditMinor: null, coupon: null },
        referee: { creditMinor: '-1', coupon: { promotionId: 'x', amountMinor: '0', days: 366 } },
      }),
    ).toEqual([
      'enabled:value',
      'qualifyWithinDays:too-much',
      'maxRewardedPerReferrer:value',
      'referrer:required',
      'referee.creditMinor:value',
      'referee.coupon.promotionId:value',
      'referee.coupon.amountMinor:value',
      'referee.coupon.days:too-much',
    ]);
    expect(problems({ referrer: { creditMinor: '1', coupn: {} } })).toEqual([
      'referrer:unknown-field',
    ]);
    expect(problems({ referrer: null })).toEqual(['referrer:type']);
    expect(readReferralTerms(null, limits, PRICE).ok).toBe(false);
  });

  it('wants a budget that pays at least one friend', () => {
    expect(problems({ monthlyBudgetMinor: '1999' })).toEqual([
      'monthlyBudgetMinor:below-one-reward',
    ]);
    expect(problems({ monthlyBudgetMinor: '2000' })).toEqual([]);
  });

  it('counts points with what they are worth, rounded up, against the cap and the budget', () => {
    const referrer = { creditMinor: '1000', points: 1000 };
    expect(draft({ referrer }).referrer).toEqual({
      creditMinor: 1000n,
      coupon: null,
      points: { count: 1000, worthMinor: 1000n },
    });
    expect(problems({ referrer: { ...referrer, points: 1001 } })).toEqual(['referrer:too-much']);
    expect(problems({ referrer, monthlyBudgetMinor: '2999' })).toEqual([
      'monthlyBudgetMinor:below-one-reward',
    ]);
    // A third of a cent is a cent.
    expect(pointsWorth(1, { points: 300, amountMinor: 100n })).toBe(1n);
    for (const points of [0, 1.5, '500']) {
      expect(problems({ referee: { points } })).toEqual(['referee.points:value']);
    }
    expect(problems({ referee: { points: 1_000_001 } })).toEqual(['referee.points:too-much']);
  });

  it('takes no points that have no price', () => {
    const read = readReferralTerms(body({ referee: { points: 500 } }), limits, null);
    expect(read).toEqual({ ok: false, fields: [{ path: 'referee.points', code: 'no-price' }] });
    expect(readReferralTerms(body(), limits, null).ok).toBe(true);
  });

  it('cuts a reward to a cap that was lowered since, the points first and the credit last', () => {
    const { coupon } = draft().referee;
    const reward = { creditMinor: 1000n, coupon, points: { count: 500, worthMinor: 500n } };
    const cut = (most: bigint) => cappedReward(reward, most, null);
    expect(cut(2500n)).toEqual(reward);
    expect(cut(2100n)).toEqual({ ...reward, points: { count: 100, worthMinor: 100n } });
    expect(cut(2000n)).toEqual({ ...reward, points: null });
    expect(cut(1500n)).toEqual({
      creditMinor: 1000n,
      coupon: { ...coupon, amountMinor: 500n },
      points: null,
    });
    expect(cut(800n)).toEqual({ creditMinor: 800n, coupon: null, points: null });
  });

  it('keeps points in the cap also when they are worth more than at publishing', () => {
    const reward = { creditMinor: null, coupon: null, points: { count: 1500, worthMinor: 1500n } };
    const dearer = { points: 300, amountMinor: 700n };
    const cut = cappedReward(reward, 2000n, dearer).points!;
    expect(cut).toEqual({ count: 857, worthMinor: 2000n });
    expect(pointsWorth(cut.count, dearer)).toBeLessThanOrEqual(2000n);
    expect(cappedReward(reward, 2000n, { points: 500, amountMinor: 100n }).points).toEqual({
      count: 1500,
      worthMinor: 300n,
    });
  });
});

describe('the cost check', () => {
  const margin = { exampleOrderMinor: 8000n, paymentFeeBps: 165, paymentFeeFixedMinor: 30n };

  it('adds the first-order discount and says how many orders pay it back (the plan’s example)', () => {
    // Commission 12.00 less the card fee 1.62 leaves 10.38 of an 80.00 order.
    const cost = referralCost(draft(), 800n, margin, 1500);
    expect(cost).toEqual({
      lines: [
        { kind: 'REFERRER_CREDIT', amountMinor: 1000n },
        { kind: 'REFEREE_COUPON', amountMinor: 1000n },
        { kind: 'FIRST_ORDER_DISCOUNT', amountMinor: 800n },
      ],
      totalMinor: 2800n,
      friendsAMonth: 50n,
      payback: { orderMinor: 8000n, keptMinor: 1038n, orders: 3n },
    });
  });

  it('names the points of each side, so that no reward is left out of the total', () => {
    const terms = draft({
      referrer: { points: 500 },
      referee: { creditMinor: '100', points: 200 },
    });
    expect(referralCost(terms, 0n, margin, 1500)).toMatchObject({
      lines: [
        { kind: 'REFERRER_POINTS', amountMinor: 500n },
        { kind: 'REFEREE_CREDIT', amountMinor: 100n },
        { kind: 'REFEREE_POINTS', amountMinor: 200n },
      ],
      totalMinor: 800n,
      friendsAMonth: 125n,
    });
  });

  it('says nothing of the pay-back when an order leaves nothing or is unknown', () => {
    expect(referralCost(draft(), 0n, null, 1500).payback).toBeNull();
    expect(referralCost(draft(), 0n, margin, null).payback).toBeNull();
    expect(referralCost(draft(), 0n, margin, 100).payback).toBeNull();
  });
});

it('starts the month in the zone of the Market', () => {
  const now = Temporal.Instant.from('2026-12-31T20:00:00Z');
  expect(monthStart(now, 'Australia/Brisbane').toString()).toBe('2026-12-31T14:00:00Z');
  expect(monthStart(now, 'UTC').toString()).toBe('2026-12-01T00:00:00Z');
});
