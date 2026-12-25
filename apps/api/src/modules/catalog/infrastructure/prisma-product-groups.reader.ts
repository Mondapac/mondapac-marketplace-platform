import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { CategoryPathsReader } from '../application/ports/category-paths.reader';
import type {
  ProductGroups,
  ProductGroupsReader,
} from '../application/ports/product-groups.reader';

/** Merges followed back from one category or brand; a longer chain is not followed further. */
const MAX_MERGE_HOPS = 16;

/**
 * {@link ProductGroupsReader}: the products by their `(market_id, id)` key, the categories of their
 * published revisions, the live paths of those (`CategoryPathsReader`, one statement per level),
 * and last the categories and brands that were merged into what was found, so a caller that still
 * holds the id of a merged one finds its products under the one that took them.
 */
export class PrismaProductGroupsReader implements ProductGroupsReader {
  constructor(
    private readonly prisma: PrismaService,
    private readonly paths: CategoryPathsReader,
  ) {}

  async read(
    market: MarketContext,
    productIds: readonly Id<'Product'>[],
  ): Promise<ReadonlyMap<Id<'Product'>, ProductGroups>> {
    if (productIds.length === 0) return new Map();
    const { marketId } = market;
    const tx = this.prisma.tx(market);
    const products = await tx.catalogProduct.findMany({
      where: {
        marketId,
        id: { in: [...productIds] },
        status: 'published',
        publishedRevisionId: { not: null },
      },
      select: { id: true, brandId: true, publishedRevisionId: true },
    });
    if (products.length === 0) return new Map();
    const named = await tx.catalogProductRevisionCategory.findMany({
      where: {
        marketId,
        revisionId: { in: products.map((product) => product.publishedRevisionId as string) },
      },
      select: { revisionId: true, categoryId: true },
    });
    const categoriesOf = new Map<string, string[]>();
    for (const row of named) {
      categoriesOf.set(row.revisionId, [
        ...(categoriesOf.get(row.revisionId) ?? []),
        row.categoryId,
      ]);
    }
    const paths = await this.paths.livePathsMany(
      market,
      products.map((product) => categoriesOf.get(product.publishedRevisionId as string) ?? []),
    );
    const categories = await withMerged(
      paths.flat(2),
      async (into) =>
        await tx.catalogPlatformCategory.findMany({
          where: { marketId, mergedIntoId: { in: into } },
          select: { id: true, mergedIntoId: true },
        }),
    );
    const brands = await withMerged(
      products.flatMap((product) => (product.brandId === null ? [] : [product.brandId])),
      async (into) =>
        await tx.catalogBrand.findMany({
          where: { mergedIntoId: { in: into } },
          select: { id: true, mergedIntoId: true },
        }),
    );
    return new Map(
      products.map((product, index) => [
        product.id as Id<'Product'>,
        {
          categoryIds: [
            ...new Set((paths[index] ?? []).flat().flatMap((id) => categories(id))),
          ] as Id<'Category'>[],
          brandIds: (product.brandId === null ? [] : brands(product.brandId)) as Id<'Brand'>[],
        },
      ]),
    );
  }
}

/** Each of `ids` with everything merged into it, read one statement per hop. */
async function withMerged(
  ids: readonly string[],
  mergedInto: (
    into: string[],
  ) => Promise<readonly { readonly id: string; readonly mergedIntoId: string | null }[]>,
): Promise<(id: string) => readonly string[]> {
  const sources = new Map<string, string[]>();
  const seen = new Set(ids);
  let ask = [...seen];
  for (let hop = 0; ask.length > 0 && hop < MAX_MERGE_HOPS; hop += 1) {
    const rows = (await mergedInto(ask)).filter((row) => !seen.has(row.id));
    for (const row of rows) {
      seen.add(row.id);
      const target = row.mergedIntoId as string;
      sources.set(target, [...(sources.get(target) ?? []), row.id]);
    }
    ask = rows.map((row) => row.id);
  }
  const all = (id: string): readonly string[] => [id, ...(sources.get(id) ?? []).flatMap(all)];
  return all;
}
