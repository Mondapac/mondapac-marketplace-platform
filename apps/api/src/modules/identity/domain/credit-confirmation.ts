import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketId } from '@mondapac/shared-kernel';
import type { EmailCodePolicy } from './email-sign-in-code';
import { proofIsFresh } from './step-up';

/**
 * The step-up action of a buyer who spends store credit (marketing 3.1e; registered by `wallet`,
 * audience `customer`). Its proof is an emailed code, never a two-step code: buyers have no
 * two-step sign-in, and an account made with a code or Google has no password to ask for.
 */
export const CREDIT_SPEND_ACTION = 'wallet.credit.spend';

/**
 * The confirmation policy of a Market (`identity.creditConfirmation` with `identity.emailCode`):
 *
 * - `code`: the sign-in code's lifetime, attempts, resend gap, wrong-code lock and hourly cap.
 * - `lifetimeMinutes`: how long a confirmation lasts in its session (24 hours at most).
 * - `freshMinutes`: the age a confirmation may have when the credit is above the Market's limit.
 * - `lockHours`: how long credit cannot be spent after the buyer's sign-in details changed.
 */
export interface CreditConfirmationPolicy {
  readonly code: EmailCodePolicy;
  readonly lifetimeMinutes: number;
  readonly freshMinutes: number;
  readonly lockHours: number;
}

/**
 * One request for a confirmation code: at most one per session, a new one replaces the older. It
 * is bound to the session and the account that asked, holds no address, and never signs anyone in.
 * The code is minted by the mail handler; only its keyed hash is stored (`mailed`).
 */
export interface CreditConfirmationCode {
  readonly id: Id<'CreditConfirmationCode'>;
  readonly marketId: MarketId;
  readonly accountId: Id<'Account'>;
  readonly sessionId: Id<'Session'>;
  /** Reserved checks so far. */
  readonly attempts: number;
  readonly mailed: boolean;
  readonly expiresAt: Temporal.Instant;
  readonly createdAt: Temporal.Instant;
}

export function requestCreditConfirmationCode(input: {
  readonly id: Id<'CreditConfirmationCode'>;
  readonly marketId: MarketId;
  readonly accountId: Id<'Account'>;
  readonly sessionId: Id<'Session'>;
  readonly policy: CreditConfirmationPolicy;
  readonly now: Temporal.Instant;
}): CreditConfirmationCode {
  const { id, marketId, accountId, sessionId, policy, now } = input;
  return Object.freeze({
    id,
    marketId,
    accountId,
    sessionId,
    attempts: 0,
    mailed: false,
    expiresAt: now.add({ seconds: policy.code.challenge.lifetimeSeconds }),
    createdAt: now,
  });
}

/** Seconds until another code may be asked for in this session; 0 when one may go now. */
export function resendWaitSeconds(
  latest: CreditConfirmationCode | null,
  policy: CreditConfirmationPolicy,
  now: Temporal.Instant,
): number {
  if (latest === null) return 0;
  const from = latest.createdAt.add({ seconds: policy.code.resendSeconds });
  return Math.max(0, Math.ceil(now.until(from).total({ unit: 'seconds' })));
}

/** Until when credit is locked after a change of sign-in details, or null when it is not. */
export function creditLockedUntil(
  signInChangedAt: Temporal.Instant | null,
  policy: CreditConfirmationPolicy,
  now: Temporal.Instant,
): Temporal.Instant | null {
  if (signInChangedAt === null) return null;
  const until = signInChangedAt.add({ hours: policy.lockHours });
  return Temporal.Instant.compare(now, until) < 0 ? until : null;
}

export type CreditSpendVerdict =
  | { readonly code: 'allowed' }
  | { readonly code: 'confirmation-required' }
  | { readonly code: 'locked'; readonly until: Temporal.Instant };

/** Whether this session may spend credit now. The lock comes first: no code opens it. */
export function creditSpendVerdict(input: {
  readonly signInChangedAt: Temporal.Instant | null;
  /** When this session was last confirmed, or null. */
  readonly confirmedAt: Temporal.Instant | null;
  readonly aboveLimit: boolean;
  readonly policy: CreditConfirmationPolicy;
  readonly now: Temporal.Instant;
}): CreditSpendVerdict {
  const { signInChangedAt, confirmedAt, aboveLimit, policy, now } = input;
  const until = creditLockedUntil(signInChangedAt, policy, now);
  if (until !== null) return { code: 'locked', until };
  const minutes = aboveLimit ? policy.freshMinutes : policy.lifetimeMinutes;
  return confirmedAt !== null && proofIsFresh(confirmedAt, now, minutes)
    ? { code: 'allowed' }
    : { code: 'confirmation-required' };
}
