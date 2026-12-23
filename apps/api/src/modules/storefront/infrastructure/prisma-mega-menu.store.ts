import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  MegaMenuRecord,
  MegaMenuStamp,
  MegaMenuStore,
  MegaMenuVersionKind,
  MegaMenuVersionRecord,
  NewMegaMenuVersion,
} from '../application/ports/mega-menu.store';
import { MENU_LIMITS, readStoredMenu } from '../domain/mega-menu';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date) => Temporal.Instant.fromEpochMilliseconds(date.getTime());

interface MenuRow {
  readonly id: string;
  readonly name: string;
  readonly version: number;
  readonly publishedVersion: number | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly updatedBy: string;
}

const menuOf = (row: MenuRow): MegaMenuRecord => ({
  id: row.id as Id<'StorefrontMegaMenu'>,
  name: row.name,
  version: row.version,
  publishedVersion: row.publishedVersion,
  createdAt: toInstant(row.createdAt),
  updatedAt: toInstant(row.updatedAt),
  updatedBy: row.updatedBy as Id<'Account'>,
});

interface VersionRow {
  readonly version: number;
  readonly kind: string;
  readonly document: unknown;
  readonly restoredFrom: number | null;
  readonly changedAt: Date;
  readonly changedBy: string;
}

/** A row read back: its document is checked again, so a row written outside the use case is never served. */
const versionOf = (row: VersionRow): MegaMenuVersionRecord => ({
  version: row.version,
  kind: row.kind as MegaMenuVersionKind,
  document: readStoredMenu(row.document),
  restoredFrom: row.restoredFrom,
  changedAt: toInstant(row.changedAt),
  changedBy: row.changedBy as Id<'Account'>,
});

/**
 * {@link MegaMenuStore} on `storefront.mega_menus` and `mega_menu_versions` (migration
 * `20261223160000_storefront_mega_menus`). Every statement goes through `PrismaService.tx(market)`
 * with `marketId` at the top level of `where`.
 */
export class PrismaMegaMenuStore implements MegaMenuStore {
  constructor(private readonly prisma: PrismaService) {}

  async list(market: MarketContext): Promise<readonly MegaMenuRecord[]> {
    const rows = await this.prisma.tx(market).storefrontMegaMenu.findMany({
      where: { marketId: market.marketId, archivedAt: null },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: MENU_LIMITS.menus,
    });
    return rows.map(menuOf);
  }

  async newestVersions(
    market: MarketContext,
    menus: readonly MegaMenuRecord[],
  ): Promise<ReadonlyMap<string, MegaMenuVersionRecord>> {
    if (menus.length === 0) return new Map();
    const rows = await this.prisma.tx(market).storefrontMegaMenuVersion.findMany({
      where: {
        marketId: market.marketId,
        OR: menus.map((menu) => ({ menuId: menu.id, version: menu.version })),
      },
      take: menus.length,
    });
    return new Map(rows.map((row) => [row.menuId, versionOf(row)]));
  }

  async find(market: MarketContext, id: Id<'StorefrontMegaMenu'>): Promise<MegaMenuRecord | null> {
    const row = await this.prisma.tx(market).storefrontMegaMenu.findFirst({
      where: { marketId: market.marketId, id, archivedAt: null },
    });
    return row === null ? null : menuOf(row);
  }

  async findVersion(
    market: MarketContext,
    id: Id<'StorefrontMegaMenu'>,
    version: number,
  ): Promise<MegaMenuVersionRecord | null> {
    const row = await this.prisma.tx(market).storefrontMegaMenuVersion.findFirst({
      where: { marketId: market.marketId, menuId: id, version },
    });
    return row === null ? null : versionOf(row);
  }

  async published(
    market: MarketContext,
    id: Id<'StorefrontMegaMenu'>,
    limit: number,
  ): Promise<readonly MegaMenuVersionRecord[]> {
    const rows = await this.prisma.tx(market).storefrontMegaMenuVersion.findMany({
      where: { marketId: market.marketId, menuId: id, kind: 'published' },
      orderBy: { version: 'desc' },
      take: limit,
    });
    return rows.map(versionOf);
  }

  async create(
    market: MarketContext,
    menu: { readonly id: Id<'StorefrontMegaMenu'>; readonly name: string },
    first: NewMegaMenuVersion,
  ): Promise<'created' | 'full' | 'busy'> {
    const tx = this.prisma.tx(market);
    const taken = await tx.storefrontMegaMenu.findMany({
      where: { marketId: market.marketId, archivedAt: null },
      select: { slot: true },
      take: MENU_LIMITS.menus,
    });
    const used = new Set(taken.map((row) => row.slot));
    const slot = Array.from({ length: MENU_LIMITS.menus }, (_, index) => index + 1).find(
      (place) => !used.has(place),
    );
    if (slot === undefined) return 'full';
    const at = toDate(first.changedAt);
    // Another unit that takes the same place first leaves this insert with no row.
    const created = await tx.storefrontMegaMenu.createMany({
      data: [
        {
          id: menu.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          name: menu.name,
          slot,
          version: first.version,
          publishedVersion: null,
          archivedAt: null,
          createdAt: at,
          createdBy: first.changedBy,
          updatedAt: at,
          updatedBy: first.changedBy,
        },
      ],
      skipDuplicates: true,
    });
    if (created.count !== 1) return 'busy';
    return (await this.insertVersion(market, menu.id, first)) ? 'created' : 'busy';
  }

  async append(
    market: MarketContext,
    id: Id<'StorefrontMegaMenu'>,
    expected: number,
    record: NewMegaMenuVersion,
  ): Promise<boolean> {
    if (!(await this.insertVersion(market, id, record))) return false;
    const moved = await this.prisma.tx(market).storefrontMegaMenu.updateMany({
      where: { marketId: market.marketId, id, version: expected, archivedAt: null },
      data: {
        version: record.version,
        ...(record.kind === 'published' ? { publishedVersion: record.version } : {}),
        updatedAt: toDate(record.changedAt),
        updatedBy: record.changedBy,
      },
    });
    return moved.count === 1;
  }

  async rename(
    market: MarketContext,
    id: Id<'StorefrontMegaMenu'>,
    name: string,
    stamp: MegaMenuStamp,
  ): Promise<boolean> {
    const renamed = await this.prisma.tx(market).storefrontMegaMenu.updateMany({
      where: { marketId: market.marketId, id, archivedAt: null },
      data: { name, updatedAt: toDate(stamp.at), updatedBy: stamp.by },
    });
    return renamed.count === 1;
  }

  async archive(
    market: MarketContext,
    id: Id<'StorefrontMegaMenu'>,
    expected: number,
    stamp: MegaMenuStamp,
  ): Promise<boolean> {
    const at = toDate(stamp.at);
    const archived = await this.prisma.tx(market).storefrontMegaMenu.updateMany({
      where: { marketId: market.marketId, id, version: expected, archivedAt: null },
      data: { archivedAt: at, updatedAt: at, updatedBy: stamp.by },
    });
    return archived.count === 1;
  }

  /** False when the version exists already (a concurrent change won). */
  private async insertVersion(
    market: MarketContext,
    id: Id<'StorefrontMegaMenu'>,
    record: NewMegaMenuVersion,
  ): Promise<boolean> {
    const created = await this.prisma.tx(market).storefrontMegaMenuVersion.createMany({
      data: [
        {
          marketId: market.marketId,
          menuId: id,
          version: record.version,
          tenantId: market.tenantId,
          kind: record.kind,
          document: record.document as unknown as object,
          restoredFrom: record.restoredFrom,
          changedAt: toDate(record.changedAt),
          changedBy: record.changedBy,
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1;
  }
}
