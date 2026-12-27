import { Temporal } from '@mondapac/shared-kernel';
import { businessRecheckOf } from './business-recheck';
import {
  registerCheckAfter,
  type RegisterCheck,
  type RegisterMismatch,
  type RegisterOutcome,
} from './register-check';

const NOW = Temporal.Instant.from('2026-12-27T00:00:00Z');
const daysAgo = (days: number) => NOW.subtract({ hours: 24 * days });

const answer = (
  outcome: RegisterOutcome,
  days: number,
  previous: RegisterCheck | null = null,
  mismatches: RegisterMismatch[] = [],
) =>
  registerCheckAfter(
    previous,
    outcome,
    mismatches,
    daysAgo(days),
    { kind: 'job', accountId: null },
    1,
  );

describe('businessRecheckOf', () => {
  it('counts an active answer for two rounds of the monthly check, to the very end', () => {
    expect(businessRecheckOf(answer('active', 0), NOW, 30)).toBe('done');
    expect(businessRecheckOf(answer('active', 60), NOW, 30)).toBe('done');
    const older = { ...answer('active', 60), checkedAt: daysAgo(60).subtract({ milliseconds: 1 }) };
    expect(businessRecheckOf(older, NOW, 30)).toBe('not-done');
    // A Market with a shorter round has a shorter window.
    expect(businessRecheckOf(answer('active', 15), NOW, 7)).toBe('not-done');
  });

  it('does not count an answer dated in the future, but forgives a small clock difference', () => {
    const at = (minutes: number) => ({ ...answer('active', 0), checkedAt: NOW.add({ minutes }) });
    expect(businessRecheckOf(at(5), NOW, 30)).toBe('done');
    expect(businessRecheckOf(at(6), NOW, 30)).toBe('not-done');
  });

  it('never lets a Market stretch the window past 60 days', () => {
    expect(businessRecheckOf(answer('active', 60), NOW, 365)).toBe('done');
    expect(businessRecheckOf(answer('active', 61), NOW, 365)).toBe('not-done');
  });

  it.each(['not-found', 'cancelled', 'unavailable'] as const)(
    'does not take a fresh "%s" as checked',
    (outcome) => expect(businessRecheckOf(answer(outcome, 0), NOW, 30)).toBe('not-done'),
  );

  it('keeps a negative that a register out of reach followed, until an active answer', () => {
    const negative = answer('cancelled', 3);
    expect(businessRecheckOf(answer('unavailable', 1, negative), NOW, 30)).toBe('not-done');
    expect(businessRecheckOf(answer('active', 1, negative), NOW, 30)).toBe('done');
  });

  it('says that a Market has no register, unless something is known against the number', () => {
    expect(businessRecheckOf(null, NOW, null)).toBe('no-register');
    expect(businessRecheckOf(answer('active', 1), NOW, null)).toBe('no-register');
    expect(businessRecheckOf(answer('cancelled', 900), NOW, null)).toBe('not-done');
    expect(businessRecheckOf(null, NOW, 30)).toBe('not-done');
  });

  it('leaves a different name or postcode to the person who approved the seller', () => {
    const differs = answer('active', 1, null, ['business-name', 'postcode']);
    expect(businessRecheckOf(differs, NOW, 30)).toBe('done');
  });
});
