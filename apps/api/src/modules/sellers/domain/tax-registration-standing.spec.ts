import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { identifierIndexKeyOf } from './business-identifier';
import type { RegisterCheck } from './register-check';
import {
  holdsApproval,
  newStanding,
  registerTaxAnswerOf,
  standingAfterCheck,
  standingAfterConfirmation,
  standingFor,
  standingStateOf,
} from './tax-registration-standing';

// Whether a tax period is settled (ADR-0073 decisions 3.1 and 3.3; tax section PR 0.5).

const PERIOD = '01928a3c-0000-7000-8000-00000000f001' as Id<'TaxRegistrationPeriod'>;
const INDEX = identifierIndexKeyOf(new Uint8Array(32).fill(1));
const OTHER = identifierIndexKeyOf(new Uint8Array(32).fill(2));
const T0 = Temporal.Instant.from('2026-12-01T00:00:00Z');
const at = (days: number) => T0.add({ hours: 24 * days });
const fresh = newStanding(PERIOD, INDEX);
const check = (
  standing: typeof fresh,
  register: boolean | null,
  days: number,
  differenceDays = 14,
) => standingAfterCheck(standing, { register, registered: true }, at(days), differenceDays);

describe('the standing of a tax period', () => {
  it('is settled by a register that says the same', () => {
    const settled = check(fresh, true, 0);
    expect(settled).toMatchObject({
      settled: { by: 'register' },
      difference: null,
      lastCheck: { result: 'matches' },
      version: 1,
    });
    expect(standingStateOf(settled)).toBe('settled');
  });

  it('never takes a hidden answer for a match, nor lets it take a match back', () => {
    expect(standingStateOf(check(fresh, null, 0))).toBe('not-checked');
    const later = check(check(fresh, true, 0), null, 5);
    expect(later.settled).not.toBeNull();
    expect(later.lastCheck).toMatchObject({ result: 'not-checked' });
  });

  it('stores the deadline with the first difference and never moves it', () => {
    const first = check(fresh, false, 0);
    expect(first.difference?.since.equals(T0)).toBe(true);
    expect(first.difference?.deadline.equals(at(14))).toBe(true);
    const again = check(check(first, null, 3), false, 9);
    expect(again.difference).toEqual(first.difference);
    expect(again.lastCheck?.at.equals(at(9))).toBe(true);
    expect(standingStateOf(again)).toBe('differs');
  });

  it('takes the days of the Market`s setting, 0 included, for a new deadline only', () => {
    const none = check(fresh, false, 0, 0);
    expect(none.difference?.deadline.equals(T0)).toBe(true);
    expect(check(fresh, false, 0, 30).difference?.deadline.equals(at(30))).toBe(true);
    expect(check(none, false, 1, 30).difference).toEqual(none.difference);
  });

  it('clears the deadline with a match or an admin confirmation only', () => {
    const differs = check(fresh, false, 0);
    expect(check(differs, true, 2)).toMatchObject({ difference: null });
    const confirmed = standingAfterConfirmation(differs, false, at(2));
    expect(confirmed).toMatchObject({
      settled: { by: 'admin' },
      difference: null,
      confirmedAgainst: false,
      version: 2,
    });
  });

  it('does not open a confirmed difference again, until the register once agreed', () => {
    const confirmed = standingAfterConfirmation(check(fresh, false, 0), false, at(1));
    expect(check(confirmed, false, 30).difference).toBeNull();
    const agreed = check(confirmed, true, 31);
    expect(check(agreed, false, 60).difference?.since.equals(at(60))).toBe(true);
  });

  it('opens a deadline when the register speaks for the first time after a confirmation', () => {
    const confirmed = standingAfterConfirmation(fresh, null, T0);
    expect(check(confirmed, false, 3).difference).not.toBeNull();
  });

  it('starts over for another business number, over the stored version', () => {
    const settled = check(fresh, true, 0);
    expect(standingFor(settled, PERIOD, INDEX)).toBe(settled);
    expect(standingFor(settled, PERIOD, OTHER)).toEqual({
      ...newStanding(PERIOD, OTHER),
      version: 1,
    });
  });
});

const row = (
  tax: boolean | null,
  flagged = false,
  outcome: RegisterCheck['outcome'] = 'active',
) => ({
  outcome,
  mismatches: flagged ? (['indirect-tax-registration'] as const) : [],
  tax: { registered: tax, registeredFrom: null },
});

describe('registerTaxAnswerOf', () => {
  it('takes what the register said, and reads an old check through its flag', () => {
    expect(registerTaxAnswerOf(row(false), true)).toBe(false);
    expect(registerTaxAnswerOf(row(null, true), true)).toBe(false);
    expect(registerTaxAnswerOf(row(null, true), false)).toBe(true);
    expect(registerTaxAnswerOf(row(null), true)).toBeNull();
    expect(registerTaxAnswerOf(row(null, true), null)).toBeNull();
    expect(registerTaxAnswerOf(row(true, false, 'unavailable'), true)).toBeNull();
    expect(registerTaxAnswerOf(null, true)).toBeNull();
  });
});

describe('holdsApproval', () => {
  const base = { registered: true, standing: null, differedAtSubmission: false, check: null };

  it.each([
    ['nothing known', base, false],
    ['no answer to compare', { ...base, registered: null, check: row(false) }, false],
    ['the register agrees', { ...base, check: row(true), differedAtSubmission: true }, false],
    ['the register differs', { ...base, check: row(false) }, true],
    ['only the submission differed', { ...base, differedAtSubmission: true }, true],
    [
      'the register does not answer now',
      { ...base, check: row(null, false, 'unavailable') },
      false,
    ],
    [
      'it differed, then did not answer',
      { ...base, check: row(null), standing: check(check(fresh, false, 0), null, 1) },
      true,
    ],
    [
      'an admin confirmed',
      {
        ...base,
        check: row(false),
        differedAtSubmission: true,
        standing: standingAfterConfirmation(fresh, false, T0),
      },
      false,
    ],
    [
      'an admin confirmed while the register was silent, and it says the opposite now',
      { ...base, check: row(false), standing: standingAfterConfirmation(fresh, null, T0) },
      true,
    ],
    [
      'the same, with the difference stored by the check',
      {
        ...base,
        check: row(null),
        standing: check(standingAfterConfirmation(fresh, null, T0), false, 1),
      },
      true,
    ],
  ])('%s', (_name, input, held) => {
    expect(holdsApproval(input)).toBe(held);
  });
});
