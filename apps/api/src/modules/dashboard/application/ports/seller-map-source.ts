import type { MarketContext } from '@mondapac/shared-kernel';
import type { MapGeography } from '../../domain/seller-map-geography';

/** What the Market's `sellerMap` section says, in English (the panels' language). */
export interface SellerMapSettings {
  readonly countryName: string;
  /** What one region is called ("State"); null in a Market without regions. */
  readonly regionLabel: string | null;
  readonly regionNames: ReadonlyMap<string, string>;
  /** Null: no council table, also while the Market's council boundaries are not in. */
  readonly councilLabel: string | null;
  readonly councilNames: ReadonlyMap<string, string>;
  readonly postcodeLabel: string;
  readonly coverage: { readonly unit: 'km' | 'mi'; readonly near: number; readonly far: number };
  readonly mapboxEnabled: boolean;
}

export interface SellerMapMarket {
  readonly settings: SellerMapSettings;
  readonly geography: MapGeography;
}

/** The Market's map: configuration, the light map file and the service areas as they are now. */
export interface SellerMapSource {
  /** Null for a Market without a `sellerMap` section: it has no map. */
  of(market: MarketContext): Promise<SellerMapMarket | null>;
}

export const SELLER_MAP_SOURCE = Symbol('SELLER_MAP_SOURCE');
