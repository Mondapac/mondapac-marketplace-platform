import type { Clock, IdGenerator, MarketContext } from '@mondapac/shared-kernel';
import type { AreaBoundary, BoundarySource } from './service-area-boundaries';

/**
 * A ServiceArea as configuration seeds it (ADR-0060 decision 1): the area of
 * `config/service-areas/<MARKET>.json` with its postcode entries as the file writes them.
 */
export interface ServiceAreaSeed {
  readonly code: string;
  readonly names: Readonly<Record<string, string>>;
  readonly region: string | null;
  readonly sellerOnboardingEnabled: boolean;
  readonly deliveryEnabled: boolean;
  /** Exact postcodes and digit ranges, as configured ("4000-4179", "4205"). */
  readonly postcodes: readonly string[];
}

/** An area's outline as `config/service-area-boundaries/<MARKET>.json` holds it. */
export interface ServiceAreaOutlineSeed {
  readonly code: string;
  readonly boundary: AreaBoundary;
  /** The postcode entries the outline was built from. */
  readonly postcodes: readonly string[];
  readonly source: BoundarySource;
}

/** What configuration seeds for one Market: its areas, in file order, and their outlines. */
export interface MarketServiceAreaSeed {
  readonly areas: readonly ServiceAreaSeed[];
  readonly outlines: readonly ServiceAreaOutlineSeed[];
}

/**
 * The seed of every hosted Market, read and checked at boot from configuration
 * (`loadServiceAreaConfig`). A Market this Region Stack does not host has none.
 */
export class ServiceAreaSeeds {
  constructor(private readonly byMarket: ReadonlyMap<string, MarketServiceAreaSeed>) {}

  of(marketId: string): MarketServiceAreaSeed | null {
    return this.byMarket.get(marketId) ?? null;
  }
}

/** A ServiceArea as the store holds it. */
export interface StoredServiceArea {
  readonly code: string;
  readonly names: Readonly<Record<string, string>>;
  readonly region: string | null;
  readonly sellerOnboardingEnabled: boolean;
  readonly deliveryEnabled: boolean;
  readonly version: number;
  readonly archived: boolean;
  /** The postcode entries in their list order, as text ("4000-4179", "4205", "SW1A1AA"). */
  readonly postcodes: readonly string[];
}

/** An area's outline as the store holds it. */
export interface StoredServiceAreaOutline {
  readonly code: string;
  readonly boundary: AreaBoundary;
  readonly source: BoundarySource;
}

/** An area to insert as seeded by the platform, with its outline when configuration has one. */
export interface SeededServiceArea {
  readonly area: ServiceAreaSeed;
  readonly outline: ServiceAreaOutlineSeed | null;
}

/**
 * The ServiceArea store of the platform schema (ADR-0060 decisions 1 to 3), on the open unit of
 * the caller (`tx(market)`): it never opens one. The callers are `sellers` use cases, which own the
 * admin Service areas page, take the Market's area-set lock and write the audit row; the store
 * writes the areas, their postcode entries, outlines and history rows. Reads answer what is
 * committed or written in the unit; a read error is thrown, never read as "no areas".
 */
export interface ServiceAreaStore {
  /** How many areas the Market has, archived ones included. */
  countAreas(market: MarketContext): Promise<number>;

  /** Every area of the Market with its postcode entries, archived ones included, by code. */
  listAreas(market: MarketContext): Promise<readonly StoredServiceArea[]>;

  /** The stored outlines of the given areas of the Market, with their source credit. */
  listOutlines(
    market: MarketContext,
    codes: readonly string[],
  ): Promise<readonly StoredServiceAreaOutline[]>;

  /**
   * Inserts one area seeded from configuration as version 1, its postcode entries, its outline
   * and a `seeded` history row, with the system as the actor (no account). Answers false and
   * writes nothing when the Market already has an area of that code (ON CONFLICT DO NOTHING).
   */
  insertSeeded(
    market: MarketContext,
    seeded: SeededServiceArea,
    services: { readonly ids: IdGenerator; readonly clock: Clock },
  ): Promise<boolean>;
}

export const SERVICE_AREA_STORE = Symbol('SERVICE_AREA_STORE');
