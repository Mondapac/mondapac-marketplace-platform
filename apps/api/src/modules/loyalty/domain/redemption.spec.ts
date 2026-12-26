import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  beginTry,
  limitReached,
  limitsSince,
  MAX_REDEMPTIONS_A_DAY,
  newRedemption,
  triedTooOften,
  tryLater,
  type TakenBefore,
} from './redemption';
import type { ProgramVersion } from './program-terms';
import { benefitJson, parseBenefit, type Reward, type RewardBenefit } from './rewards';

const at = (text: string) => Temporal.Instant.from(text);
const REWARD = '01990000-0000-7000-8000-000000000001' as Reward['id'];
const OTHER = '01990000-0000-7000-8000-000000000002' as Reward['id'];
const taken = (createdAt: string, over: Partial<TakenBefore> = {}): TakenBefore => ({
  rewardId: REWARD,
  state: 'DONE',
  createdAt: at(createdAt),
  ...over,
});

describe('the limits of a reward', () => {
  // 1 March in Brisbane is still 28 February in UTC.
  const NOW = at('2027-02-28T15:00:00Z');
  const limit = (
    before: readonly TakenBefore[],
    limits: { perMonth?: number; perYear?: number },
    zone = 'Australia/Brisbane',
  ) =>
    limitReached(
      { id: REWARD, perMonth: limits.perMonth ?? null, perYear: limits.perYear ?? null },
      before,
      NOW,
      zone,
    );

  it('counts by the calendar of the Market', () => {
    const lastMonthInBrisbane = [taken('2027-02-28T13:59:00Z')];
    expect(limit(lastMonthInBrisbane, { perMonth: 1 })).toBeNull();
    expect(limit(lastMonthInBrisbane, { perMonth: 1 }, 'UTC')).toBe('MONTH');
    expect(limit([taken('2027-02-28T14:01:00Z')], { perMonth: 1 })).toBe('MONTH');
    // New Year in Brisbane is 14:00 UTC of the day before.
    expect(limit([taken('2026-12-31T13:59:00Z')], { perYear: 1 })).toBeNull();
    expect(limit([taken('2026-12-31T14:01:00Z')], { perYear: 1 })).toBe('YEAR');
  });

  it('counts what is being made, not what went back or another reward', () => {
    const now = '2027-02-28T14:30:00Z';
    expect(limit([taken(now, { state: 'HELD' })], { perMonth: 1 })).toBe('MONTH');
    expect(limit([taken(now, { state: 'RETURNED' })], { perMonth: 1, perYear: 1 })).toBeNull();
    expect(limit([taken(now, { rewardId: OTHER })], { perMonth: 1, perYear: 1 })).toBeNull();
    expect(limit([taken(now), taken(now)], { perMonth: 3, perYear: 3 })).toBeNull();
    expect(limit([taken(now), taken(now)], {})).toBeNull();
  });

  it('reads back to the start of the year, and a day on New Year', () => {
    expect(limitsSince(NOW, 'Australia/Brisbane')).toEqual(at('2026-12-31T14:00:00Z'));
    expect(limitsSince(at('2027-01-01T05:00:00Z'), 'UTC')).toEqual(at('2026-12-31T05:00:00Z'));
  });

  it('allows twenty requests in 24 hours, also those whose points went back', () => {
    const many = Array.from({ length: MAX_REDEMPTIONS_A_DAY }, () =>
      taken('2027-02-28T10:00:00Z', { state: 'RETURNED' }),
    );
    expect(triedTooOften(many, NOW)).toBe(true);
    expect(triedTooOften(many.slice(1), NOW)).toBe(false);
    expect(triedTooOften(many, NOW.add({ hours: 24 }))).toBe(false);
  });
});

it('waits longer after every try, up to six hours', () => {
  const NOW = at('2027-03-01T00:00:00Z');
  const version = { version: 1, currency: 'AUD' } as ProgramVersion;
  const reward = { id: REWARD, points: 5, benefit: { kind: 'STORE_CREDIT', amountMinor: 5n } };
  const own = {
    id: REWARD as string as Id<'LoyaltyRedemption'>,
    accountId: OTHER as string as Id<'Account'>,
    requestKey: OTHER,
  };
  let one = newRedemption(own, version, reward as Reward, NOW);
  expect(one).toMatchObject({ state: 'HELD', attempts: 0, checkAt: NOW });
  const waits = [];
  for (let n = 0; n < 12; n += 1) {
    one = beginTry(one, NOW);
    expect(one.checkAt).toEqual(NOW.add({ minutes: 2 }));
    waits.push(NOW.until(tryLater(one, NOW).checkAt!).total('minutes'));
  }
  expect(waits).toEqual([2, 4, 8, 16, 32, 64, 128, 256, 360, 360, 360, 360]);
});

it('reads a stored benefit back, and nothing else', () => {
  const planId = OTHER as string as Id<'MembershipPlan'>;
  const benefits: RewardBenefit[] = [
    { kind: 'COUPON', amountMinor: 500n, minSpendMinor: 4000n, days: 30 },
    { kind: 'FREE_DELIVERY', minSpendMinor: 0n, days: 30 },
    { kind: 'STORE_CREDIT', amountMinor: 9007199254740993n },
    { kind: 'PLAN', planId, months: 1, freeDeliveriesPerMonth: 1 },
  ];
  for (const benefit of benefits) {
    expect(parseBenefit(JSON.parse(JSON.stringify(benefitJson(benefit))))).toEqual(benefit);
  }
  expect(parseBenefit({ kind: 'STORE_CREDIT' })).toBeNull();
  expect(parseBenefit({ kind: 'CASH', amountMinor: '5' })).toBeNull();
  expect(parseBenefit([])).toBeNull();
});
