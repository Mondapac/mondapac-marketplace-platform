import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';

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

/** The Market's mail sender (the one identity's mail uses), read from its configuration. */
export interface SellerMailPolicy {
  sender(market: MarketContext): { readonly address: string; readonly name: string };
}

export const SELLER_MAIL_POLICY = Symbol('SELLERS_SELLER_MAIL_POLICY');
