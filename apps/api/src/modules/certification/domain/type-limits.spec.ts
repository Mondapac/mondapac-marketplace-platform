import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { policyWithReminders } from './expiry';
import {
  classifyLimits,
  isEligible,
  limitRefusalOf,
  limitsDiff,
  limitsOf,
  NO_TYPE_LIMITS,
  validateLimits,
  type TypeLimits,
} from './type-limits';

// The limits of a certification type (build brief 1.1b): what is valid, what eases them (R6), the
// diff a second admin reads, and what they refuse on an application.

const id = (n: number) =>
  `01990000-0000-7000-8000-00000000b${String(n).padStart(3, '0')}` as Id<'BusinessActivity'>;
const limits = (over: Partial<TypeLimits> = {}): TypeLimits => ({ ...NO_TYPE_LIMITS, ...over });
const check = (key: string, text = 'Look at the seal') => ({ key, text });
const day = (text: string) => Temporal.PlainDate.from(text);

describe('validateLimits', () => {
  it('reads content without limits as no limit', () => {
    expect(limitsOf({})).toEqual(NO_TYPE_LIMITS);
    expect(validateLimits(NO_TYPE_LIMITS, false)).toEqual([]);
  });

  it('takes the largest values', () => {
    const full = limits({
      eligibleActivityIds: Array.from({ length: 100 }, (_, i) => id(i)),
      maxValidityMonths: 120,
      minDaysLeft: 365,
      reminderDays: [366, 90, 60, 30, 14, 1],
      reviewChecks: [...'abcdef'].map((c) => check(`c-${c}`, 'x'.repeat(200))),
    });
    expect(validateLimits(full, true)).toEqual([]);
  });

  it.each<[string, Partial<TypeLimits>, object]>([
    [
      'too many activities',
      { eligibleActivityIds: Array.from({ length: 101 }, (_, i) => id(i)) },
      { code: 'type.eligible-activities-invalid' },
    ],
    [
      'an activity twice',
      { eligibleActivityIds: [id(1), id(1)] },
      { code: 'type.eligible-activities-invalid' },
    ],
    ['no months', { maxValidityMonths: 0 }, { code: 'type.max-validity-invalid' }],
    ['half a month', { maxValidityMonths: 1.5 }, { code: 'type.max-validity-invalid' }],
    ['too many months', { maxValidityMonths: 121 }, { code: 'type.max-validity-invalid' }],
    ['no days left', { minDaysLeft: 0 }, { code: 'type.min-days-left-invalid' }],
    ['too many days left', { minDaysLeft: 366 }, { code: 'type.min-days-left-invalid' }],
    [
      'more days left than the validity has',
      { maxValidityMonths: 1, minDaysLeft: 29 },
      { code: 'type.min-days-left-exceeds-validity' },
    ],
    ['a reminder on day 0', { reminderDays: [0] }, { code: 'type.reminder-days-invalid' }],
    ['a reminder too early', { reminderDays: [367] }, { code: 'type.reminder-days-invalid' }],
    ['a reminder twice', { reminderDays: [30, 30] }, { code: 'type.reminder-days-invalid' }],
    [
      'seven reminders',
      { reminderDays: [7, 6, 5, 4, 3, 2, 1] },
      { code: 'type.reminder-days-invalid' },
    ],
    [
      'seven checks',
      { reviewChecks: [...'abcdefg'].map((c) => check(`c-${c}`)) },
      { code: 'type.review-checks-too-many' },
    ],
    [
      'a bad key',
      { reviewChecks: [check('ok-1'), check('Seal')] },
      { code: 'type.review-check-key-invalid', check: 1 },
    ],
    [
      'a key twice',
      { reviewChecks: [check('seal'), check('seal')] },
      { code: 'type.review-check-key-duplicate', check: 1 },
    ],
    [
      'an empty text',
      { reviewChecks: [check('seal', '')] },
      { code: 'type.review-check-text-invalid', check: 0 },
    ],
    [
      'a long text',
      { reviewChecks: [check('seal', 'x'.repeat(201))] },
      { code: 'type.review-check-text-invalid', check: 0 },
    ],
    [
      'markup',
      { reviewChecks: [check('seal', '<b>Seal</b>')] },
      { code: 'type.review-check-text-invalid', check: 0 },
    ],
  ])('refuses %s', (_label, over, problem) => {
    expect(validateLimits(limits(over), true)).toEqual([problem]);
  });

  it('allows as many days left as the shortest month of the validity', () => {
    expect(validateLimits(limits({ maxValidityMonths: 1, minDaysLeft: 28 }), true)).toEqual([]);
  });

  it.each<Partial<TypeLimits>>([
    { maxValidityMonths: 12 },
    { minDaysLeft: 30 },
    { reminderDays: [30] },
  ])('needs an expiry date for %j', (over) => {
    expect(validateLimits(limits(over), false)).toEqual([{ code: 'type.limits-need-expiry' }]);
  });

  it('takes activities and checks without an expiry date', () => {
    const over = limits({ eligibleActivityIds: [id(1)], reviewChecks: [check('seal')] });
    expect(validateLimits(over, false)).toEqual([]);
  });
});

describe('classifyLimits and limitsDiff', () => {
  it.each<[string, Partial<TypeLimits>, Partial<TypeLimits>, string[], string[]]>([
    [
      'an added activity',
      { eligibleActivityIds: [id(1)] },
      { eligibleActivityIds: [id(1), id(2)] },
      ['eligible-activities-widened'],
      [`eligibleActivities.${id(2)}`],
    ],
    [
      'a swapped activity',
      { eligibleActivityIds: [id(1)] },
      { eligibleActivityIds: [id(2)] },
      ['eligible-activities-widened'],
      [`eligibleActivities.${id(2)}`],
    ],
    [
      'every seller again',
      { eligibleActivityIds: [id(1)] },
      {},
      ['eligible-activities-widened'],
      ['eligibleActivities'],
    ],
    ['the first list', {}, { eligibleActivityIds: [id(1)] }, [], []],
    [
      'a shorter list',
      { eligibleActivityIds: [id(1), id(2)] },
      { eligibleActivityIds: [id(1)] },
      [],
      [],
    ],
    [
      'a longer validity',
      { maxValidityMonths: 12 },
      { maxValidityMonths: 13 },
      ['max-validity-eased'],
      ['maxValidityMonths'],
    ],
    [
      'no validity limit',
      { maxValidityMonths: 12 },
      {},
      ['max-validity-eased'],
      ['maxValidityMonths'],
    ],
    ['a shorter validity', { maxValidityMonths: 12 }, { maxValidityMonths: 6 }, [], []],
    ['a first validity', {}, { maxValidityMonths: 6 }, [], []],
    [
      'fewer days left',
      { minDaysLeft: 30 },
      { minDaysLeft: 29 },
      ['min-days-left-eased'],
      ['minDaysLeft'],
    ],
    ['no days left', { minDaysLeft: 30 }, {}, ['min-days-left-eased'], ['minDaysLeft']],
    ['more days left', { minDaysLeft: 30 }, { minDaysLeft: 31 }, [], []],
    [
      'a removed check',
      { reviewChecks: [check('seal'), check('site')] },
      { reviewChecks: [check('site')] },
      ['review-check-removed'],
      ['reviewChecks.seal'],
    ],
    [
      'a renamed check',
      { reviewChecks: [check('seal')] },
      { reviewChecks: [check('stamp')] },
      ['review-check-removed'],
      ['reviewChecks.seal'],
    ],
    [
      'an added and a reworded check',
      { reviewChecks: [check('seal')] },
      { reviewChecks: [check('seal', 'Other words'), check('site')] },
      [],
      [],
    ],
    ['other reminders', { reminderDays: [30] }, { reminderDays: [7] }, [], []],
  ])('%s', (_label, before, after, relaxations, relaxingPaths) => {
    const [was, now] = [limits(before), limits(after)];
    expect(classifyLimits(was, now)).toEqual(relaxations);
    const diff = limitsDiff(was, now);
    expect(diff.length).toBeGreaterThan(0);
    expect(diff.filter((line) => line.relaxes).map((line) => line.path)).toEqual(relaxingPaths);
  });

  it('shows every value, and nothing for the same limits', () => {
    const before = limits({ reviewChecks: [check('seal'), check('site')] });
    const after = limits({
      eligibleActivityIds: [id(1)],
      maxValidityMonths: 12,
      minDaysLeft: 30,
      reminderDays: [60, 7],
      reviewChecks: [check('site'), check('seal', 'Other')],
    });
    expect(limitsDiff(before, after).map((l) => [l.path, l.before, l.after])).toEqual([
      ['eligibleActivities', 'all', 'listed'],
      ['maxValidityMonths', null, '12'],
      ['minDaysLeft', null, '30'],
      ['reminderDays', null, '60, 7'],
      ['reviewChecks.seal', 'Look at the seal', 'Other'],
      ['review-check-order', 'seal, site', 'site, seal'],
      [`eligibleActivities.${id(1)}`, false, true],
    ]);
    expect(limitsDiff(after, after)).toEqual([]);
    // The order of the activities means nothing.
    expect(
      limitsDiff(
        limits({ eligibleActivityIds: [id(1), id(2)] }),
        limits({ eligibleActivityIds: [id(2), id(1)] }),
      ),
    ).toEqual([]);
  });
});

describe('limitRefusalOf', () => {
  const today = day('2026-10-16');
  const refusal = (
    over: Partial<TypeLimits>,
    issueDate: string | null,
    expiryDate: string,
    days: readonly [Temporal.PlainDate, ...Temporal.PlainDate[]] = [today, today],
  ) =>
    limitRefusalOf(
      limits(over),
      { issueDate: issueDate === null ? null : day(issueDate), expiryDate: day(expiryDate) },
      days,
    )?.code ?? null;
  const LONG = 'certificate.validity-too-long';
  const SHORT = 'certificate.too-few-days-left';

  it.each([
    // From the issue date; the same day of the last month still counts.
    [{ maxValidityMonths: 12 }, '2026-01-01', '2027-01-01', null],
    [{ maxValidityMonths: 12 }, '2026-01-01', '2027-01-02', LONG],
    [{ maxValidityMonths: 1 }, '2026-01-31', '2026-02-28', null],
    [{ maxValidityMonths: 1 }, '2026-01-31', '2026-03-01', LONG],
    // From today without an issue date, or with one still to come.
    [{ maxValidityMonths: 12 }, null, '2027-10-16', null],
    [{ maxValidityMonths: 12 }, null, '2027-10-17', LONG],
    [{ maxValidityMonths: 12 }, '2027-06-01', '2027-10-17', LONG],
    // Whole days from today to the last valid day.
    [{ minDaysLeft: 30 }, '2026-01-01', '2026-11-15', null],
    [{ minDaysLeft: 30 }, '2026-01-01', '2026-11-14', SHORT],
    [{}, null, '2099-01-01', null],
  ])('%j with issue %s and expiry %s answers %s', (over, issue, expiry, code) => {
    expect(refusal(over, issue, expiry)).toBe(code);
  });

  it('takes the stricter day when the zones of the seller are on different days', () => {
    const days = [day('2026-10-17'), today] as const;
    for (const both of [days, [days[1], days[0]] as const]) {
      expect(refusal({ maxValidityMonths: 12 }, null, '2027-10-17', both)).toBe(LONG);
      expect(refusal({ minDaysLeft: 30 }, null, '2026-11-15', both)).toBe(SHORT);
      expect(refusal({ minDaysLeft: 30 }, null, '2026-11-16', both)).toBeNull();
    }
  });
});

describe('isEligible and policyWithReminders', () => {
  it('lets everyone in without a list, else a holder of one of the activities', () => {
    expect(isEligible(limits(), [])).toBe(true);
    const some = limits({ eligibleActivityIds: [id(1), id(2)] });
    expect(isEligible(some, [id(3), id(2)])).toBe(true);
    expect(isEligible(some, [id(3)])).toBe(false);
    expect(isEligible(some, [])).toBe(false);
  });

  it('replaces the thresholds of the Market, and keeps its submit-by days', () => {
    const market = { warningThresholdsDays: [30, 14, 1], renewalSubmitByDays: 14 };
    expect(policyWithReminders(market, [])).toBe(market);
    expect(policyWithReminders(market, [60])).toEqual({
      warningThresholdsDays: [60],
      renewalSubmitByDays: 14,
    });
  });
});
