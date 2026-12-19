import { ok } from '@mondapac/shared-kernel';
import type { MarketContext, MarketId } from '@mondapac/shared-kernel';
import {
  parsePostcodeEntries,
  postcodeEntryText,
  storableEntries,
} from '../../market-config/postcode-entry';
import type { MarketBoundaries } from '../../market-config/service-area-boundaries';
import {
  ServiceAreaDirectory,
  type CrossAreaSelling,
  type DeliveryAreaMap,
  type ServiceAreaDefinition,
} from '../../market-config/service-area-directory';
import { ServiceAreaFleetCoverage } from '../../market-config/service-area-fleets';
import type { ServiceAreaReader } from '../../market-config/service-area-reader';
import type { ServiceAreaStore, StoredServiceArea } from '../../market-config/service-area-store';
import type { UnitOfWork } from '../../unit-of-work/unit-of-work';
import { unitStorage } from '../unit-store';

/** An area of the store as the directory answers it (archived areas are left out by the caller). */
function definitionOf(row: StoredServiceArea): ServiceAreaDefinition {
  const postcodes = parsePostcodeEntries(row.postcodes);
  return Object.freeze({
    code: row.code,
    names: Object.freeze({ ...row.names }),
    region: row.region,
    sellerOnboardingEnabled: row.sellerOnboardingEnabled,
    deliveryEnabled: row.deliveryEnabled,
    intervals: Object.freeze([...postcodes.intervals]),
    exact: postcodes.exact,
  });
}

/** The entries as the store writes them ("ZZ1 9AA" is "ZZ19AA"), or null when one is invalid. */
function canonical(entries: readonly string[]): string | null {
  try {
    return storableEntries(entries).map(postcodeEntryText).join(',');
  } catch {
    return null;
  }
}

/** Whether another list holds the same storable entries as `entries`, in the same order. */
function sameEntries(entries: readonly string[]): (other: readonly string[]) => boolean {
  const own = canonical(entries);
  return (other) => own !== null && canonical(other) === own;
}

/**
 * {@link ServiceAreaReader} on the ServiceArea store (ADR-0060 decision 2). Inside an open unit it
 * reads with that unit (`tx(market)`), so a use case sees what it wrote and what was committed
 * before its statements; outside one it opens a read-only unit (no transaction, ADR-0025). The
 * outlines are read only for the map, so a postcode question never reads geometry. Cross-area
 * lanes come from configuration. A read error is thrown.
 */
export class PrismaServiceAreaReader implements ServiceAreaReader {
  constructor(
    private readonly store: ServiceAreaStore,
    private readonly unitOfWork: UnitOfWork,
    private readonly lanes: (marketId: MarketId) => CrossAreaSelling | undefined,
    /** The fleets configuration lists per area: the answer until the Market's fleet seed ran. */
    private readonly configuredFleets: (
      marketId: MarketId,
    ) => ReadonlyMap<string, readonly string[]> = () => new Map(),
  ) {}

  async directoryOf(market: MarketContext): Promise<ServiceAreaDirectory> {
    const rows = await this.read(market, () => this.store.listAreas(market));
    return this.directory(market, rows, new Map());
  }

  async deliveryMap(market: MarketContext): Promise<DeliveryAreaMap> {
    const { rows, boundaries } = await this.read(market, async () => {
      const areas = await this.store.listAreas(market);
      const open = areas.filter((row) => !row.archived && row.deliveryEnabled);
      const stored = await this.store.listOutlines(
        market,
        open.map((row) => row.code),
      );
      // An outline is drawn only while it was built from the area's current postcodes (an edit
      // without a postal-area file leaves the old shape behind; it is never shown).
      const current = new Map(open.map((row) => [row.code, sameEntries(row.postcodes)]));
      const outlines = stored.filter((outline) => current.get(outline.code)?.(outline.postcodes));
      const shapes = new Map<MarketId, MarketBoundaries>();
      const first = outlines[0];
      if (first !== undefined) {
        shapes.set(market.marketId, {
          source: first.source,
          byArea: new Map(outlines.map((outline) => [outline.code, outline.boundary])),
        });
      }
      return { rows: areas, boundaries: shapes };
    });
    return this.directory(market, rows, boundaries).deliveryMap(market.marketId);
  }

  async fleetCoverageOf(market: MarketContext): Promise<ServiceAreaFleetCoverage> {
    const stored = await this.read(market, () => this.store.listFleets(market));
    return new ServiceAreaFleetCoverage(stored ?? this.configuredFleets(market.marketId));
  }

  private directory(
    market: MarketContext,
    rows: readonly StoredServiceArea[],
    boundaries: ReadonlyMap<MarketId, MarketBoundaries>,
  ): ServiceAreaDirectory {
    const areas = rows.filter((row) => !row.archived).map(definitionOf);
    const lanes = this.lanes(market.marketId);
    return new ServiceAreaDirectory(
      new Map([[market.marketId, Object.freeze(areas)]]),
      lanes === undefined ? new Map() : new Map([[market.marketId, lanes]]),
      boundaries,
    );
  }

  /** `work` in the caller's open unit, or in a read-only unit of its own. */
  private async read<T>(market: MarketContext, work: () => Promise<T>): Promise<T> {
    const unit = unitStorage.getStore();
    if (unit !== undefined && !unit.closed) return await work();
    const done = await this.unitOfWork.run<T, never>(market, async () => ok(await work()), {
      readOnly: true,
    });
    if (!done.ok) throw new Error('unreachable');
    return done.value;
  }
}
