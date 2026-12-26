import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { SignInProviderName } from './sign-in-providers';

/** The person a confirm ticket stands for, proved by a verified credential. */
export interface OneTapTicket {
  readonly provider: SignInProviderName;
  readonly subject: string;
  /** The address the provider verified, as it wrote it. */
  readonly email: string;
  readonly expiresAt: Temporal.Instant;
}

/**
 * `identity.one_tap_tokens` (Google One Tap): the used nonces, and the confirm tickets of people who
 * have no account yet. Every method runs in the caller's open unit. Only hashes are passed in,
 * never a nonce, a ticket or a credential.
 */
export interface OneTapTokenRepository {
  /**
   * Marks a verified nonce as used until `keptUntil`. False when it already was; a concurrent unit
   * with the same nonce waits for the other's end, so exactly one gets true.
   */
  useNonce(
    market: MarketContext,
    provider: SignInProviderName,
    nonceHash: Uint8Array,
    keptUntil: Temporal.Instant,
    now: Temporal.Instant,
  ): Promise<boolean>;

  addTicket(
    market: MarketContext,
    ticketHash: Uint8Array,
    ticket: OneTapTicket,
    now: Temporal.Instant,
  ): Promise<void>;

  /** The ticket of this hash that has not expired at `now`, or null. */
  findTicket(
    market: MarketContext,
    ticketHash: Uint8Array,
    now: Temporal.Instant,
  ): Promise<OneTapTicket | null>;

  /** Deletes a ticket, which is its single use. True when this call deleted it. */
  dropTicket(market: MarketContext, ticketHash: Uint8Array): Promise<boolean>;

  /** Deletes the rows whose time ended before `before` (the hourly purge). */
  purgeExpired(market: MarketContext, before: Temporal.Instant): Promise<number>;
}

/** Nest token of the {@link OneTapTokenRepository}. */
export const ONE_TAP_TOKEN_REPOSITORY = Symbol('ONE_TAP_TOKEN_REPOSITORY');
