import { parseMarketId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  newCodeAllowed,
  passwordWindowLeft,
  requestSellerSignUp,
  signUpCookieSeconds,
  type SellerSignUpCodePolicy,
} from './seller-sign-up-request';

const NOW = Temporal.Instant.from('2026-12-26T01:00:00Z');

describe.each([
  ['AU', 30],
  ['ZZ', 20],
])('a seller sign-up request in market %s', (code, passwordWindowMinutes) => {
  const marketId = parseMarketId(code);
  if (!marketId.ok) throw new Error('bad market');
  const policy: SellerSignUpCodePolicy = {
    challenge: { maxAttempts: 5, lifetimeSeconds: 300 },
    resendSeconds: 45,
    passwordWindowMinutes,
    failedThrottle: { limit: 10, windowMinutes: 1440, blockMinutes: 1440 },
    hourlyCap: 100,
  };
  const request = requestSellerSignUp({
    id: '0199aaaa-0000-7000-8000-000000000001' as Id<'SellerSignUpRequest'>,
    marketId: marketId.value,
    emailTyped: 'Owner@Example.com',
    emailNormalized: 'owner@example.com',
    displayName: 'Amina',
    policy,
    now: NOW,
  });

  it('starts unmailed and unverified, and ends with its code', () => {
    expect(request).toMatchObject({
      attempts: 0,
      mailed: false,
      verifiedAt: null,
      completedAt: null,
      createdAt: NOW,
      expiresAt: NOW.add({ seconds: 300 }),
    });
  });

  it('allows a new code until the password window after the last code', () => {
    const end = request.expiresAt.add({ minutes: passwordWindowMinutes });
    expect(newCodeAllowed(request, policy, NOW)).toBe(true);
    expect(newCodeAllowed(request, policy, end.subtract({ seconds: 1 }))).toBe(true);
    expect(newCodeAllowed(request, policy, end)).toBe(false);
    expect(newCodeAllowed({ ...request, verifiedAt: NOW }, policy, NOW)).toBe(false);
  });

  it('counts the password window from the right code, once', () => {
    const verified = { ...request, verifiedAt: NOW };
    const end = NOW.add({ minutes: passwordWindowMinutes });
    expect(passwordWindowLeft(request, policy, NOW)).toBeNull();
    expect(passwordWindowLeft(verified, policy, NOW)).toBe(passwordWindowMinutes * 60);
    expect(passwordWindowLeft(verified, policy, end.subtract({ seconds: 1 }))).toBe(1);
    expect(passwordWindowLeft(verified, policy, end)).toBeNull();
    expect(passwordWindowLeft({ ...verified, completedAt: NOW }, policy, NOW)).toBeNull();
  });

  it('keeps the cookie for a code and the password window after it', () => {
    expect(signUpCookieSeconds(policy)).toBe(300 + passwordWindowMinutes * 60);
  });
});
