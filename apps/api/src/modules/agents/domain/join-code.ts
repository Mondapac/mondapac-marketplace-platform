import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';

/**
 * Join codes (ADR-0045 decision 3; data design 2.1). A code is 12 characters of Crockford's
 * base 32 (60 random bits), shown as `XXXX-XXXX-XXXX` once to the issuing admin and never again.
 * Only its HMAC is stored. Reading a typed code forgives case, dashes and spaces, and the letters
 * Crockford maps to digits (O to 0, I and L to 1).
 */
export const JOIN_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const JOIN_CODE_LENGTH = 12;
/** Wrong codes a row takes before it is dead (ADR-0045 decision 3). */
export const JOIN_CODE_MAX_ATTEMPTS = 5;

/** The 12 characters of a code in groups of four: `XXXX-XXXX-XXXX`. */
export function formatJoinCode(canonical: string): string {
  if (!isCanonicalJoinCode(canonical)) throw new RangeError('formatJoinCode: not a join code');
  return `${canonical.slice(0, 4)}-${canonical.slice(4, 8)}-${canonical.slice(8, 12)}`;
}

/** Whether `value` is 12 characters of the alphabet, as stored and hashed. */
export function isCanonicalJoinCode(value: string): boolean {
  return (
    value.length === JOIN_CODE_LENGTH && [...value].every((c) => JOIN_CODE_ALPHABET.includes(c))
  );
}

/**
 * The canonical 12 characters of a typed code, or null when it cannot be one. At most 32
 * characters are read, so a long input costs nothing.
 */
export function parseJoinCode(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 32) return null;
  const canonical = raw
    .toUpperCase()
    .replace(/[\s-]/gu, '')
    .replace(/O/gu, '0')
    .replace(/[IL]/gu, '1');
  return isCanonicalJoinCode(canonical) ? canonical : null;
}

/** A join code row as the agents module reads it (data design 2.1). */
export interface JoinCodeRecord {
  readonly codeId: Id<'JoinCode'>;
  readonly invitationId: Id<'Invitation'>;
  readonly codeHmac: Uint8Array;
  readonly emailHmac: Uint8Array;
  readonly hmacKeyId: string;
  readonly startingRateBps: number | null;
  readonly issuedBy: Id<'Account'>;
  readonly issuedAt: Temporal.Instant;
  readonly expiresAt: Temporal.Instant;
  readonly failedAttempts: number;
  readonly reservedUntil: Temporal.Instant | null;
  readonly reservedAccountId: Id<'Account'> | null;
  readonly redeemedAt: Temporal.Instant | null;
  readonly redeemedAccountId: Id<'Account'> | null;
  readonly closedAt: Temporal.Instant | null;
  readonly revokedAt: Temporal.Instant | null;
  readonly revokedBy: Id<'Account'> | null;
}

/**
 * Where a code stands at `now`: `redeemed`, `revoked` or `closed` once its row is closed;
 * otherwise `dead` after 5 wrong codes, `expired` at or past its expiry, `reserved` while a join
 * holds it, else `open`.
 */
export type JoinCodeStatus =
  'open' | 'reserved' | 'expired' | 'dead' | 'redeemed' | 'revoked' | 'closed';

export function joinCodeStatusAt(code: JoinCodeRecord, now: Temporal.Instant): JoinCodeStatus {
  if (code.redeemedAt !== null) return 'redeemed';
  if (code.revokedAt !== null) return 'revoked';
  if (code.closedAt !== null) return 'closed';
  if (code.failedAttempts >= JOIN_CODE_MAX_ATTEMPTS) return 'dead';
  if (Temporal.Instant.compare(now, code.expiresAt) >= 0) return 'expired';
  if (code.reservedUntil !== null && Temporal.Instant.compare(now, code.reservedUntil) < 0) {
    return 'reserved';
  }
  return 'open';
}
