/**
 * The paid requests that are counted apart: a buyer's searches and the pin, a seller's searches, and for
 * each the dearer answer that may be stored.
 */
export const ADDRESS_ASKS = ['buyer-search', 'buyer-keep', 'seller-search', 'seller-keep'] as const;
export type AddressAsk = (typeof ADDRESS_ASKS)[number];

export interface AddressSearchLimits {
  /**
   * Counts one paid request of `who` (an account, or a client address): null when it may go out,
   * otherwise the seconds to wait.
   */
  take(ask: AddressAsk, who: string): number | null;
}

export const ADDRESS_SEARCH_LIMITS = Symbol('ADDRESS_SEARCH_LIMITS');
