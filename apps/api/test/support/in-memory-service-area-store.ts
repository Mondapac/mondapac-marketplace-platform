import { Temporal } from '@mondapac/shared-kernel';
import type { Clock, IdGenerator, MarketContext } from '@mondapac/shared-kernel';
import type {
  SeededServiceArea,
  ServiceAreaArchive,
  ServiceAreaCreate,
  ServiceAreaEdit,
  ServiceAreaHistoryRow,
  ServiceAreaStore,
  ServiceAreaSwitchChange,
  StoredServiceArea,
  StoredServiceAreaOutline,
} from '../../src/platform/market-config/service-area-store';

interface Held {
  area: StoredServiceArea;
}

/**
 * The ServiceArea store in memory, per Market, for unit and HTTP tests (the PostgreSQL store is
 * covered by test/db/service-area-store.db-spec.ts). `failReads` makes every read throw.
 */
export class InMemoryServiceAreaStore implements ServiceAreaStore {
  readonly #areas = new Map<string, Held[]>();
  readonly history: (ServiceAreaHistoryRow & { readonly marketId: string })[] = [];
  failReads = false;

  /** Puts an area as the seed would, version 1 unless given. */
  put(market: MarketContext, area: Partial<StoredServiceArea> & { readonly code: string }): void {
    const list = this.#areas.get(market.marketId) ?? [];
    list.push({
      area: {
        names: { en: area.code },
        region: null,
        sellerOnboardingEnabled: false,
        deliveryEnabled: false,
        version: 1,
        archived: false,
        postcodes: [],
        fleets: [],
        ...area,
      },
    });
    this.#areas.set(market.marketId, list);
  }

  area(market: MarketContext, code: string): StoredServiceArea | undefined {
    return this.#areas.get(market.marketId)?.find((held) => held.area.code === code)?.area;
  }

  countAreas(market: MarketContext): Promise<number> {
    if (this.failReads) return Promise.reject(new Error('database down'));
    return Promise.resolve(this.#areas.get(market.marketId)?.length ?? 0);
  }

  listAreas(market: MarketContext): Promise<readonly StoredServiceArea[]> {
    if (this.failReads) return Promise.reject(new Error('database down'));
    return Promise.resolve(
      [...(this.#areas.get(market.marketId) ?? [])]
        .map((held) => held.area)
        .sort((a, b) => a.code.localeCompare(b.code)),
    );
  }

  findArea(market: MarketContext, code: string): Promise<StoredServiceArea | null> {
    if (this.failReads) return Promise.reject(new Error('database down'));
    return Promise.resolve(this.area(market, code) ?? null);
  }

  /** Outlines written by `insertCreated` and `updateArea`, by Market and code. */
  readonly outlines = new Map<string, StoredServiceAreaOutline>();

  listOutlines(
    market: MarketContext,
    codes: readonly string[],
  ): Promise<readonly StoredServiceAreaOutline[]> {
    return Promise.resolve(
      codes
        .map((code) => this.outlines.get(`${market.marketId}:${code}`))
        .filter((outline): outline is StoredServiceAreaOutline => outline !== undefined),
    );
  }

  insertSeeded(market: MarketContext, seeded: SeededServiceArea): Promise<boolean> {
    if (this.area(market, seeded.area.code) !== undefined) return Promise.resolve(false);
    this.put(market, { ...seeded.area, version: 1 });
    return Promise.resolve(true);
  }

  setSwitch(
    market: MarketContext,
    change: ServiceAreaSwitchChange,
    services: { readonly ids: IdGenerator; readonly clock: Clock },
  ): Promise<number | null> {
    const held = this.#areas.get(market.marketId)?.find((row) => row.area.code === change.code);
    if (held === undefined || held.area.archived || held.area.version !== change.expectedVersion) {
      return Promise.resolve(null);
    }
    const column = change.switch === 'delivery' ? 'deliveryEnabled' : 'sellerOnboardingEnabled';
    if (held.area[column] === change.on) return Promise.resolve(null);
    const version = held.area.version + 1;
    held.area = { ...held.area, [column]: change.on, version };
    this.history.push({
      marketId: market.marketId,
      code: change.code,
      version,
      change: 'switched',
      before: { switch: change.switch, on: !change.on },
      after: { switch: change.switch, on: change.on },
      changedAt: services.clock.now(),
      changedBy: change.by,
      note: change.note,
    });
    void services.ids;
    return Promise.resolve(version);
  }

  insertCreated(
    market: MarketContext,
    area: ServiceAreaCreate,
    services: { readonly ids: IdGenerator; readonly clock: Clock },
  ): Promise<boolean> {
    if (this.area(market, area.code) !== undefined) return Promise.resolve(false);
    this.put(market, {
      code: area.code,
      names: area.names,
      region: area.region,
      postcodes: area.postcodes,
      fleets: [...area.fleets].sort(),
    });
    if (area.outline !== null) {
      this.outlines.set(`${market.marketId}:${area.code}`, { code: area.code, ...area.outline });
    }
    this.history.push({
      marketId: market.marketId,
      code: area.code,
      version: 1,
      change: 'created',
      before: null,
      after: { postcodes: [...area.postcodes], outline: area.outline !== null },
      changedAt: services.clock.now(),
      changedBy: area.by,
      note: area.note,
    });
    return Promise.resolve(true);
  }

  updateArea(
    market: MarketContext,
    edit: ServiceAreaEdit,
    services: { readonly ids: IdGenerator; readonly clock: Clock },
  ): Promise<number | null> {
    const held = this.#areas.get(market.marketId)?.find((row) => row.area.code === edit.code);
    if (held === undefined || held.area.archived || held.area.version !== edit.expectedVersion) {
      return Promise.resolve(null);
    }
    const version = held.area.version + 1;
    held.area = {
      ...held.area,
      names: edit.names,
      region: edit.region,
      postcodes: edit.postcodes,
      ...(Object.hasOwn(edit.after, 'fleets') ? { fleets: [...edit.fleets].sort() } : {}),
      version,
    };
    if (edit.outline !== null) {
      this.outlines.set(`${market.marketId}:${edit.code}`, { code: edit.code, ...edit.outline });
    }
    this.history.push({
      marketId: market.marketId,
      code: edit.code,
      version,
      change: edit.change,
      before: edit.before,
      after: edit.after,
      changedAt: services.clock.now(),
      changedBy: edit.by,
      note: edit.note,
    });
    return Promise.resolve(version);
  }

  archiveArea(
    market: MarketContext,
    archive: ServiceAreaArchive,
    services: { readonly ids: IdGenerator; readonly clock: Clock },
  ): Promise<number | null> {
    const held = this.#areas.get(market.marketId)?.find((row) => row.area.code === archive.code);
    if (held === undefined || held.area.archived || held.area.version !== archive.expectedVersion) {
      return Promise.resolve(null);
    }
    const version = held.area.version + 1;
    const before = held.area;
    held.area = {
      ...held.area,
      sellerOnboardingEnabled: false,
      deliveryEnabled: false,
      archived: true,
      postcodes: [],
      fleets: [],
      version,
    };
    this.history.push({
      marketId: market.marketId,
      code: archive.code,
      version,
      change: 'archived',
      before: {
        sellerOnboardingEnabled: before.sellerOnboardingEnabled,
        deliveryEnabled: before.deliveryEnabled,
        postcodes: [...before.postcodes],
        fleets: [...before.fleets],
      },
      after: { archived: true, postcodes: [], fleets: [] },
      changedAt: services.clock.now(),
      changedBy: archive.by,
      note: archive.note,
    });
    return Promise.resolve(version);
  }

  /** Markets whose fleet lists were seeded (phase 5). */
  readonly fleetSeeded = new Set<string>();

  seedFleets(
    market: MarketContext,
    fleetsByArea: ReadonlyMap<string, readonly string[]>,
  ): Promise<boolean> {
    if (this.fleetSeeded.has(market.marketId)) return Promise.resolve(false);
    this.fleetSeeded.add(market.marketId);
    for (const held of this.#areas.get(market.marketId) ?? []) {
      const fleets = fleetsByArea.get(held.area.code);
      if (held.area.archived || fleets === undefined) continue;
      held.area = { ...held.area, fleets: [...new Set(fleets)].sort() };
    }
    return Promise.resolve(true);
  }

  listFleets(market: MarketContext): Promise<ReadonlyMap<string, readonly string[]> | null> {
    if (this.failReads) return Promise.reject(new Error('database down'));
    if (!this.fleetSeeded.has(market.marketId)) return Promise.resolve(null);
    const byArea = new Map<string, readonly string[]>();
    for (const held of this.#areas.get(market.marketId) ?? []) {
      if (!held.area.archived && held.area.fleets.length > 0) {
        byArea.set(held.area.code, [...held.area.fleets]);
      }
    }
    return Promise.resolve(byArea);
  }

  listHistory(
    market: MarketContext,
    query: { readonly code: string | null; readonly limit: number },
  ): Promise<readonly ServiceAreaHistoryRow[]> {
    if (this.failReads) return Promise.reject(new Error('database down'));
    return Promise.resolve(
      this.history
        .filter((row) => row.marketId === market.marketId)
        .filter((row) => query.code === null || row.code === query.code)
        .sort(
          (a, b) =>
            Temporal.Instant.compare(b.changedAt, a.changedAt) ||
            a.code.localeCompare(b.code) ||
            b.version - a.version,
        )
        .slice(0, query.limit)
        .map((row): ServiceAreaHistoryRow => ({
          code: row.code,
          version: row.version,
          change: row.change,
          before: row.before,
          after: row.after,
          changedAt: row.changedAt,
          changedBy: row.changedBy,
          note: row.note,
        })),
    );
  }
}
