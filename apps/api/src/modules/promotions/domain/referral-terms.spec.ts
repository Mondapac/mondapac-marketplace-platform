import { Temporal, type Id } from '@mondapac/shared-kernel';
import type { ReferralRules } from './promotion';
import {
  cappedReward,
  monthStart,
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
  const read = readReferralTerms(body(extra), limits);
  return read.ok ? [] : read.fields.map((one) => `${one.path}:${one.code}`);
};
const draft = (extra: Record<string, unknown> = {}): ReferralTermsDraft => {
  const read = readReferralTerms(body(extra), limits);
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
      referrer: { creditMinor: 1000n, coupon: null },
      referee: {
        creditMinor: null,
        coupon: { promotionId: PROMOTION, amountMinor: 1000n, days: 30 },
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
    expect(readReferralTerms(null, limits).ok).toBe(false);
  });

  it('wants a budget that pays at least one friend', () => {
    expect(problems({ monthlyBudgetMinor: '1999' })).toEqual([
      'monthlyBudgetMinor:below-one-reward',
    ]);
    expect(problems({ monthlyBudgetMinor: '2000' })).toEqual([]);
  });

  it('cuts a reward to a cap that was lowered since, the credit first', () => {
    const { coupon } = draft().referee;
    const reward = { creditMinor: 1000n, coupon };
    expect(cappedReward(reward, 2000n)).toEqual(reward);
    expect(cappedReward(reward, 1500n)).toEqual({
      creditMinor: 1000n,
      coupon: { ...coupon, amountMinor: 500n },
    });
    expect(cappedReward(reward, 800n)).toEqual({ creditMinor: 800n, coupon: null });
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
