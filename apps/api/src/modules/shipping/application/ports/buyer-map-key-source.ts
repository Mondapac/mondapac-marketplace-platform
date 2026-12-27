import type { MarketContext } from '@mondapac/shared-kernel';

/**
 * What the buyer site's street map runs on:
 * - `panel`: the public token and the style an admin saved;
 * - `server`: nothing was ever saved, so the site uses its own configuration, if it has one;
 * - `off`: the saved token was taken away or cannot be read. Never the site's configuration.
 */
export type BuyerMapKey =
  | { readonly state: 'panel'; readonly token: string; readonly style: string }
  | { readonly state: 'server' | 'off' };

export interface BuyerMapKeySource {
  /** From memory; asked again for every answer. */
  of(market: MarketContext): BuyerMapKey;
}

export const BUYER_MAP_KEY_SOURCE = Symbol('BUYER_MAP_KEY_SOURCE');
