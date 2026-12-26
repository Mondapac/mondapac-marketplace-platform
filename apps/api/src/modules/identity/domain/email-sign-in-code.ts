import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketId } from '@mondapac/shared-kernel';
import type { ChallengePolicy } from './sign-in-challenge';
import type { ThrottleRule } from './throttle';

/**
 * The email-code policy of a Market (buyer sign-in redesign, phase 1; design v3 section 8): the
 * code's lifetime and attempts are the Market's challenge policy (`identity.challenges`, 300
 * seconds and 5), so the storefront, the mail and the server name one number. The rest comes from
 * `identity.emailCode`:
 *
 * - `resendSeconds`: the shortest gap between two codes for one address (45).
 * - `signUpWindowMinutes`: how long a correct code for an address without an account stays good
 *   for the "Welcome" step that creates the account (30).
 * - `failedThrottle`: wrong codes per address across codes (10 in 24 hours, then a 24-hour lock).
 * - `hourlyCap`: codes mailed per Market per hour, all addresses together (the global cap against
 *   mail bombing through many origins); above it no code is mailed and the admins are told.
 * - `popupSharePercent`: the part of `hourlyCap` that codes asked for in the sign-up popup may use
 *   (40), so the popup can never use up the codes that log-in and checkout need.
 */
export interface EmailCodePolicy {
  readonly challenge: ChallengePolicy;
  readonly resendSeconds: number;
  readonly signUpWindowMinutes: number;
  readonly failedThrottle: ThrottleRule;
  readonly hourlyCap: number;
  readonly popupSharePercent: number;
}

/**
 * Where on the buyer site a code was asked for (guest sign-up PR 0.1): a closed list. The browser
 * says it, so it can be false: it only separates the honest load of the popup from the rest, and
 * never loosens a limit. It is neither stored nor put in an event.
 */
export const EMAIL_CODE_SOURCES = ['popup', 'cart', 'checkout', 'follow', 'other'] as const;
export type EmailCodeSource = (typeof EMAIL_CODE_SOURCES)[number];

export const isEmailCodeSource = (value: unknown): value is EmailCodeSource =>
  (EMAIL_CODE_SOURCES as readonly unknown[]).includes(value);

/** The codes an hour the sign-up popup may use: whole codes, rounded down. */
export const popupHourlyCap = (policy: EmailCodePolicy): number =>
  Math.floor((policy.hourlyCap * policy.popupSharePercent) / 100);

/** How full an hourly cap is when the admins are told: half, 80%, or a first refused request. */
export const CODE_CAP_LEVELS = ['half', 'most', 'reached'] as const;
export type CodeCapLevel = (typeof CODE_CAP_LEVELS)[number];

/** The level the counter arrives at with this attempt; null at every other number. */
export function codeCapLevelAt(attempts: number, limit: number): CodeCapLevel | null {
  if (attempts === limit + 1) return 'reached';
  if (attempts === Math.ceil((limit * 80) / 100)) return 'most';
  if (attempts === Math.ceil(limit / 2)) return 'half';
  return null;
}

/** The code is six decimal digits (design v3 section 3). */
export const EMAIL_CODE_DIGITS = 6;
const CODE_PATTERN = /^[0-9]{6}$/;

/** A presented code, without spaces or dashes a person may paste with it; null when malformed. */
export function parseEmailCode(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 32) return null;
  const compact = raw.replace(/[\s-]/g, '');
  return CODE_PATTERN.test(compact) ? compact : null;
}

/**
 * One sign-in code request (identity, buyer sign-in phase 1): the state between "Continue" with
 * an email and a customer session. It is never a credential and never an actor; it holds no
 * account id, so the request that creates it never reads whether the address has an account
 * (membership is told only after a correct code). One row per address and Market: a new request
 * replaces the older one, so a new code voids the old (design v3 section 8).
 *
 * The browser that asked holds a random token in a `__Host-` cookie; only its SHA-256 is stored,
 * so the code works only in that browser. The code itself is minted by the mail handler, after
 * the answer went out, and only its keyed hash is stored (`codeHash`, null until mailed). Not
 * versioned: it changes only by single guarded statements (an attempt reserved before the code is
 * checked, the verification, the completion), like the sign-in challenge (M1, HF1).
 */
export interface EmailSignInCode {
  readonly id: Id<'EmailSignInCode'>;
  readonly marketId: MarketId;
  /** As typed, for the mail only. */
  readonly emailTyped: string;
  readonly emailNormalized: string;
  /** Reserved checks so far. */
  readonly attempts: number;
  /** Whether the code was minted and mailed (its hash stored). */
  readonly mailed: boolean;
  readonly expiresAt: Temporal.Instant;
  /** Set by the correct code; the request cannot take another code after it. */
  readonly verifiedAt: Temporal.Instant | null;
  /** Set when the verified request opened a session (sign-in or sign-up). */
  readonly completedAt: Temporal.Instant | null;
  readonly createdAt: Temporal.Instant;
}

/** A new request: no attempt, not mailed, an expiry `challenge.lifetimeSeconds` from now. */
export function requestEmailSignInCode(input: {
  readonly id: Id<'EmailSignInCode'>;
  readonly marketId: MarketId;
  readonly emailTyped: string;
  readonly emailNormalized: string;
  readonly policy: EmailCodePolicy;
  readonly now: Temporal.Instant;
}): EmailSignInCode {
  const { policy, now } = input;
  return Object.freeze({
    id: input.id,
    marketId: input.marketId,
    emailTyped: input.emailTyped,
    emailNormalized: input.emailNormalized,
    attempts: 0,
    mailed: false,
    expiresAt: now.add({ seconds: policy.challenge.lifetimeSeconds }),
    verifiedAt: null,
    completedAt: null,
    createdAt: now,
  });
}

/** What a presented code meets, before its check (the order of the answers the storefront shows). */
export type EmailCodeState = 'open' | 'expired' | 'attempts-exhausted' | 'verified' | 'completed';

export function emailCodeStateAt(
  code: Pick<EmailSignInCode, 'attempts' | 'expiresAt' | 'verifiedAt' | 'completedAt'>,
  policy: Pick<EmailCodePolicy, 'challenge'>,
  now: Temporal.Instant,
): EmailCodeState {
  if (code.completedAt !== null) return 'completed';
  if (code.verifiedAt !== null) return 'verified';
  if (Temporal.Instant.compare(now, code.expiresAt) >= 0) return 'expired';
  if (code.attempts >= policy.challenge.maxAttempts) return 'attempts-exhausted';
  return 'open';
}

/** Whether a new code for this address may go now (the resend gap, design v3 section 8). */
export function resendAllowed(
  latest: Pick<EmailSignInCode, 'createdAt'> | null,
  policy: Pick<EmailCodePolicy, 'resendSeconds'>,
  now: Temporal.Instant,
): boolean {
  if (latest === null) return true;
  return (
    Temporal.Instant.compare(now, latest.createdAt.add({ seconds: policy.resendSeconds })) >= 0
  );
}

/** The end of the "Welcome" step of a verified request for an address without an account. */
export function signUpWindowEnd(
  code: EmailSignInCode,
  policy: EmailCodePolicy,
): Temporal.Instant | null {
  return code.verifiedAt === null
    ? null
    : code.verifiedAt.add({ minutes: policy.signUpWindowMinutes });
}
