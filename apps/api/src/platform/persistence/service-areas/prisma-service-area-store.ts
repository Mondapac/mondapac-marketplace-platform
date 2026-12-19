import type { Clock, IdGenerator, MarketContext } from '@mondapac/shared-kernel';
import { postcodeEntryText, storableEntries } from '../../market-config/postcode-entry';
import type { AreaBoundary, BoundarySource } from '../../market-config/service-area-boundaries';
import type {
  SeededServiceArea,
  ServiceAreaStore,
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
    return areas.map((row) => ({
      code: row.code,
      names: row.names as Record<string, string>,
      region: row.region,
      sellerOnboardingEnabled: row.sellerOnboardingEnabled,
      deliveryEnabled: row.deliveryEnabled,
      version: row.version,
      archived: row.archivedAt !== null,
      postcodes: byArea.get(row.code) ?? [],
    }));
  }

  async listOutlines(
    market: MarketContext,
    codes: readonly string[],
  ): Promise<readonly StoredServiceAreaOutline[]> {
    if (codes.length === 0) return [];
    const rows = await this.prisma.tx(market).serviceAreaOutline.findMany({
      where: { marketId: market.marketId, tenantId: market.tenantId, areaCode: { in: [...codes] } },
      select: { areaCode: true, boundary: true, source: true },
      orderBy: { areaCode: 'asc' },
    });
    return rows.map((row) => {
      const source = row.source as unknown as BoundarySource;
      return {
        code: row.areaCode,
        boundary: row.boundary as unknown as AreaBoundary,
        source: { name: source.name, licence: source.licence, attribution: source.attribution },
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
    await tx.serviceAreaPostcode.createMany({
      data: entries.map((entry, position) => ({
        ...scope,
        id: services.ids.next<'ServiceAreaPostcode'>(),
        areaCode: area.code,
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
}
