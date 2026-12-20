import { Temporal } from '@mondapac/shared-kernel';
import type { Clock, IdGenerator, MarketContext } from '@mondapac/shared-kernel';
import { postcodeEntryText, storableEntries } from '../../market-config/postcode-entry';
import type { AreaBoundary, BoundarySource } from '../../market-config/service-area-boundaries';
import type {
  SeededServiceArea,
  ServiceAreaArchive,
  ServiceAreaCreate,
  ServiceAreaEdit,
  ServiceAreaOutlineWrite,
  ServiceAreaChangeKind,
  ServiceAreaHistoryRow,
  ServiceAreaStore,
  ServiceAreaSwitchChange,
  StoredServiceArea,
  StoredServiceAreaOutline,
} from '../../market-config/service-area-store';
import type { PrismaService } from '../prisma.service';

interface PostcodeRow {
  position: number;
  length: number | null;
  low: bigint | null;
  high: bigint | null;
  exact: string | null;
}

/** The entry of a row as configuration writes it. */
function textOf(row: PostcodeRow): string {
  if (row.exact !== null) return row.exact;
  return postcodeEntryText({
    kind: 'interval',
    interval: { length: row.length!, low: Number(row.low!), high: Number(row.high!) },
  });
}

const timestampOf = (clock: Clock): Date => new Date(clock.now().epochMilliseconds);

/** The column of each switch. */
const SWITCH_COLUMN = {
  sellerOnboarding: 'sellerOnboardingEnabled',
  delivery: 'deliveryEnabled',
} as const;

/**
 * {@link ServiceAreaStore} on the four ServiceArea tables (ADR-0060; migration
 * 20261219020000_platform_service_areas). Every statement goes through `tx(market)`, so the market
 * guard pins it to the unit's Market and tenant, and it needs the caller's open unit. The tables
 * are reserved to this folder (scripts/check-prisma-boundaries.mjs, SERVICE_AREA_TABLES).
 */
export class PrismaServiceAreaStore implements ServiceAreaStore {
  constructor(private readonly prisma: PrismaService) {}

  async countAreas(market: MarketContext): Promise<number> {
    return await this.prisma.tx(market).serviceArea.count({
      where: { marketId: market.marketId, tenantId: market.tenantId },
    });
  }

  async listAreas(market: MarketContext): Promise<readonly StoredServiceArea[]> {
    const tx = this.prisma.tx(market);
    const where = { marketId: market.marketId, tenantId: market.tenantId };
    const areas = await tx.serviceArea.findMany({ where, orderBy: { code: 'asc' } });
    const postcodes = await tx.serviceAreaPostcode.findMany({
      where,
      select: { areaCode: true, position: true, length: true, low: true, high: true, exact: true },
      orderBy: [{ areaCode: 'asc' }, { position: 'asc' }],
    });
    const byArea = new Map<string, string[]>();
    for (const row of postcodes) {
      const list = byArea.get(row.areaCode) ?? [];
      list.push(textOf(row));
      byArea.set(row.areaCode, list);
    }
    const fleets = await tx.serviceAreaFleet.findMany({
      where,
      select: { areaCode: true, fleetCode: true },
      orderBy: [{ areaCode: 'asc' }, { fleetCode: 'asc' }],
    });
    const fleetsByArea = new Map<string, string[]>();
    for (const row of fleets) {
      const list = fleetsByArea.get(row.areaCode) ?? [];
      list.push(row.fleetCode);
      fleetsByArea.set(row.areaCode, list);
    }
    return areas.map((row) => ({
      code: row.code,
      names: row.names as Record<string, string>,
      region: row.region,
      sellerOnboardingEnabled: row.sellerOnboardingEnabled,
      deliveryEnabled: row.deliveryEnabled,
      version: row.version,
      archived: row.archivedAt !== null,
      postcodes: byArea.get(row.code) ?? [],
      fleets: fleetsByArea.get(row.code) ?? [],
    }));
  }

  async findArea(market: MarketContext, code: string): Promise<StoredServiceArea | null> {
    const tx = this.prisma.tx(market);
    const where = { marketId: market.marketId, tenantId: market.tenantId };
    const row = await tx.serviceArea.findFirst({ where: { ...where, code } });
    if (row === null) return null;
    const postcodes = await tx.serviceAreaPostcode.findMany({
      where: { ...where, areaCode: code },
      select: { areaCode: true, position: true, length: true, low: true, high: true, exact: true },
      orderBy: { position: 'asc' },
    });
    const fleets = await tx.serviceAreaFleet.findMany({
      where: { ...where, areaCode: code },
      select: { fleetCode: true },
      orderBy: { fleetCode: 'asc' },
    });
    return {
      code: row.code,
      names: row.names as Record<string, string>,
      region: row.region,
      sellerOnboardingEnabled: row.sellerOnboardingEnabled,
      deliveryEnabled: row.deliveryEnabled,
      version: row.version,
      archived: row.archivedAt !== null,
      postcodes: postcodes.map(textOf),
      fleets: fleets.map((fleet) => fleet.fleetCode),
    };
  }

  async listOutlines(
    market: MarketContext,
    codes: readonly string[],
  ): Promise<readonly StoredServiceAreaOutline[]> {
    if (codes.length === 0) return [];
    const rows = await this.prisma.tx(market).serviceAreaOutline.findMany({
      where: { marketId: market.marketId, tenantId: market.tenantId, areaCode: { in: [...codes] } },
      select: { areaCode: true, boundary: true, source: true, postcodes: true },
      orderBy: { areaCode: 'asc' },
    });
    return rows.map((row) => {
      const source = row.source as unknown as BoundarySource;
      return {
        code: row.areaCode,
        boundary: row.boundary as unknown as AreaBoundary,
        source: { name: source.name, licence: source.licence, attribution: source.attribution },
        postcodes: Array.isArray(row.postcodes)
          ? row.postcodes.filter((entry): entry is string => typeof entry === 'string')
          : [],
      };
    });
  }

  async insertSeeded(
    market: MarketContext,
    { area, outline }: SeededServiceArea,
    services: { readonly ids: IdGenerator; readonly clock: Clock },
  ): Promise<boolean> {
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    const at = timestampOf(services.clock);
    const inserted = await tx.serviceArea.createMany({
      data: [
        {
          ...scope,
          code: area.code,
          names: { ...area.names },
          region: area.region,
          sellerOnboardingEnabled: area.sellerOnboardingEnabled,
          deliveryEnabled: area.deliveryEnabled,
          version: 1,
          createdAt: at,
          createdByAccountId: null,
          updatedAt: at,
          updatedByAccountId: null,
        },
      ],
      skipDuplicates: true,
    });
    if (inserted.count === 0) return false;
    const entries = storableEntries(area.postcodes);
    await this.insertEntries(market, area.code, area.postcodes, services.ids);
    if (outline !== null) {
      await tx.serviceAreaOutline.create({
        data: {
          ...scope,
          areaCode: area.code,
          boundary: outline.boundary as unknown as object,
          postcodes: [...outline.postcodes],
          source: { ...outline.source },
          version: 1,
          builtAt: at,
        },
      });
    }
    await tx.serviceAreaHistory.create({
      data: {
        ...scope,
        id: services.ids.next<'ServiceAreaHistory'>(),
        areaCode: area.code,
        version: 1,
        change: 'seeded',
        before: undefined,
        after: {
          names: { ...area.names },
          region: area.region,
          sellerOnboardingEnabled: area.sellerOnboardingEnabled,
          deliveryEnabled: area.deliveryEnabled,
          postcodes: entries.map(postcodeEntryText),
          outline: outline !== null,
        },
        changedAt: at,
        changedByAccountId: null,
        note: null,
      },
    });
    return true;
  }

  async setSwitch(
    market: MarketContext,
    change: ServiceAreaSwitchChange,
    services: { readonly ids: IdGenerator; readonly clock: Clock },
  ): Promise<number | null> {
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    const at = timestampOf(services.clock);
    const column = SWITCH_COLUMN[change.switch];
    const version = change.expectedVersion + 1;
    const updated = await tx.serviceArea.updateMany({
      where: {
        ...scope,
        code: change.code,
        version: change.expectedVersion,
        archivedAt: null,
        [column]: !change.on,
      },
      data: {
        [column]: change.on,
        version,
        updatedAt: at,
        updatedByAccountId: change.by,
      },
    });
    if (updated.count === 0) return null;
    await tx.serviceAreaHistory.create({
      data: {
        ...scope,
        id: services.ids.next<'ServiceAreaHistory'>(),
        areaCode: change.code,
        version,
        change: 'switched',
        before: { switch: change.switch, on: !change.on },
        after: { switch: change.switch, on: change.on },
        changedAt: at,
        changedByAccountId: change.by,
        note: change.note,
      },
    });
    return version;
  }

  async insertCreated(
    market: MarketContext,
    area: ServiceAreaCreate,
    services: { readonly ids: IdGenerator; readonly clock: Clock },
  ): Promise<boolean> {
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    const at = timestampOf(services.clock);
    const inserted = await tx.serviceArea.createMany({
      data: [
        {
          ...scope,
          code: area.code,
          names: { ...area.names },
          region: area.region,
          sellerOnboardingEnabled: false,
          deliveryEnabled: false,
          version: 1,
          createdAt: at,
          createdByAccountId: area.by,
          updatedAt: at,
          updatedByAccountId: area.by,
        },
      ],
      skipDuplicates: true,
    });
    if (inserted.count === 0) return false;
    await this.insertEntries(market, area.code, area.postcodes, services.ids);
    await this.insertFleets(market, area.code, area.fleets, area.by, at);
    if (area.outline !== null) await this.writeOutline(market, area.code, area.outline, 1, at);
    await tx.serviceAreaHistory.create({
      data: {
        ...scope,
        id: services.ids.next<'ServiceAreaHistory'>(),
        areaCode: area.code,
        version: 1,
        change: 'created',
        before: undefined,
        after: {
          names: { ...area.names },
          region: area.region,
          sellerOnboardingEnabled: false,
          deliveryEnabled: false,
          postcodes: [...area.postcodes],
          fleets: [...area.fleets],
          outline: area.outline !== null,
        },
        changedAt: at,
        changedByAccountId: area.by,
        note: area.note,
      },
    });
    return true;
  }

  async updateArea(
    market: MarketContext,
    edit: ServiceAreaEdit,
    services: { readonly ids: IdGenerator; readonly clock: Clock },
  ): Promise<number | null> {
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    const at = timestampOf(services.clock);
    const version = edit.expectedVersion + 1;
    const updated = await tx.serviceArea.updateMany({
      where: { ...scope, code: edit.code, version: edit.expectedVersion, archivedAt: null },
      data: {
        names: { ...edit.names },
        region: edit.region,
        version,
        updatedAt: at,
        updatedByAccountId: edit.by,
      },
    });
    if (updated.count === 0) return null;
    if (Object.hasOwn(edit.after, 'postcodes')) {
      await tx.serviceAreaPostcode.deleteMany({ where: { ...scope, areaCode: edit.code } });
      await this.insertEntries(market, edit.code, edit.postcodes, services.ids);
      if (edit.outline !== null) {
        await this.writeOutline(market, edit.code, edit.outline, version, at);
      }
    }
    if (Object.hasOwn(edit.after, 'fleets')) {
      await tx.serviceAreaFleet.deleteMany({ where: { ...scope, areaCode: edit.code } });
      await this.insertFleets(market, edit.code, edit.fleets, edit.by, at);
    }
    await tx.serviceAreaHistory.create({
      data: {
        ...scope,
        id: services.ids.next<'ServiceAreaHistory'>(),
        areaCode: edit.code,
        version,
        change: edit.change,
        before: { ...edit.before } as object,
        after: { ...edit.after } as object,
        changedAt: at,
        changedByAccountId: edit.by,
        note: edit.note,
      },
    });
    return version;
  }

  async archiveArea(
    market: MarketContext,
    archive: ServiceAreaArchive,
    services: { readonly ids: IdGenerator; readonly clock: Clock },
  ): Promise<number | null> {
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    const at = timestampOf(services.clock);
    const before = await this.findArea(market, archive.code);
    if (before === null || before.archived || before.version !== archive.expectedVersion) {
      return null;
    }
    const version = archive.expectedVersion + 1;
    const updated = await tx.serviceArea.updateMany({
      where: { ...scope, code: archive.code, version: archive.expectedVersion, archivedAt: null },
      data: {
        sellerOnboardingEnabled: false,
        deliveryEnabled: false,
        archivedAt: at,
        archivedByAccountId: archive.by,
        version,
        updatedAt: at,
        updatedByAccountId: archive.by,
      },
    });
    if (updated.count === 0) return null;
    await tx.serviceAreaPostcode.deleteMany({ where: { ...scope, areaCode: archive.code } });
    await tx.serviceAreaFleet.deleteMany({ where: { ...scope, areaCode: archive.code } });
    await tx.serviceAreaHistory.create({
      data: {
        ...scope,
        id: services.ids.next<'ServiceAreaHistory'>(),
        areaCode: archive.code,
        version,
        change: 'archived',
        before: {
          sellerOnboardingEnabled: before.sellerOnboardingEnabled,
          deliveryEnabled: before.deliveryEnabled,
          postcodes: [...before.postcodes],
          fleets: [...before.fleets],
        },
        after: { archived: true, postcodes: [], fleets: [] },
        changedAt: at,
        changedByAccountId: archive.by,
        note: archive.note,
      },
    });
    return version;
  }

  async seedFleets(
    market: MarketContext,
    fleetsByArea: ReadonlyMap<string, readonly string[]>,
    services: { readonly clock: Clock },
  ): Promise<boolean> {
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    const at = timestampOf(services.clock);
    const marked = await tx.serviceAreaFleetSeed.createMany({
      data: [{ ...scope, seededAt: at }],
      skipDuplicates: true,
    });
    if (marked.count === 0) return false;
    const open = await tx.serviceArea.findMany({
      where: { ...scope, archivedAt: null, code: { in: [...fleetsByArea.keys()] } },
      select: { code: true },
    });
    for (const { code } of open) {
      await this.insertFleets(market, code, fleetsByArea.get(code) ?? [], null, at);
    }
    return true;
  }

  async listFleets(market: MarketContext): Promise<ReadonlyMap<string, readonly string[]> | null> {
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    const seeded = await tx.serviceAreaFleetSeed.findFirst({
      where: scope,
      select: { seededAt: true },
    });
    if (seeded === null) return null;
    const rows = await tx.serviceAreaFleet.findMany({
      where: { ...scope, area: { archivedAt: null } },
      select: { areaCode: true, fleetCode: true },
      orderBy: [{ areaCode: 'asc' }, { fleetCode: 'asc' }],
    });
    const byArea = new Map<string, string[]>();
    for (const row of rows) {
      const list = byArea.get(row.areaCode) ?? [];
      list.push(row.fleetCode);
      byArea.set(row.areaCode, list);
    }
    return byArea;
  }

  /** The fleets that serve an area, one row each (the list holds no repeat). */
  private async insertFleets(
    market: MarketContext,
    code: string,
    fleets: readonly string[],
    by: string | null,
    at: Date,
  ): Promise<void> {
    if (fleets.length === 0) return;
    await this.prisma.tx(market).serviceAreaFleet.createMany({
      data: [...new Set(fleets)].map((fleetCode) => ({
        marketId: market.marketId,
        tenantId: market.tenantId,
        areaCode: code,
        fleetCode,
        createdAt: at,
        createdByAccountId: by,
      })),
    });
  }

  /** The area's postcode entries as rows, in list order (storable: no overlap in the list). */
  private async insertEntries(
    market: MarketContext,
    code: string,
    postcodes: readonly string[],
    ids: IdGenerator,
  ): Promise<void> {
    const entries = storableEntries(postcodes);
    if (entries.length === 0) return;
    await this.prisma.tx(market).serviceAreaPostcode.createMany({
      data: entries.map((entry, position) => ({
        marketId: market.marketId,
        tenantId: market.tenantId,
        id: ids.next<'ServiceAreaPostcode'>(),
        areaCode: code,
        position,
        ...(entry.kind === 'exact'
          ? { length: null, low: null, high: null, exact: entry.value }
          : {
              length: entry.interval.length,
              low: BigInt(entry.interval.low),
              high: BigInt(entry.interval.high),
              exact: null,
            }),
      })),
    });
  }

  /** Inserts the area's outline, or rebuilds the one it has (no DELETE on outlines). */
  private async writeOutline(
    market: MarketContext,
    code: string,
    outline: ServiceAreaOutlineWrite,
    version: number,
    at: Date,
  ): Promise<void> {
    const data = {
      boundary: outline.boundary as unknown as object,
      postcodes: [...outline.postcodes],
      source: { ...outline.source },
      version,
      builtAt: at,
    };
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    const rebuilt = await tx.serviceAreaOutline.updateMany({
      where: { ...scope, areaCode: code },
      data,
    });
    if (rebuilt.count === 0) {
      await tx.serviceAreaOutline.create({ data: { ...scope, areaCode: code, ...data } });
    }
  }

  async listHistory(
    market: MarketContext,
    query: { readonly code: string | null; readonly limit: number },
  ): Promise<readonly ServiceAreaHistoryRow[]> {
    const rows = await this.prisma.tx(market).serviceAreaHistory.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        ...(query.code === null ? {} : { areaCode: query.code }),
      },
      select: {
        areaCode: true,
        version: true,
        change: true,
        before: true,
        after: true,
        changedAt: true,
        changedByAccountId: true,
        note: true,
      },
      // The version breaks a tie of one instant within an area; the code across areas.
      orderBy: [{ changedAt: 'desc' }, { areaCode: 'asc' }, { version: 'desc' }],
      take: query.limit,
    });
    return rows.map((row) => ({
      code: row.areaCode,
      version: row.version,
      change: row.change as ServiceAreaChangeKind,
      before: row.before === null ? null : (row.before as Record<string, unknown>),
      after: row.after as Record<string, unknown>,
      changedAt: Temporal.Instant.fromEpochMilliseconds(row.changedAt.getTime()),
      changedBy: row.changedByAccountId,
      note: row.note,
    }));
  }
}
