import { describe, expect, it } from 'vitest';
import {
  readTermsForm,
  termsFormOf,
  termsProblemsFromApi,
  type PartyForm,
  type TermsForm,
} from './terms-form.ts';
import type { SellerProgram, SellerTerms } from './types.ts';

const TERMS: SellerTerms = {
  version: 2,
  currency: 'AUD',
  publishedAt: '2026-12-20T00:00:00Z',
  open: true,
  goalMinor: '100000',
  goalDays: 90,
  yearlyLimit: 10,
  referrer: { rate: { rateBps: 750, months: 3, capMinor: '7500' }, amount: null },
  shop: {
    rate: { rateBps: 0, months: 3, capMinor: null },
    amount: { amountMinor: '5000', months: 12 },
  },
  shopRateStart: 'APPROVAL',
};
const PROGRAM: SellerProgram = {
  currency: 'AUD',
  enabled: true,
  rewardsAllowed: true,
  maxRateBps: 1500,
  versions: [TERMS],
};
const FORM = termsFormOf(PROGRAM);
const problems = (patch: Partial<TermsForm>, program = PROGRAM) => {
  const answer = readTermsForm({ ...FORM, ...patch }, program);
  return answer.ok ? {} : answer.problems;
};
const shop = (patch: Partial<PartyForm>): Partial<TermsForm> => ({
  shop: { ...FORM.shop, ...patch },
});

describe('the form of the seller referral terms', () => {
  it('reads a published version back as it was published, no commission at all included', () => {
    const answer = readTermsForm(FORM, PROGRAM);
    expect(answer.ok).toBe(true);
    if (answer.ok) expect(TERMS).toMatchObject(answer.draft);
  });

  it('reads whole units of a currency without cents', () => {
    const yen: SellerProgram = { ...PROGRAM, currency: 'JPY' };
    expect(termsFormOf(yen).goal).toBe('100000');
    const answer = readTermsForm(termsFormOf(yen), yen);
    expect(answer.ok && answer.draft.goalMinor).toBe('100000');
  });

  it('asks for the money before the first version, and suggests none', () => {
    const first = { ...PROGRAM, versions: [] };
    const answer = readTermsForm(termsFormOf(first), first);
    expect(answer.ok ? null : Object.keys(answer.problems).sort()).toEqual([
      'goal',
      'referrer.percent',
      'shop.percent',
    ]);
  });

  it.each([
    [shop({ percent: '15.01' }), 'shop.percent', 'percent'],
    [shop({ percent: '' }), 'shop.percent', 'percent'],
    [shop({ rateMonths: '25' }), 'shop.rateMonths', 'months'],
    [shop({ cap: '0' }), 'shop.cap', 'amount'],
    [shop({ amountOff: '' }), 'shop.amountOff', 'amount'],
    [shop({ amountMonths: '0' }), 'shop.amountMonths', 'months'],
    [{ goal: 'abc' }, 'goal', 'amount'],
    [{ goalDays: '6' }, 'goalDays', 'goal-days'],
    [{ yearlyLimit: '101' }, 'yearlyLimit', 'yearly-limit'],
  ])('says what is wrong with %o', (patch, field, code) => {
    expect(problems(patch)).toEqual({ [field]: code });
  });

  it('does not look at the fields of a part that is off, and then starts nothing early', () => {
    const answer = readTermsForm(
      { ...FORM, ...shop({ rate: false, percent: 'x', rateMonths: '' }) },
      PROGRAM,
    );
    expect(answer.ok && answer.draft).toMatchObject({
      shop: { rate: null },
      shopRateStart: 'GOAL',
    });
  });

  it('puts what the API refused at its field', () => {
    expect(
      termsProblemsFromApi([
        { path: 'goalMinor' },
        { path: 'referrer.rate.capMinor' },
        { path: 'shop.amount.months' },
        { path: 'elsewhere' },
      ]),
    ).toEqual({ goal: 'value', 'referrer.cap': 'value', 'shop.amountMonths': 'value' });
  });
});
