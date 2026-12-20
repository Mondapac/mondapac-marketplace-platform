import type { Clock, IdGenerator, MarketContext, Temporal } from '@mondapac/shared-kernel';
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
  /**
   * The city fleets that serve each area code, from the fleets' lists in config/markets (phase
   * 5): seeded once per Market, for the areas the store holds then.
   */
  readonly fleets: ReadonlyMap<string, readonly string[]>;
}

/**
 * The seed of every hosted Market, read and checked at boot from configuration
 * (`loadServiceAreaConfig`). A Market this Region Stack does not host has none.
 */
export class ServiceAreaSeeds {
  constructor(
    private readonly byMarket: ReadonlyMap<string, Omit<MarketServiceAreaSeed, 'fleets'>>,
    private readonly fleetsOf: (marketId: string) => ReadonlyMap<string, readonly string[]> = () =>
      new Map(),
  ) {}

  of(marketId: string): MarketServiceAreaSeed | null {
    const seed = this.byMarket.get(marketId);
    return seed === undefined ? null : { ...seed, fleets: this.fleetsOf(marketId) };
  }

  /** The same seeds, with the fleets' area lists of each Market's configuration. */
  withFleets(
    fleetsOf: (marketId: string) => ReadonlyMap<string, readonly string[]>,
  ): ServiceAreaSeeds {
    return new ServiceAreaSeeds(this.byMarket, fleetsOf);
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
  /** The city fleets that serve the area (phase 5), by fleet code, sorted; none when archived. */
  readonly fleets: readonly string[];
}

/** An area's outline as the store holds it. */
export interface StoredServiceAreaOutline {
  readonly code: string;
  readonly boundary: AreaBoundary;
  readonly source: BoundarySource;
  /**
   * The postcode entries the outline was built from. A reader draws the outline only while they
   * are the area's current entries, so a stale shape is never shown.
   */
  readonly postcodes: readonly string[];
}

/** An outline built from the bundled postal-area file on save (ADR-0060 decision 6). */
export interface ServiceAreaOutlineWrite {
  readonly boundary: AreaBoundary;
  readonly source: BoundarySource;
  /** The area's postcode entries it was built from, as the store writes them. */
  readonly postcodes: readonly string[];
}

/** A new area an admin adds (phase 3): both switches off, version 1. */
export interface ServiceAreaCreate {
  readonly code: string;
  readonly names: Readonly<Record<string, string>>;
  readonly region: string | null;
  /** Storable entries (no overlap inside the list), in list order. */
  readonly postcodes: readonly string[];
  /** Null when the Market has no postal-area file or the entries cover no postal area. */
  readonly outline: ServiceAreaOutlineWrite | null;
  /** The city fleets that serve the area (phase 5), by fleet code; may be empty. */
  readonly fleets: readonly string[];
  readonly by: string;
  readonly note: string | null;
}

/** An admin's edit of an area's English name, region and postcodes (phase 3). */
export interface ServiceAreaEdit {
  readonly code: string;
  readonly expectedVersion: number;
  readonly names: Readonly<Record<string, string>>;
  readonly region: string | null;
  /** Storable entries; replace the area's current entries when they differ. */
  readonly postcodes: readonly string[];
  /** The rebuilt outline when the postcodes changed and one could be built; else null. */
  readonly outline: ServiceAreaOutlineWrite | null;
  /**
   * The fleets that serve the area (phase 5); replace the area's current rows when `after` names
   * `fleets`.
   */
  readonly fleets: readonly string[];
  /** The kind the history row records: the largest of the changes. */
  readonly change: 'postcodes' | 'region' | 'fleets' | 'names';
  /** The changed fields only, before and after, as the history row keeps them. */
  readonly before: Readonly<Record<string, unknown>>;
  readonly after: Readonly<Record<string, unknown>>;
  readonly by: string;
  readonly note: string | null;
}

/** An admin archives an area (phase 3): both switches off, postcodes freed, code reserved. */
export interface ServiceAreaArchive {
  readonly code: string;
  readonly expectedVersion: number;
  readonly by: string;
  readonly note: string | null;
}

/** One of an area's two switches (ADR-0060 decision 5): seller sign-up or delivery. */
export type ServiceAreaSwitch = 'sellerOnboarding' | 'delivery';

export const SERVICE_AREA_SWITCHES: readonly ServiceAreaSwitch[] = ['sellerOnboarding', 'delivery'];

/** One switch of one area set by an admin (phase 2), on the version the admin saw. */
export interface ServiceAreaSwitchChange {
  readonly code: string;
  readonly switch: ServiceAreaSwitch;
  readonly on: boolean;
  /** The area's version the admin saw; the row is updated only while it still has it. */
  readonly expectedVersion: number;
  readonly by: string;
  /** An optional reason from the admin, 1 to 500 characters, trimmed; kept in the history row. */
  readonly note: string | null;
}

/** The change kinds a history row records (`service_area_history.change`). */
export type ServiceAreaChangeKind =
  'seeded' | 'created' | 'switched' | 'postcodes' | 'names' | 'region' | 'fleets' | 'archived';

/** One history row of an area, as the admin History reads it. Values are the stored JSON. */
export interface ServiceAreaHistoryRow {
  readonly code: string;
  readonly version: number;
  readonly change: ServiceAreaChangeKind;
  readonly before: Readonly<Record<string, unknown>> | null;
  readonly after: Readonly<Record<string, unknown>>;
  readonly changedAt: Temporal.Instant;
  /** The admin's account id; null for the platform's own seed. */
  readonly changedBy: string | null;
  readonly note: string | null;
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

  /** One area of the Market with its postcode entries, archived or not; null when unknown. */
  findArea(market: MarketContext, code: string): Promise<StoredServiceArea | null>;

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

  /**
   * Sets one switch of an area that is not archived, by a conditional UPDATE on the version the
   * admin saw, and writes its `switched` history row (before and after: the switch and its value).
   * Answers the new version, or null when no row matched (another version, archived, unknown):
   * nothing is written then. The caller holds the area-set lock and has checked the value differs.
   */
  setSwitch(
    market: MarketContext,
    change: ServiceAreaSwitchChange,
    services: { readonly ids: IdGenerator; readonly clock: Clock },
  ): Promise<number | null>;

  /**
   * Inserts an area an admin adds as version 1 with both switches off, its postcode entries, its
   * outline when one was built and a `created` history row. Answers false and writes nothing when
   * the Market already has an area of that code, archived or not (codes are never reused).
   */
  insertCreated(
    market: MarketContext,
    area: ServiceAreaCreate,
    services: { readonly ids: IdGenerator; readonly clock: Clock },
  ): Promise<boolean>;

  /**
   * Updates the names and region of an area that is not archived by a conditional UPDATE on the
   * version the admin saw; when the postcodes differ, deletes its current entries and inserts the
   * new ones, and writes or rebuilds the outline when one is given; writes one history row of
   * `edit.change`. Answers the new version, or null when no row matched (nothing written then).
   * The caller holds the area-set lock and checked overlap; the exclusion constraint still refuses
   * a postcode of another area (thrown).
   */
  updateArea(
    market: MarketContext,
    edit: ServiceAreaEdit,
    services: { readonly ids: IdGenerator; readonly clock: Clock },
  ): Promise<number | null>;

  /**
   * Archives an area that is not archived, on the version the admin saw: both switches off,
   * archived at and by, its postcode entries and fleets deleted (freed), an `archived` history row
   * with the switches, postcodes and fleets before. The code stays reserved; the outline row stays and is not drawn.
   * Answers the new version, or null when no row matched.
   */
  archiveArea(
    market: MarketContext,
    archive: ServiceAreaArchive,
    services: { readonly ids: IdGenerator; readonly clock: Clock },
  ): Promise<number | null>;

  /**
   * Seeds the fleets that serve each area once per Market (phase 5): when the Market has no fleet
   * seed row yet, inserts it and, for each area of `fleetsByArea` that the store holds and that is
   * not archived, one row per fleet. Answers false and writes nothing when the Market was seeded
   * before (so an admin's later choice, even "no fleet", is never overwritten). The caller holds
   * the area-set lock.
   */
  seedFleets(
    market: MarketContext,
    fleetsByArea: ReadonlyMap<string, readonly string[]>,
    services: { readonly clock: Clock },
  ): Promise<boolean>;

  /**
   * The fleets that serve each area that is not archived, by area code (an area with no fleet is
   * left out), read from the fleet rows alone, without postcodes. Null while the Market has no
   * fleet seed row yet (phase 5 deployed, the seed job not yet run): the caller then answers from
   * configuration, so no delivery goes without a fleet in between.
   */
  listFleets(market: MarketContext): Promise<ReadonlyMap<string, readonly string[]> | null>;

  /**
   * The newest history rows of the Market (of one area when `code` is given), newest first, at
   * most `limit`.
   */
  listHistory(
    market: MarketContext,
    query: { readonly code: string | null; readonly limit: number },
  ): Promise<readonly ServiceAreaHistoryRow[]>;
}

export const SERVICE_AREA_STORE = Symbol('SERVICE_AREA_STORE');
