import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { IgnoredNameRecord, UnlinkedTextRow } from '../application/brands/unlinked-names';
import type { UnlinkedBrandNamesStore } from '../application/ports/unlinked-brand-names.store';
import type { BrandState } from '../domain/brand';
import { brandStateOf } from './prisma-brand.repository';

/** A published product shows in the list; a draft, a retired or a withdrawn one does not. */
const PUBLISHED = 'published';
/** Name keys per brand lookup, so one `IN` list stays small. */
const KEY_CHUNK = 500;

/**
 * {@link UnlinkedBrandNamesStore} on `catalog.products` (`brand_text`, `brand_text_key`, index
 * `products_market_id_brand_text_key_idx`), `catalog.ignored_brand_names` and the brand tables.
 * Product and ignored rows are read and written for the unit's Market only; brand rows are exempt
 * from the market scope.
 */
export class PrismaUnlinkedBrandNamesStore implements UnlinkedBrandNamesStore {
  constructor(private readonly prisma: PrismaService) {}

  async textRows(market: MarketContext, limit: number): Promise<readonly UnlinkedTextRow[]> {
    const rows = await this.prisma.tx(market).catalogProduct.groupBy({
      by: ['brandTextKey', 'brandText', 'ownerSellerId'],
      where: {
        marketId: market.marketId,
        status: PUBLISHED,
        brandId: null,
        brandTextKey: { not: null },
      },
      _count: { _all: true },
      orderBy: [{ brandTextKey: 'asc' }, { brandText: 'asc' }, { ownerSellerId: 'asc' }],
      take: limit,
    });
    return rows.flatMap((row) =>
      row.brandTextKey === null || row.brandText === null
        ? []
        : [
            {
              nameKey: row.brandTextKey,
              text: row.brandText,
              sellerId: row.ownerSellerId,
              productCount: row._count._all,
            },
          ],
    );
  }

  async ignored(market: MarketContext): Promise<ReadonlyMap<string, IgnoredNameRecord>> {
    const rows = await this.prisma.tx(market).catalogIgnoredBrandName.findMany({
      where: { marketId: market.marketId },
      select: { nameKey: true, name: true, createdAt: true },
    });
    return new Map(
      rows.map((row) => [
        row.nameKey,
        { nameKey: row.nameKey, name: row.name, ignoredAt: row.createdAt.toISOString() },
      ]),
    );
  }

  async closestBrands(
    market: MarketContext,
    groups: readonly { readonly nameKey: string; readonly spellings: readonly string[] }[],
  ): Promise<ReadonlyMap<string, BrandState>> {
    const found = new Map<string, BrandState>();
    if (groups.length === 0) return found;
    const tx = this.prisma.tx(market);
    const keys = [...new Set(groups.map((group) => group.nameKey))];
    for (let start = 0; start < keys.length; start += KEY_CHUNK) {
      const rows = await tx.catalogBrand.findMany({
        where: { status: 'active', nameKey: { in: keys.slice(start, start + KEY_CHUNK) } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      for (const row of rows) {
        if (!found.has(row.nameKey)) found.set(row.nameKey, brandStateOf(row));
      }
    }
    const rest = groups.filter((group) => !found.has(group.nameKey));
    const spellings = [...new Set(rest.flatMap((group) => group.spellings))];
    if (spellings.length === 0) return found;
    const aliases = await tx.catalogBrandAlias.findMany({
      where: {
        brand: { status: 'active' },
        OR: spellings.map((spelling) => ({ alias: { equals: spelling, mode: 'insensitive' } })),
      },
      orderBy: [{ createdAt: 'asc' }, { brandId: 'asc' }],
      include: { brand: true },
    });
    for (const group of rest) {
      const lower = new Set(group.spellings.map((spelling) => spelling.toLowerCase()));
      const alias = aliases.find((row) => lower.has(row.alias.toLowerCase()));
      if (alias !== undefined) found.set(group.nameKey, brandStateOf(alias.brand));
    }
    return found;
  }

  async spellingsOf(
    market: MarketContext,
    nameKey: string,
    limit: number,
  ): Promise<readonly string[]> {
    const rows = await this.prisma.tx(market).catalogProduct.findMany({
      where: {
        marketId: market.marketId,
        brandId: null,
        brandTextKey: nameKey,
        publishedRevisionId: { not: null },
      },
      distinct: ['brandText'],
      orderBy: { brandText: 'asc' },
      take: limit,
      select: { brandText: true },
    });
    return rows.flatMap((row) => (row.brandText === null ? [] : [row.brandText]));
  }

  async linkByKey(market: MarketContext, brandId: Id<'Brand'>, nameKey: string): Promise<number> {
    const { count } = await this.prisma.tx(market).catalogProduct.updateMany({
      where: {
        marketId: market.marketId,
        brandId: null,
        brandTextKey: nameKey,
        publishedRevisionId: { not: null },
      },
      data: { brandId },
    });
    return count;
  }

  async ignore(
    market: MarketContext,
    names: readonly { readonly id: string; readonly nameKey: string; readonly name: string }[],
    input: { readonly accountId: Id<'Account'>; readonly now: Temporal.Instant },
  ): Promise<readonly { readonly id: string; readonly nameKey: string }[]> {
    if (names.length === 0) return [];
    const tx = this.prisma.tx(market);
    const before = await tx.catalogIgnoredBrandName.findMany({
      where: { marketId: market.marketId, nameKey: { in: names.map((name) => name.nameKey) } },
      select: { nameKey: true },
    });
    const taken = new Set(before.map((row) => row.nameKey));
    const fresh = names.filter((name) => !taken.has(name.nameKey));
    if (fresh.length === 0) return [];
    // A second admin may set the same name aside meanwhile: the unique key skips it.
    await tx.catalogIgnoredBrandName.createMany({
      data: fresh.map((name) => ({
        id: name.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        nameKey: name.nameKey,
        name: name.name,
        ignoredByAccountId: input.accountId,
        createdAt: new Date(input.now.epochMilliseconds),
      })),
      skipDuplicates: true,
    });
    const written = await tx.catalogIgnoredBrandName.findMany({
      where: { marketId: market.marketId, id: { in: fresh.map((name) => name.id) } },
      select: { id: true, nameKey: true },
    });
    return written;
  }

  async unignore(
    market: MarketContext,
    nameKeys: readonly string[],
  ): Promise<readonly { readonly id: string; readonly nameKey: string }[]> {
    if (nameKeys.length === 0) return [];
    const tx = this.prisma.tx(market);
    const rows = await tx.catalogIgnoredBrandName.findMany({
      where: { marketId: market.marketId, nameKey: { in: [...nameKeys] } },
      select: { id: true, nameKey: true },
    });
    if (rows.length === 0) return [];
    await tx.catalogIgnoredBrandName.deleteMany({
      where: { marketId: market.marketId, id: { in: rows.map((row) => row.id) } },
    });
    return rows;
  }
}
