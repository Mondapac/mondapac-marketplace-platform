import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketId } from '@mondapac/shared-kernel';
import type { ChallengePolicy } from './sign-in-challenge';
import type { ThrottleRule } from './throttle';

/**
 * The code policy of seller sign-up in a Market (ADR-0071 decision 6): the code's lifetime and
 * attempts are the Market's challenge policy (`identity.challenges`, 300 seconds and 5). The rest
 * comes from `identity.sellerSignUpCode`, apart from the buyers' `identity.emailCode`:
 *
 * - `resendSeconds`: the shortest gap between two codes for one address (45).
 * - `passwordWindowMinutes`: how long a correct code stays good for setting the password (30).
 * - `failedThrottle`: wrong codes per address across codes (10 in 24 hours, then a 24-hour lock).
 * - `hourlyCap`: seller sign-up codes mailed per Market per hour, all addresses together.
 */
export interface SellerSignUpCodePolicy {
  readonly challenge: ChallengePolicy;
  readonly resendSeconds: number;
  readonly passwordWindowMinutes: number;
  readonly failedThrottle: ThrottleRule;
  readonly hourlyCap: number;
}

/**
 * One request to sign up as a seller (ADR-0071 decision 6): what a name and an email typed on the
 * public page create in place of an account. One row per address and Market: a new request
 * replaces the older one. It holds no account id, and nothing that creates it reads whether the
 * address has an account; that is told only after a correct code.
 *
 * It is first held by a reference, which travels in the URL fragment to the seller panel and works
 * once. The panel swaps it for a cookie; from then on only that browser finds the request, so a
 * code works only there. Of the reference, the cookie and the code only hashes are stored. Not
 * versioned: it changes only by single guarded statements, like the sign-in code request.
 */
export interface SellerSignUpRequest {
  readonly id: Id<'SellerSignUpRequest'>;
  readonly marketId: MarketId;
  /** As typed, for the mail and the account. */
  readonly emailTyped: string;
  readonly emailNormalized: string;
  readonly displayName: string;
  /** Reserved checks so far. */
  readonly attempts: number;
  /** Whether the code was minted and mailed (its hash stored). */
  readonly mailed: boolean;
  /** The end of the code, and of a reference that was not opened. */
  readonly expiresAt: Temporal.Instant;
  /** Set by the correct code; the request cannot take another code after it. */
  readonly verifiedAt: Temporal.Instant | null;
  /** Set when the request was used: the account made or claimed, or the address found taken. */
  readonly completedAt: Temporal.Instant | null;
  readonly createdAt: Temporal.Instant;
}

/** A new request: no attempt, not mailed, an expiry `challenge.lifetimeSeconds` from now. */
export function requestSellerSignUp(input: {
  readonly id: Id<'SellerSignUpRequest'>;
  readonly marketId: MarketId;
  readonly emailTyped: string;
  readonly emailNormalized: string;
  readonly displayName: string;
  readonly policy: SellerSignUpCodePolicy;
  readonly now: Temporal.Instant;
}): SellerSignUpRequest {
  const { policy, now } = input;
  return Object.freeze({
    id: input.id,
    marketId: input.marketId,
    emailTyped: input.emailTyped,
    emailNormalized: input.emailNormalized,
    displayName: input.displayName,
    attempts: 0,
    mailed: false,
    expiresAt: now.add({ seconds: policy.challenge.lifetimeSeconds }),
    verifiedAt: null,
    completedAt: null,
    createdAt: now,
  });
}

/**
 * Whether the browser that opened this request may still ask for a new code: not after a correct
 * code, and at most `passwordWindowMinutes` after the last code ended.
 */
export function newCodeAllowed(
  request: SellerSignUpRequest,
  policy: SellerSignUpCodePolicy,
  now: Temporal.Instant,
): boolean {
  if (request.verifiedAt !== null || request.completedAt !== null) return false;
  const end = request.expiresAt.add({ minutes: policy.passwordWindowMinutes });
  return Temporal.Instant.compare(now, end) < 0;
}

/**
 * Seconds left to set the password; null when the request is not verified, was used, or its window
 * has ended.
 */
export function passwordWindowLeft(
  request: SellerSignUpRequest,
  policy: SellerSignUpCodePolicy,
  now: Temporal.Instant,
): number | null {
  if (request.verifiedAt === null || request.completedAt !== null) return null;
  const end = request.verifiedAt.add({ minutes: policy.passwordWindowMinutes });
  if (Temporal.Instant.compare(now, end) >= 0) return null;
  return Math.max(1, Math.floor(now.until(end).total({ unit: 'seconds' })));
}

/** The panel's cookie lives as long as a code plus the password window that may follow it. */
export const signUpCookieSeconds = (policy: SellerSignUpCodePolicy): number =>
  policy.challenge.lifetimeSeconds + policy.passwordWindowMinutes * 60;
