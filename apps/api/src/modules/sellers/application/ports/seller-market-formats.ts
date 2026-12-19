import type { MarketContext } from '@mondapac/shared-kernel';
import type { AddressFormatSpec } from '../../domain/address';
import type { RegionZones } from '../../domain/zone';

/**
 * `AddressFormat` (sellers design 4.2): the Market's address format, from the `sellers.address`
 * section of its configuration. Null for a Market with no `sellers` section: no seller can
 * complete a draft there, and nothing falls back to another Market's format.
 */
export interface AddressFormats {
  formatOf(market: MarketContext): AddressFormatSpec | null;
}

export const ADDRESS_FORMATS = Symbol('ADDRESS_FORMATS');

/**
 * `TimezoneResolver` (sellers design 4.2, amended by the spike 3 record): a region's default zone
 * and the closed list a seller chooses from, from `sellers.timezones.byRegion`. Null for a region
 * the Market does not list, for a Market without a region field, and for a Market with no
 * `sellers` section. Never an offset (ADR-0005 decision 1).
 */
export interface TimezoneResolver {
  zonesOf(market: MarketContext, region: string | null): RegionZones | null;
}

export const TIMEZONE_RESOLVER = Symbol('TIMEZONE_RESOLVER');

/** A ServiceArea as the draft records it (sellers design 4.3). */
export interface DraftServiceArea {
  readonly code: string;
  readonly sellerOnboardingEnabled: boolean;
}

/**
 * The platform ServiceArea store as `sellers` reads it (design 4.3; ADR-0060 decision 2): the area
 * a postcode of the Market falls in, or null when it falls in none. No default area. Throws when
 * the areas cannot be read: a gate question catches it and answers null (outside every area); a
 * use case that stores the code lets it abort the write.
 */
export interface ServiceAreas {
  areaFor(market: MarketContext, postcode: string): Promise<DraftServiceArea | null>;
  /** The Market's areas read once, to place many postcodes (a page of stores). */
  lookup(market: MarketContext): Promise<(postcode: string) => DraftServiceArea | null>;
}

export const SERVICE_AREAS = Symbol('SERVICE_AREAS');

/**
 * The areas of a Market that take new sellers now (the admin list's "outside service area"
 * filter, design 7.8): the codes of the platform ServiceArea store with onboarding enabled.
 * Empty for a Market with no areas, and when the areas cannot be read (fail closed); no default
 * area. The other reads throw on a read error.
 */
export interface OnboardingAreas {
  openCodes(market: MarketContext): Promise<readonly string[]>;
  /**
   * The English display name of an area (admin panels are English only), or null when the code
   * names no area of the Market (an archived or unknown area), or the areas cannot be read: the
   * caller falls back.
   */
  nameOf(market: MarketContext, code: string): Promise<string | null>;
  /**
   * The English display names of every area of the Market by code, read once for a page of rows;
   * empty when the areas cannot be read (the caller falls back, as with `nameOf`).
   */
  namesOf(market: MarketContext): Promise<ReadonlyMap<string, string>>;
  /** Every area of the Market (open or not) with its English name, for the list's area filter. */
  all(market: MarketContext): Promise<readonly { readonly code: string; readonly name: string }[]>;
  /** Every area of the Market as the store holds it, for the area names page. */
  configured(market: MarketContext): Promise<readonly ConfiguredArea[]>;
}

/** An area as the store holds it (seeded from `config/service-areas/`): names are not the edits. */
export interface ConfiguredArea {
  readonly code: string;
  readonly region: string | null;
  readonly names: Readonly<Record<string, string>>;
  readonly sellerOnboardingEnabled: boolean;
  readonly deliveryEnabled: boolean;
}

export const ONBOARDING_AREAS = Symbol('ONBOARDING_AREAS');
