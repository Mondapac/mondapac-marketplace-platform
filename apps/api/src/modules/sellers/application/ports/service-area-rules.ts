import type { MarketContext, MarketId } from '@mondapac/shared-kernel';
import type { CityFleet } from '../../../../platform/market-config/service-area-fleets';
import type { BuiltAreaOutline } from '../../../../platform/market-config/service-area-outline';

/**
 * What the admin area form checks a postcode list against (ADR-0060 decision 5), from the Market's
 * configuration: the seller address `postcodePattern`, and the regions an area may name with the
 * postcode ranges of each (`shipping.postcodeRegions`). A Market without a region table answers its
 * address regions with no ranges: a region is then only checked to be one of them. The city fleets
 * come from the fleets' sections of `shipping`.
 */
export interface ServiceAreaRules {
  readonly postcodePattern: RegExp | null;
  /** Region code to its closed postcode ranges `[from, to]`; empty list = not checked. */
  readonly regions: ReadonlyMap<string, readonly (readonly [string, string])[]>;
  /**
   * The city fleets the Market configures (ADR-0060 phase 5): the area form's fleet choices, in
   * order. A fleet limited to trips outside the city areas (Australia Post) is not one of them.
   */
  readonly fleets: readonly CityFleet[];
}

export interface ServiceAreaRuleSource {
  rulesOf(market: MarketContext): ServiceAreaRules;
}

export const SERVICE_AREA_RULES = Symbol('SERVICE_AREA_RULES');

/**
 * Builds an area's outline from the Market's bundled postal-area file (platform
 * `PostalAreaOutlines`, ADR-0060 decision 6); null when the Market has none. Throws when the file
 * cannot be read.
 */
export interface ServiceAreaOutlineBuilder {
  build(market: MarketId, entries: readonly string[]): BuiltAreaOutline | null;
}

export const SERVICE_AREA_OUTLINE_BUILDER = Symbol('SERVICE_AREA_OUTLINE_BUILDER');
