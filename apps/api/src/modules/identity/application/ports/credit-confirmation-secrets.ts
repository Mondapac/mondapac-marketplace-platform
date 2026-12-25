import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { MintedEmailCode } from './email-code-secrets';

/**
 * The secrets of a credit confirmation code: six random digits, stored only as an HMAC-SHA-256
 * bound to the Market and the request. Its label is not the sign-in code's, so neither code can
 * ever stand for the other. Never logged.
 */
export interface CreditConfirmationCodes {
  mint(market: MarketContext, id: Id<'CreditConfirmationCode'>): MintedEmailCode;
  hashOf(market: MarketContext, id: Id<'CreditConfirmationCode'>, code: string): Uint8Array;
}

export const CREDIT_CONFIRMATION_CODES = Symbol('CREDIT_CONFIRMATION_CODES');
