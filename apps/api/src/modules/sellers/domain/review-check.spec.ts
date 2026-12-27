import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import type { RegisterSnapshot } from './business-file-revision';
import { registerCheckAfter, type RegisterCheck } from './register-check';
import {
  checklistCheckCode,
  checklistGuard,
  MANUAL_CHECK_MAX_AGE_DAYS,
  registerGuard,
  registerStandingOfPending,
  type ManualRegisterCheck,
} from './review-check';

// The register guard of an approval (sellers design 3.4; AC 31, 32; slice 7a-decide).

const SUBMITTED = Temporal.Instant.from('2026-10-10T10:00:00Z');
const NOW = SUBMITTED.add({ hours: 1 });
const REVIEWER = { kind: 'reviewer', accountId: 'a' as Id<'Account'> } as const;
const NONE: RegisterSnapshot = { outcome: 'not-performed', mismatches: [], checkedAt: null };

const check = (
  outcome: 'active' | 'not-found' | 'unavailable',
  at: Temporal.Instant,
): RegisterCheck => registerCheckAfter(null, outcome, [], at, REVIEWER, 1);
const manual = (
  observed: ManualRegisterCheck['observed'],
  recordedAt = NOW,
): ManualRegisterCheck => ({
  revisionId: 'r' as Id<'BusinessFileRevision'>,
  observed,
  recordedByAccountId: 'a' as Id<'Account'>,
  recordedAt,
});
// The two Market fixtures differ in their maximum result age (AU 30 days, ZZ 3).
describe.each([
  ['AU', 30],
  ['ZZ', 3],
] as const)('registerGuard in %s', (_code, maxAge) => {
  const guard = (input: Partial<Parameters<typeof registerGuard>[0]>) =>
    registerGuard({
      hasIdentifier: true,
      lookupMaxResultAgeDays: maxAge,
      snapshot: NONE,
      submittedAt: SUBMITTED,
      check: null,
      manual: null,
      now: NOW,
      ...input,
    });

  it('passes a revision without an identifier', () => {
    expect(guard({ hasIdentifier: false }).ok).toBe(true);
  });

  it('passes a fresh active result obtained after the submission, or the one the submission saw', () => {
    expect(guard({ check: check('active', SUBMITTED.add({ minutes: 5 })) }).ok).toBe(true);
    const before = SUBMITTED.subtract({ minutes: 5 });
    expect(
      guard({
        check: check('active', before),
        snapshot: { outcome: 'active', mismatches: [], checkedAt: before },
      }).ok,
    ).toBe(true);
  });

  it('asks for a manual check otherwise: no lookup, an older result, unavailable, aged', () => {
    const required = { ok: false, error: { code: 'review.manual-register-check-required' } };
    expect(guard({ lookupMaxResultAgeDays: null })).toEqual(required);
    expect(guard({ check: check('active', SUBMITTED.subtract({ minutes: 5 })) })).toEqual(required);
    expect(guard({ check: check('unavailable', NOW) })).toEqual(required);
    expect(
      guard({
        check: check('active', SUBMITTED.add({ minutes: 5 })),
        now: NOW.add({ hours: 24 * 31 }),
      }),
    ).toEqual(required);
    expect(guard({ lookupMaxResultAgeDays: null, manual: manual('active') }).ok).toBe(true);
  });

  it('refuses a negative, stored or read by hand, and a stored negative beats a manual active (AC 31)', () => {
    const negative = { ok: false, error: { code: 'review.register-negative' } };
    expect(guard({ manual: manual('cancelled') })).toEqual(negative);
    expect(guard({ check: check('not-found', NOW), manual: manual('active') })).toEqual(negative);
  });

  it('lets a manual active reading age out like a lookup result', () => {
    const required = { ok: false, error: { code: 'review.manual-register-check-required' } };
    const old = NOW.subtract({ hours: 24 * maxAge + 1 });
    expect(guard({ manual: manual('active', old) })).toEqual(required);
    const withoutLookup = NOW.subtract({ hours: 24 * MANUAL_CHECK_MAX_AGE_DAYS + 1 });
    expect(
      guard({ lookupMaxResultAgeDays: null, manual: manual('active', withoutLookup) }),
    ).toEqual(required);
  });
});

describe.each([
  ['AU', 30],
  ['ZZ', 3],
] as const)('registerStandingOfPending in %s', (_code, maxAge) => {
  const before = SUBMITTED.subtract({ minutes: 5 });
  const relied: RegisterSnapshot = { outcome: 'active', mismatches: [], checkedAt: before };
  const standing = (found: RegisterCheck | null, snapshot = NONE, now = NOW) =>
    registerStandingOfPending(found, { snapshot, submittedAt: SUBMITTED }, now, maxAge);

  it('is current for the result the submission was sent with and for a later one', () => {
    const current = { state: 'active', staleReason: null };
    expect(standing(check('active', before), relied)).toEqual(current);
    expect(standing(check('active', SUBMITTED.add({ minutes: 5 })))).toEqual(current);
  });

  it('is out of date for a result the submission did not rely on, and for an aged one', () => {
    expect(standing(check('active', before))).toEqual({
      state: 'stale',
      staleReason: 'draft-changed',
    });
    const aged = NOW.add({ hours: 24 * maxAge });
    expect(standing(check('active', before), relied, aged)).toEqual({
      state: 'stale',
      staleReason: 'aged',
    });
  });

  it('names every other state as it is', () => {
    expect(standing(null).state).toBe('not-performed');
    expect(standing(check('unavailable', before)).state).toBe('unavailable');
    expect(standing(check('not-found', before), relied).state).toBe('negative');
  });

  it('is active exactly when the approval guard passes without a manual check', () => {
    const checks = [
      null,
      check('active', before),
      check('active', NOW),
      check('unavailable', NOW),
      check('not-found', NOW),
    ];
    for (const found of checks) {
      for (const snapshot of [NONE, relied]) {
        for (const now of [NOW, NOW.add({ hours: 24 * maxAge + 1 })]) {
          const guard = registerGuard({
            hasIdentifier: true,
            lookupMaxResultAgeDays: maxAge,
            snapshot,
            submittedAt: SUBMITTED,
            check: found,
            manual: null,
            now,
          });
          expect(standing(found, snapshot, now).state === 'active').toBe(guard.ok);
        }
      }
    }
  });
});

describe('checklistGuard (business activities v2, phase 5)', () => {
  const item = (n: number) =>
    `01990000-0000-7000-8000-00000000c00${n}` as Id<'ActivityChecklistItem'>;

  it('passes when every required item is named (any case, any order) and with none required', () => {
    expect(checklistGuard([item(1), item(2)], [item(2), item(1)])).toEqual({
      ok: true,
      value: undefined,
    });
    expect(
      checklistGuard([item(1)], [item(1).toUpperCase() as Id<'ActivityChecklistItem'>]).ok,
    ).toBe(true);
    expect(checklistGuard([], []).ok).toBe(true);
  });

  it('names the missing items, and refuses an item that is not required as stale', () => {
    expect(checklistGuard([item(1), item(2)], [item(2)])).toEqual({
      ok: false,
      error: { code: 'review.checklist-incomplete', missing: [item(1)] },
    });
    expect(checklistGuard([item(1)], [item(1), item(3)])).toEqual({
      ok: false,
      error: { code: 'review.checklist-changed' },
    });
  });

  it('fits the check code pattern of review_checks', () => {
    expect(checklistCheckCode(item(1))).toMatch(/^[a-z0-9][a-z0-9-]{0,63}$/);
  });
});
