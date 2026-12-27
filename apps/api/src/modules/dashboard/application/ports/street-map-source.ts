import type { MarketContext } from '@mondapac/shared-kernel';

/**
 * What the seller map's street map runs on:
 * - `panel`: the public token and the styles an admin saved;
 * - `server`: nothing was ever saved, so the panel uses its own configuration, if it has one;
 * - `off`: the saved token was taken away or cannot be read. Never the panel's configuration.
 */
export type StreetMap =
  | {
      readonly state: 'panel';
      readonly token: string;
      readonly lightStyle: string;
      readonly darkStyle: string;
    }
  | { readonly state: 'server' | 'off' };

export interface StreetMapSource {
  /** From memory; asked again for every answer. */
  of(market: MarketContext): StreetMap;
}

export const STREET_MAP_SOURCE = Symbol('STREET_MAP_SOURCE');
