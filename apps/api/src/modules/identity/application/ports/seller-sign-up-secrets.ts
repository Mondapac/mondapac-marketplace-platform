import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { IssuedBrowserToken, MintedEmailCode } from './email-code-secrets';

/** The reference of a request (for the URL fragment only) and the SHA-256 to store. */
export interface IssuedReference {
  readonly reference: string;
  readonly referenceHash: Uint8Array;
}

/**
 * The secrets of a seller sign-up request (ADR-0071 decision 6). None is ever logged, and none
 * opens anything a buyer's secret opens: the prefixes and the code's HMAC domain are its own.
 *
 * - the reference: 32 random bytes, stored only as their SHA-256, worth one swap for the cookie;
 * - the browser token: 32 random bytes in the panel's `__Host-` cookie, stored the same way;
 * - the code: six random digits, stored only as an HMAC-SHA-256 bound to the Market and request.
 */
export interface SellerSignUpSecrets {
  issueReference(): IssuedReference;
  /** Null for a value that is not a reference (never looked up). */
  referenceHashOf(reference: string): Uint8Array | null;
  issueBrowserToken(): IssuedBrowserToken;
  /** Null for a value that is not a browser token (never looked up). */
  browserTokenHashOf(token: string): Uint8Array | null;
  mint(market: MarketContext, id: Id<'SellerSignUpRequest'>): MintedEmailCode;
  hashOf(market: MarketContext, id: Id<'SellerSignUpRequest'>, code: string): Uint8Array;
}

/** Nest token of {@link SellerSignUpSecrets}. */
export const SELLER_SIGN_UP_SECRETS = Symbol('SELLER_SIGN_UP_SECRETS');
