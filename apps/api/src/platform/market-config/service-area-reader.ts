import type { MarketContext } from '@mondapac/shared-kernel';
import type { DeliveryAreaMap, ServiceAreaDirectory } from './service-area-directory';
import { ServiceAreaFleetCoverage } from './service-area-fleets';

/**
 * The ServiceAreas of a Market as every module reads them (ADR-0060 decision 2): from the store,
 * in the caller's open unit or, outside one, in a read-only unit of the reader's own, so a
 * committed change is seen by the next question in every process (no per-process copy).
 *
 * Both reads throw on a read error and never answer "no areas" for one. A caller that asks a gate
 * question (may this buyer check out with delivery, may this seller sign up, which zone gets a
 * promotion) catches it and answers "outside every area" (fail-closed); a use case that writes an
 * area code lets it abort the write.
 */
export interface ServiceAreaReader {
  /**
   * The Market's areas that are not archived, with their postcodes, as a directory of that Market
   * alone (its questions take the same Market). Cross-area lanes stay configuration.
   */
  directoryOf(market: MarketContext): Promise<ServiceAreaDirectory>;

  /** The outlines of the Market's areas open for delivery, for the storefront map. */
  deliveryMap(market: MarketContext): Promise<DeliveryAreaMap>;

  /**
   * Which city fleets serve which areas of the Market that are not archived (ADR-0060 phase 5).
   * `shipping` takes a fleet's areas from here, never from config/markets.
   */
  fleetCoverageOf(market: MarketContext): Promise<ServiceAreaFleetCoverage>;
}

export const SERVICE_AREA_READER = Symbol('SERVICE_AREA_READER');

/**
 * A {@link ServiceAreaReader} on a fixed directory: for unit tests and test harnesses that run
 * without the store. Never bound in the application.
 */
export class FixedServiceAreaReader implements ServiceAreaReader {
  constructor(
    private readonly directory: ServiceAreaDirectory,
    private readonly fleets: (
      market: MarketContext,
    ) => ReadonlyMap<string, readonly string[]> = () => new Map(),
  ) {}

  directoryOf(): Promise<ServiceAreaDirectory> {
    return Promise.resolve(this.directory);
  }

  deliveryMap(market: MarketContext): Promise<DeliveryAreaMap> {
    return Promise.resolve(this.directory.deliveryMap(market.marketId));
  }

  fleetCoverageOf(market: MarketContext): Promise<ServiceAreaFleetCoverage> {
    return Promise.resolve(new ServiceAreaFleetCoverage(this.fleets(market)));
  }
}
