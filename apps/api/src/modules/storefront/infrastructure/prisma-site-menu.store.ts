import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  NewSiteMenuVersion,
  SiteMenuStore,
  SiteMenuVersionKind,
  SiteMenuVersionRecord,
} from '../application/ports/site-menu.store';
import { readStoredSiteMenu, type SiteMenu } from '../domain/site-menu';

interface Row {
  readonly version: number;
  readonly kind: string;
  readonly document: unknown;
  readonly restoredFrom: number | null;
  readonly changedAt: Date;
  readonly changedBy: string;
}

/** A row read back: its document is checked again, so a row written outside the use case is never served. */
const recordOf = (menu: SiteMenu, row: Row): SiteMenuVersionRecord => ({
  version: row.version,
  kind: row.kind as SiteMenuVersionKind,
  document: readStoredSiteMenu(menu, row.document),
  restoredFrom: row.restoredFrom,
  changedAt: Temporal.Instant.fromEpochMilliseconds(row.changedAt.getTime()),
  changedBy: row.changedBy as Id<'Account'>,
});

/**
 * {@link SiteMenuStore} on `storefront.site_menu_versions` (migration
 * `20261223230000_storefront_site_menu_versions`). Every statement goes through
 * `PrismaService.tx(market)` with `marketId` at the top level of `where`; rows are inserted once.
 */
export class PrismaSiteMenuStore implements SiteMenuStore {
  constructor(private readonly prisma: PrismaService) {}

  async latest(market: MarketContext, menu: SiteMenu): Promise<SiteMenuVersionRecord | null> {
    const row = await this.prisma.tx(market).storefrontSiteMenuVersion.findFirst({
      where: { marketId: market.marketId, menu },
      orderBy: { version: 'desc' },
    });
    return row === null ? null : recordOf(menu, row);
  }

  async published(
    market: MarketContext,
    menu: SiteMenu,
    limit: number,
  ): Promise<readonly SiteMenuVersionRecord[]> {
    const rows = await this.prisma.tx(market).storefrontSiteMenuVersion.findMany({
      where: { marketId: market.marketId, menu, kind: 'published' },
      orderBy: { version: 'desc' },
      take: limit,
    });
    return rows.map((row) => recordOf(menu, row));
  }

  async find(
    market: MarketContext,
    menu: SiteMenu,
    version: number,
  ): Promise<SiteMenuVersionRecord | null> {
    const row = await this.prisma.tx(market).storefrontSiteMenuVersion.findFirst({
      where: { marketId: market.marketId, menu, version },
    });
    return row === null ? null : recordOf(menu, row);
  }

  async append(
    market: MarketContext,
    menu: SiteMenu,
    record: NewSiteMenuVersion,
  ): Promise<boolean> {
    const created = await this.prisma.tx(market).storefrontSiteMenuVersion.createMany({
      data: [
        {
          marketId: market.marketId,
          menu,
          version: record.version,
          tenantId: market.tenantId,
          kind: record.kind,
          document: record.document as unknown as object,
          restoredFrom: record.restoredFrom,
          changedAt: new Date(record.changedAt.epochMilliseconds),
          changedBy: record.changedBy,
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1;
  }
}
