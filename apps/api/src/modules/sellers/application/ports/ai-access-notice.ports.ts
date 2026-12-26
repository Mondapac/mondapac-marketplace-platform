import type { CallContext, Id, MarketContext, Temporal } from '@mondapac/shared-kernel';

/**
 * Where the seller's AI switch-on mail goes: the Owner's sign-in address through `identity`'s
 * contact point (request R-4). Personal data: used for one send and never logged, stored or put
 * in an event. `null` when there is none to use (unknown, disabled, not verified, all alike). A
 * refusal or a fault throws, so the delivery is retried.
 */
export interface SellerOwnerContact {
  emailOf(context: CallContext, sellerId: Id<'Seller'>): Promise<string | null>;
}

export const SELLER_OWNER_CONTACT = Symbol('SELLERS_SELLER_OWNER_CONTACT');

/** The Market's mail settings (the ones identity's mail uses), read from its configuration. */
export interface SellerMailPolicy {
  sender(market: MarketContext): { readonly address: string; readonly name: string };
  /** The seller panel's sign-in page, for a mail's button; null when the Market has none. */
  signInPage(market: MarketContext): string | null;
  /** An instant written out for a seller mail (always English), in the zone given (ADR-0005). */
  dateTime(market: MarketContext, instant: Temporal.Instant, timeZone: string): string;
  /** The day of an instant with its weekday and the zone's name, as `dateTime`. */
  day(market: MarketContext, instant: Temporal.Instant, timeZone: string): string;
}

export const SELLER_MAIL_POLICY = Symbol('SELLERS_SELLER_MAIL_POLICY');
