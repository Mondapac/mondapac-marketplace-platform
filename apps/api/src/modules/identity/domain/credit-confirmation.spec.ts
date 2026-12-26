import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import {
  creditLockedUntil,
  creditSpendVerdict,
  requestCreditConfirmationCode,
  resendWaitSeconds,
  type CreditConfirmationPolicy,
} from './credit-confirmation';

const NOW = Temporal.Instant.from('2026-12-25T10:00:00Z');
const POLICY: CreditConfirmationPolicy = {
  code: {
    challenge: { lifetimeSeconds: 300, maxAttempts: 5 },
    resendSeconds: 45,
    signUpWindowMinutes: 15,
    failedThrottle: { limit: 10, windowMinutes: 1440, blockMinutes: 1440 },
    hourlyCap: 1000,
    popupSharePercent: 40,
  },
  lifetimeMinutes: 1440,
  freshMinutes: 10,
  lockHours: 48,
};
const ago = (duration: { hours?: number; minutes?: number; seconds?: number }) =>
  NOW.subtract(duration);

describe('creditSpendVerdict', () => {
  const verdict = (input: {
    changed?: Temporal.Instant;
    confirmed?: Temporal.Instant;
    aboveLimit?: boolean;
  }) =>
    creditSpendVerdict({
      signInChangedAt: input.changed ?? null,
      confirmedAt: input.confirmed ?? null,
      aboveLimit: input.aboveLimit ?? false,
      policy: POLICY,
      now: NOW,
    });

  it('locks for exactly the lock hours after a change, whatever was confirmed', () => {
    const changed = ago({ hours: 47, minutes: 59 });
    expect(verdict({ changed, confirmed: NOW })).toEqual({
      code: 'locked',
      until: changed.add({ hours: 48 }),
    });
    expect(verdict({ changed: ago({ hours: 48 }), confirmed: NOW })).toEqual({ code: 'allowed' });
  });

  it('needs a confirmation of the last 24 hours up to the limit', () => {
    expect(verdict({}).code).toBe('confirmation-required');
    expect(verdict({ confirmed: ago({ hours: 23, minutes: 59 }) }).code).toBe('allowed');
    expect(verdict({ confirmed: ago({ hours: 24 }) }).code).toBe('confirmation-required');
  });

  it('needs a confirmation of the last 10 minutes above the limit', () => {
    const at = (duration: { minutes: number; seconds?: number }) =>
      verdict({ confirmed: ago(duration), aboveLimit: true }).code;
    expect(at({ minutes: 9, seconds: 59 })).toBe('allowed');
    expect(at({ minutes: 10 })).toBe('confirmation-required');
  });

  it('does not accept a confirmation from the future', () => {
    expect(verdict({ confirmed: NOW.add({ seconds: 1 }) }).code).toBe('confirmation-required');
  });
});

describe('creditLockedUntil', () => {
  it('is null for an account that never changed its sign-in details', () => {
    expect(creditLockedUntil(null, POLICY, NOW)).toBeNull();
  });
});

describe('a confirmation code request', () => {
  const code = requestCreditConfirmationCode({
    id: 'code' as Id<'CreditConfirmationCode'>,
    marketId: testMarketContext('AU', 'default').marketId,
    accountId: 'account' as Id<'Account'>,
    sessionId: 'session' as Id<'Session'>,
    policy: POLICY,
    now: NOW,
  });

  it('starts unmailed, unused and with the lifetime of a sign-in code', () => {
    expect(code).toMatchObject({ attempts: 0, mailed: false, createdAt: NOW });
    expect(code.expiresAt).toEqual(NOW.add({ seconds: 300 }));
  });

  it('may be replaced after the resend gap', () => {
    expect(resendWaitSeconds(null, POLICY, NOW)).toBe(0);
    expect(resendWaitSeconds(code, POLICY, NOW)).toBe(45);
    expect(resendWaitSeconds(code, POLICY, NOW.add({ milliseconds: 44_500 }))).toBe(1);
    expect(resendWaitSeconds(code, POLICY, NOW.add({ seconds: 45 }))).toBe(0);
  });
});
