import { describe, expect, it } from 'vitest';
import {
  pointsFormOf,
  readPointsForm,
  readRewardForm,
  rewardFormOf,
  tryOrder,
  type RewardForm,
} from './program-form.ts';
import type { ActivityWay, PlanColumn, ProgramVersion, Reward } from './types.ts';

const GOLD: PlanColumn = { id: 'gold', name: 'Gold', programName: 'Club', published: true };
const COUPON: Reward = {
  id: 'r1',
  kind: 'COUPON',
  on: true,
  points: 500,
  perMonth: null,
  perYear: null,
  amountMinor: '500',
  minSpendMinor: '4000',
  days: 30,
};
const WAYS: readonly ActivityWay[] = [
  { kind: 'FIRST_ORDER', on: true, points: 100, perMonth: null, shops: null },
  { kind: 'ACCOUNT_COMPLETE', on: false, points: 50, perMonth: null, shops: null },
  { kind: 'SHOPS_IN_MONTH', on: true, points: 100, perMonth: null, shops: 3 },
  { kind: 'NEW_SHOP', on: true, points: 30, perMonth: 3, shops: null },
  { kind: 'NEW_CATEGORY', on: false, points: 20, perMonth: 2, shops: null },
];
const VERSION: ProgramVersion = {
  version: 1,
  currency: 'AUD',
  worse: false,
  startsAt: '2027-01-01T00:00:00Z',
  publishedAt: '2027-01-01T00:00:00Z',
  cancelledAt: null,
  rates: [
    { fromMinor: '0', on: true, base: 100, plans: { gold: 200, old: 175 } },
    { fromMinor: '15000', on: false, base: 125, plans: { gold: 225 } },
  ],
  rewards: [COUPON],
  expiryMonths: 12,
  activities: { ways: WAYS, monthCap: 200, monthBudget: 500_000 },
};
const PROGRAM = { plans: [GOLD], currency: 'AUD' };
const LIMITS = { maxRewardMinor: '2000', minDeliveryPoints: 300, minPlanMonthPoints: 200 };

describe('the draft of the points program', () => {
  it('reads back what is in force, with the rates of a plan that was retired', () => {
    const { rates, rewards, expiryMonths, activities } = VERSION;
    expect(readPointsForm(pointsFormOf(PROGRAM, VERSION), 'AUD')).toEqual({
      ok: true,
      draft: { rates, rewards, expiryMonths, activities },
    });
  });

  it('names each wrong field by the path of the API', () => {
    const form = pointsFormOf(PROGRAM, VERSION);
    const [first, second] = form.ranges;
    const read = readPointsForm(
      {
        ...form,
        expiryMonths: '61',
        ranges: [
          { ...first!, base: '10.01', plans: { gold: '1.555' } },
          second!,
          { ...second!, key: 2, from: '150' },
          { ...second!, key: 3, from: 'x', plans: { gold: '' } },
        ],
      },
      'AUD',
    );
    expect(read).toEqual({
      ok: false,
      problems: {
        'rates.0.base': 'rate',
        'rates.0.plans.gold': 'rate',
        'rates.2.fromMinor': 'order',
        'rates.3.fromMinor': 'amount',
        expiryMonths: 'life',
      },
    });
  });

  it('says nothing of the other ways to earn until one is on, and then asks for the budget', () => {
    const form = pointsFormOf(PROGRAM, { ...VERSION, activities: null });
    const { activities } = form;
    const on = {
      ...activities,
      ways: activities.ways.map((way) => (way.kind === 'NEW_SHOP' ? { ...way, on: true } : way)),
    };
    expect(readPointsForm(form, 'AUD')).toMatchObject({ draft: { activities: null } });
    expect(readPointsForm({ ...form, activities: on }, 'AUD')).toEqual({
      ok: false,
      problems: { 'activities.monthBudget': 'month-budget' },
    });
    const budget = { ...on, monthBudget: '1,000,000,000' };
    expect(readPointsForm({ ...form, activities: budget }, 'AUD')).toMatchObject({
      draft: { activities: { monthCap: 200, monthBudget: 1_000_000_000 } },
    });
    // Published and then all switched off: that is said.
    const off = pointsFormOf(PROGRAM, VERSION).activities;
    const none = { ...off, ways: off.ways.map((way) => ({ ...way, on: false })) };
    expect(readPointsForm({ ...form, activities: none }, 'AUD')).toMatchObject({
      draft: { activities: { monthBudget: 500_000 } },
    });
  });

  it('names what is wrong with a way to earn', () => {
    const form = pointsFormOf(PROGRAM, VERSION);
    const [first, account, shops, shop, category] = form.activities.ways;
    const problems = (patch: Partial<typeof form.activities>) => {
      const read = readPointsForm({ ...form, activities: { ...form.activities, ...patch } }, 'AUD');
      return read.ok ? {} : read.problems;
    };
    expect(
      problems({
        ways: [
          { ...first!, points: '201' },
          { ...account!, points: '' },
          { ...shops!, shops: '1' },
          { ...shop!, perMonth: '21' },
          category!,
        ],
        monthBudget: '199',
      }),
    ).toEqual({
      'activities.ways.0.points': 'above-cap',
      'activities.ways.1.points': 'way-points',
      'activities.ways.2.shops': 'way-shops',
      'activities.ways.3.perMonth': 'way-times',
      'activities.monthBudget': 'below-cap',
    });
    expect(problems({ monthCap: '10001' })).toEqual({ 'activities.monthCap': 'month-cap' });
  });

  it('works in a currency without cents', () => {
    const form = pointsFormOf({ plans: [], currency: 'JPY' }, null);
    const read = readPointsForm(
      { ...form, ranges: [...form.ranges, { ...form.ranges[0]!, key: 1, from: '5000' }] },
      'JPY',
    );
    expect(read).toMatchObject({ draft: { rates: [{ fromMinor: '0' }, { fromMinor: '5000' }] } });
  });
});

describe('one reward', () => {
  const read = (patch: Partial<RewardForm>, before: Reward | null = COUPON) =>
    readRewardForm({ ...rewardFormOf(before, 'AUD'), ...patch }, before, {
      currency: 'AUD',
      limits: LIMITS,
    });
  const problems = (patch: Partial<RewardForm>, before?: Reward | null) => {
    const answer = read(patch, before);
    return answer.ok ? {} : answer.problems;
  };

  it('keeps its id and leaves out what another kind has', () => {
    expect(read({})).toEqual({ ok: true, reward: COUPON });
    const credit = read({ kind: 'STORE_CREDIT', points: '600', amount: '5' }, null);
    expect(credit).toEqual({
      ok: true,
      reward: {
        id: null,
        kind: 'STORE_CREDIT',
        on: true,
        points: 600,
        perMonth: null,
        perYear: null,
        amountMinor: '500',
      },
    });
  });

  it('finds what the API would refuse', () => {
    expect(problems({ amount: '20.01', minSpend: '10', perMonth: '0', days: '366' })).toEqual({
      amountMinor: 'too-much',
      minSpendMinor: 'below-amount',
      perMonth: 'times',
      days: 'days',
    });
    expect(problems({ kind: 'FREE_DELIVERY', points: '299' }, null)).toEqual({ points: 'too-few' });
    expect(problems({ kind: 'PLAN', points: '399', months: '2' }, null)).toEqual({
      planId: 'choose',
      points: 'too-few',
    });
    expect(problems({ kind: 'FREE_DELIVERY', points: '1' }, { ...COUPON, on: false })).toEqual({});
  });
});

describe('trying an order', () => {
  const at = (amount: string, plan: string | null, on = true) =>
    tryOrder({ ...VERSION, rates: VERSION.rates.map((row) => ({ ...row, on })) }, amount, plan, 2);

  it('counts whole points at the rate of the highest range that is on', () => {
    expect(at('8000', 'gold')).toEqual({ points: '160', worthMinor: '160' });
    expect(at('15099', 'gold')).toEqual({ points: '339', worthMinor: '339' });
    expect(at('15099', null).points).toBe('188');
    expect(tryOrder(VERSION, '15000', 'gold', 2).points).toBe('300');
  });

  it('has no worth without a reward that gives money', () => {
    expect(tryOrder({ ...VERSION, rewards: [] }, '8000', null, 2)).toEqual({
      points: '80',
      worthMinor: null,
    });
  });
});
