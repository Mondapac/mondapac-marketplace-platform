import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { PickedLinkFacts, ProductLinksStore } from '../application/ports/product-links.store';
import type { ProductScope, ProductStatus } from '../domain/product';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/**
 * {@link ProductLinksStore} on `catalog.product_links` (migration
 * `20261222160000_catalog_product_links`). Every statement goes through `PrismaService.tx(market)`
 * with `marketId` at the top level of `where`. A list holds at most 12 rows, so each read is one
 * small indexed statement.
 */
export class PrismaProductLinksStore implements ProductLinksStore {
  constructor(private readonly prisma: PrismaService) {}

  async factsOf(
    market: MarketContext,
    ids: readonly Id<'Product'>[],
    locale: string,
  ): Promise<readonly PickedLinkFacts[]> {
    if (ids.length === 0) return [];
    const texts = { where: { locale }, select: { name: true } } as const;
    const rows = await this.prisma.tx(market).catalogProduct.findMany({
      where: { marketId: market.marketId, id: { in: [...ids] } },
      select: {
        id: true,
        productCode: true,
        scope: true,
        status: true,
        pausedAt: true,
        publishedRevision: { select: { texts } },
        pendingRevision: { select: { texts } },
      },
    });
    return rows.map((row) => ({
      productId: row.id as Id<'Product'>,
      productCode: row.productCode,
      scope: row.scope as ProductScope,
      status: row.status as ProductStatus,
      paused: row.pausedAt !== null,
      name: row.publishedRevision?.texts[0]?.name ?? row.pendingRevision?.texts[0]?.name ?? null,
    }));
  }

  async linkedIdsOf(
    market: MarketContext,
    productId: Id<'Product'>,
  ): Promise<readonly Id<'Product'>[]> {
    const rows = await this.prisma.tx(market).catalogProductLink.findMany({
      where: { marketId: market.marketId, productId },
      select: { linkedProductId: true },
      orderBy: { position: 'asc' },
    });
    return rows.map((row) => row.linkedProductId as Id<'Product'>);
  }

  async liveLinkedIdsOf(
    market: MarketContext,
    productId: Id<'Product'>,
  ): Promise<readonly Id<'Product'>[]> {
    const rows = await this.prisma.tx(market).catalogProductLink.findMany({
      where: {
        marketId: market.marketId,
        productId,
        product: { status: 'published', pausedAt: null },
        linkedProduct: { status: 'published', pausedAt: null },
      },
      select: { linkedProductId: true },
      orderBy: { position: 'asc' },
    });
    return rows.map((row) => row.linkedProductId as Id<'Product'>);
  }

  async replace(
    market: MarketContext,
    productId: Id<'Product'>,
    linked: readonly Id<'Product'>[],
    accountId: Id<'Account'>,
    now: Temporal.Instant,
  ): Promise<readonly Id<'Product'>[]> {
    const tx = this.prisma.tx(market);
    const before = await this.linkedIdsOf(market, productId);
    // Rows are never updated (the grant has no UPDATE): the list goes and comes back in its new
    // order. The caller runs serializable, so two overlapping saves cannot mix.
    await tx.catalogProductLink.deleteMany({ where: { marketId: market.marketId, productId } });
    if (linked.length > 0) {
      await tx.catalogProductLink.createMany({
        data: linked.map((linkedProductId, position) => ({
          marketId: market.marketId,
          tenantId: market.tenantId,
          productId,
          linkedProductId,
          position,
          createdBy: accountId,
          createdAt: toDate(now),
        })),
      });
    }
    return before;
  }
}
