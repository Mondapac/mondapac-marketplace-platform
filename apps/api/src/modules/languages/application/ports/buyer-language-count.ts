import type { MarketContext } from '@mondapac/shared-kernel';

/**
 * How many active buyers of the Market keep a language on their profile (the Turn off impact
 * line). Null when the owner (identity) is not bound or the count failed: the dialog then says the
 * number is unknown; Turn off never waits for it. Called outside any unit.
 */
export interface BuyerLanguageCounter {
  count(market: MarketContext, language: string): Promise<number | null>;
}

export const BUYER_LANGUAGE_COUNTER = Symbol('BUYER_LANGUAGE_COUNTER');
