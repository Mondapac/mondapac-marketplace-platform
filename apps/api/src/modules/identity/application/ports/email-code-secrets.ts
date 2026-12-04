import type { Id, MarketContext } from '@mondapac/shared-kernel';

/** A freshly minted code: the six digits for the mail and the keyed hash to store. */
export interface MintedEmailCode {
  readonly code: string;
  readonly codeHash: Uint8Array;
}

/** The requesting browser's token (for its cookie only) and the SHA-256 to store. */
export interface IssuedBrowserToken {
  readonly token: string;
  readonly tokenHash: Uint8Array;
}

/**
 * The secrets of a sign-in code request (buyer sign-in phase 1):
 *
 * - the code: six random decimal digits from a cryptographic source, stored only as an
 *   HMAC-SHA-256 under a server secret bound to the Market and the request, so a copy of the
 *   table alone cannot test the million candidates offline;
 * - the browser token: 32 random bytes in a `__Host-` cookie of the browser that asked, stored
 *   only as its SHA-256, so the code works only in that browser.
 *
 * Neither is ever logged.
 */
export interface EmailCodes {
  mint(market: MarketContext, id: Id<'EmailSignInCode'>): MintedEmailCode;
  hashOf(market: MarketContext, id: Id<'EmailSignInCode'>, code: string): Uint8Array;
  issueBrowserToken(): IssuedBrowserToken;
  /** Null for a value that is not a browser token (never looked up). */
  browserTokenHashOf(token: string): Uint8Array | null;
}

/** Nest token of {@link EmailCodes}. */
export const EMAIL_CODES = Symbol('EMAIL_CODES');
