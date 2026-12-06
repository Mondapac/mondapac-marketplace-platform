import type { MarketContext } from '@mondapac/shared-kernel';

/**
 * How many buyers of a Market keep a language on their profile (language module build phase 10;
 * design 5.3): the impact line of Turn off ("N buyers will see English"). The owner of customer
 * accounts (identity) answers a count only, never an id or an address; the asking use case
 * (languages) checks the caller's access. Each call runs its own read-only unit of the owner.
 */
export interface BuyerLanguageCountSource {
  count(market: MarketContext, language: string): Promise<number>;
}

/**
 * Where the owner is bound at start (`LanguagesGateBindingModule`). Until it is bound, or when it
 * fails, the impact is unknown and the dialog says so (Turn off itself never waits for it).
 */
export interface BuyerLanguageCountRegistry {
  bind(source: BuyerLanguageCountSource): void;
}

export const BUYER_LANGUAGE_COUNT = Symbol('BUYER_LANGUAGE_COUNT');
