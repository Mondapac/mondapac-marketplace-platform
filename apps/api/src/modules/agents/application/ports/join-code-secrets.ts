import type { MarketContext } from '@mondapac/shared-kernel';

/**
 * The secrets of join codes (ADR-0045 decision 3; data design 1): new codes from a strong random
 * source, and the HMACs of a code and of an email under one key of the key ring. The Market id is
 * bound inside every HMAC input, so a value never matches across Markets. Keys rotate by version;
 * a lookup tries every key that is set, a new row uses the current one.
 */
export interface JoinCodeSecrets {
  /** A new code: 12 characters of the join code alphabet (60 random bits). */
  newCode(): string;
  /** The id (`k<version>`) of the key new rows use, or null when no key is set. */
  currentKeyId(): string | null;
  /** Every key id that is set, the current first. */
  keyIds(): readonly string[];
  /** HMAC-SHA256 (32 bytes) of a canonical code, or null when the key is not set. */
  codeHmac(keyId: string, market: MarketContext, canonicalCode: string): Uint8Array | null;
  /** HMAC-SHA256 (32 bytes) of a normalised email, or null when the key is not set. */
  emailHmac(keyId: string, market: MarketContext, normalisedEmail: string): Uint8Array | null;
  /**
   * Whether a canonical code's HMAC under `keyId` equals `stored`, compared in constant time
   * (ADR-0045 decision 3). False when the key is not set.
   */
  codeMatches(
    keyId: string,
    market: MarketContext,
    canonicalCode: string,
    stored: Uint8Array,
  ): boolean;
  /** Whether a normalised email's HMAC under `keyId` equals `stored`, in constant time. */
  emailMatches(
    keyId: string,
    market: MarketContext,
    normalisedEmail: string,
    stored: Uint8Array,
  ): boolean;
  /**
   * HMAC-SHA256 (32 bytes) of a business identifier (scheme and normalised value, Market bound),
   * to find duplicates without opening the sealed value; null when the key is not set.
   */
  identifierHmac(
    keyId: string,
    market: MarketContext,
    scheme: string,
    normalisedValue: string,
  ): Uint8Array | null;
}

/** Nest token of the {@link JoinCodeSecrets}. */
export const JOIN_CODE_SECRETS = Symbol('JOIN_CODE_SECRETS');
