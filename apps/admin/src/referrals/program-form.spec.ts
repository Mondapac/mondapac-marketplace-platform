import { describe, expect, it } from 'vitest';
import {
  isSameProgram,
  leavesTestMode,
  programFormOf,
  programProblemsFromApi,
  readProgramForm,
  type ProgramForm,
} from './program-form.ts';
import type { Program, Terms } from './types.ts';

const PROMOTION = '0190a000-0000-7000-8000-000000000091';
const TERMS: Terms = {
  id: '0190a000-0000-7000-8000-000000000001',
  version: 3,
  currency: 'AUD',
  publishedAt: '2026-12-20T00:00:00Z',
  enabled: true,
  testMode: true,
  minFirstOrderMinor: '3000',
  qualifyWithinDays: 30,
  maxRewardedPerReferrer: 5,
  monthlyBudgetMinor: '50000',
  referrer: {
    creditMinor: '1000',
    coupon: { promotionId: PROMOTION, amountMinor: '500', days: 30 },
    points: null,
  },
  referee: { creditMinor: '1000', coupon: null, points: null },
};
const PROGRAM: Program = {
  current: TERMS,
  currency: 'AUD',
  timeZone: 'Australia/Brisbane',
  limits: { maxRewardMinor: '2000', maxRewardedPerReferrer: 10, qualifyWithinDays: 30 },
  testModeOnly: true,
  usedInMonthMinor: '0',
};
const FORM = programFormOf(PROGRAM);
const read = (patch: Partial<ProgramForm>, program: Program = PROGRAM) =>
  readProgramForm({ ...FORM, ...patch }, program, true);
const problems = (patch: Partial<ProgramForm>, program?: Program) => {
  const answer = read(patch, program);
  return answer.ok ? {} : answer.problems;
};

describe('the form of the buyer referral reward', () => {
  it('reads a published version back as it was published', () => {
    const answer = read({});
    expect(answer.ok).toBe(true);
    if (answer.ok) expect(TERMS).toMatchObject(answer.draft);
    expect(isSameProgram(FORM, programFormOf(PROGRAM))).toBe(true);
  });

  it('reads whole units of a currency without cents', () => {
    const yen: Program = {
      ...PROGRAM,
      currency: 'JPY',
      current: { ...TERMS, currency: 'JPY', monthlyBudgetMinor: '50000' },
    };
    expect(programFormOf(yen).budget).toBe('50000');
    expect(readProgramForm(programFormOf(yen), yen, true)).toMatchObject({
      ok: true,
      draft: { monthlyBudgetMinor: '50000', minFirstOrderMinor: '3000' },
    });
  });

  it('starts at the limits of the Market, in test mode until the tax ruling', () => {
    const first = programFormOf({ ...PROGRAM, current: null });
    expect(first).toMatchObject({ testMode: true, days: '30', maxFriends: '10', budget: '' });
    expect(programFormOf({ ...PROGRAM, current: null, testModeOnly: false }).testMode).toBe(false);
  });

  it('takes an empty or zero first order as any amount', () => {
    for (const minFirstOrder of ['', '0', '0.00']) {
      expect(read({ minFirstOrder })).toMatchObject({
        ok: true,
        draft: { minFirstOrderMinor: '0' },
      });
    }
  });

  it('names the field of every problem', () => {
    expect(problems({ minFirstOrder: 'x', days: '31', maxFriends: '0', budget: '' })).toEqual({
      minFirstOrder: 'amount',
      days: 'days',
      maxFriends: 'friends',
      budget: 'amount',
    });
    const none = { ...FORM.referee, credit: false };
    expect(problems({ referee: none })).toEqual({ referee: 'no-reward' });
    expect(
      problems({
        referrer: { ...FORM.referrer, promotionId: '', couponAmount: '', couponDays: '366' },
      }),
    ).toEqual({
      'referrer.promotion': 'promotion',
      'referrer.couponAmount': 'amount',
      'referrer.couponDays': 'coupon-days',
    });
  });

  it('counts store credit and coupon of one side together against the cap of the Market', () => {
    const at = (creditAmount: string) => problems({ referrer: { ...FORM.referrer, creditAmount } });
    expect(at('15.00')).toEqual({});
    expect(at('15.01')).toEqual({ referrer: 'reward-too-much' });
  });

  it('takes points alone or beside money, and leaves their worth to the API', () => {
    const points = (pointsCount: string, credit = false) => ({
      referee: { ...FORM.referee, credit, points: true, pointsCount },
    });
    expect(read(points('500'))).toMatchObject({
      ok: true,
      draft: { referee: { creditMinor: null, coupon: null, points: 500 } },
    });
    expect(problems(points('1000000', true))).toEqual({});
    for (const wrong of ['', '0', '1.5', '1000001']) {
      expect(problems(points(wrong))).toEqual({ 'referee.points': 'points' });
    }
    const current = { ...TERMS, referee: { creditMinor: null, coupon: null, points: 500 } };
    expect(programFormOf({ ...PROGRAM, current }).referee).toMatchObject({
      credit: false,
      points: true,
      pointsCount: '500',
    });
    expect(
      programProblemsFromApi([
        { path: 'referrer.points', code: 'no-price' },
        { path: 'referee.points', code: 'not-open' },
      ]),
    ).toEqual({ 'referrer.points': 'points-no-price', 'referee.points': 'points-not-open' });
  });

  it('wants a budget for the rewards of one friend', () => {
    expect(problems({ budget: '25.00' })).toEqual({});
    expect(problems({ budget: '24.99' })).toEqual({ budget: 'budget-below-one' });
  });

  it('puts what only the API knows at its field', () => {
    expect(
      programProblemsFromApi([
        { path: 'referrer.coupon.promotionId', code: 'used-up' },
        { path: 'referee.coupon.amountMinor', code: 'too-much' },
        { path: 'referee', code: 'too-much' },
        { path: 'monthlyBudgetMinor', code: 'something-new' },
        { path: 'expectedVersion', code: 'invalid' },
      ]),
    ).toEqual({
      'referrer.promotion': 'promotion-used-up',
      'referee.couponAmount': 'coupon-too-much',
      referee: 'reward-too-much',
      budget: 'value',
    });
  });

  it('knows when friends of a test start to get real rewards', () => {
    expect(leavesTestMode(TERMS, { ...TERMS, testMode: false })).toBe(true);
    expect(leavesTestMode(TERMS, TERMS)).toBe(false);
    expect(leavesTestMode(null, { ...TERMS, testMode: false })).toBe(false);
  });
});
