import { pickText } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { PublishedProductCardsReader } from '../application/ports/published-product-cards.reader';
import type { PublishedProductCard } from '../contracts/catalog.facade';

/**
 * {@link PublishedProductCardsReader}: the products by `(market_id, id)`, then their published
 * revisions' names, categories and first photos, and which of those photos are clean. Five
 * statements, no join, every one scoped by `market_id`. A product counts as the product page
 * counts it (`PrismaPublishedProductReader`): published, not paused, with a name.
 */
export class PrismaPublishedProductCardsReader implements PublishedProductCardsReader {
  constructor(private readonly prisma: PrismaService) {}

  async read(
    market: MarketContext,
    productIds: readonly Id<'Product'>[],
    locales: { readonly requested: string; readonly fallback: string },
  ): Promise<ReadonlyMap<Id<'Product'>, PublishedProductCard>> {
    const cards = new Map<Id<'Product'>, PublishedProductCard>();
    if (productIds.length === 0) return cards;
    const tx = this.prisma.tx(market);
    const { marketId } = market;
    const products = await tx.catalogProduct.findMany({
      where: {
        marketId,
        id: { in: [...productIds] },
        status: 'published',
        pausedAt: null,
        publishedRevisionId: { not: null },
      },
      select: { id: true, publishedRevisionId: true },
    });
    const revisionIds = products.flatMap((row) => row.publishedRevisionId ?? []);
    if (revisionIds.length === 0) return cards;
    const texts = await tx.catalogProductRevisionText.findMany({
      where: { marketId, revisionId: { in: revisionIds } },
      select: { revisionId: true, locale: true, name: true },
    });
    const namesOf = new Map<string, Record<string, string>>();
    for (const { revisionId, locale, name } of texts) {
      namesOf.set(revisionId, { ...namesOf.get(revisionId), [locale]: name });
    }
    const categories = await tx.catalogProductRevisionCategory.findMany({
      where: { marketId, revisionId: { in: revisionIds } },
      orderBy: [{ isPrimary: 'desc' }, { position: 'asc' }],
      select: { revisionId: true, categoryId: true },
    });
    // The primary category comes first, else the first by position.
    const categoryOf = new Map<string, string>();
    for (const { revisionId, categoryId } of categories) {
      if (!categoryOf.has(revisionId)) categoryOf.set(revisionId, categoryId);
    }
    const photos = await tx.catalogProductRevisionImage.findMany({
      where: { marketId, revisionId: { in: revisionIds }, position: 1 },
      select: { revisionId: true, imageId: true },
    });
    const clean =
      photos.length === 0
        ? []
        : await tx.catalogProductImage.findMany({
            where: { marketId, id: { in: photos.map((row) => row.imageId) }, state: 'clean' },
            select: { id: true },
          });
    const cleanIds = new Set(clean.map((row) => row.id));
    const photoOf = new Map(
      photos
        .filter((row) => cleanIds.has(row.imageId))
        .map((row) => [row.revisionId, row.imageId] as const),
    );
    for (const { id, publishedRevisionId } of products) {
      if (publishedRevisionId === null) continue;
      const names = namesOf.get(publishedRevisionId) ?? {};
      const name = pickText(names, locales.requested, locales.fallback);
      if (name === null) continue;
      cards.set(id as Id<'Product'>, {
        name,
        categoryId: (categoryOf.get(publishedRevisionId) ?? null) as Id<'Category'> | null,
        imageId: (photoOf.get(publishedRevisionId) ?? null) as Id<'ProductImage'> | null,
      });
    }
    return cards;
  }
}
