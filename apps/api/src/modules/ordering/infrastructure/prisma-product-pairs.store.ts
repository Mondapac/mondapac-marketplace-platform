import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { ProductPairStore } from '../application/ports/product-pairs.store';
import type { ProductPairRow } from '../domain/product-pairs';

/** Rows per insert statement: well under PostgreSQL's 65535 bind-parameter limit (6 columns). */
const INSERT_CHUNK = 5000;

/**
 * {@link ProductPairStore} over `ordering.product_pairs` through the Market-scoped client
 * (`market_id` first in every filter; the read is one primary-key range).
 */
export class PrismaProductPairStore implements ProductPairStore {
  constructor(private readonly prisma: PrismaService) {}

  async replacePairs(
    market: MarketContext,
    pairs: readonly ProductPairRow[],
    computedAt: Temporal.Instant,
  ): Promise<number> {
    const tx = this.prisma.tx(market);
    await tx.orderingProductPair.deleteMany({ where: { marketId: market.marketId } });
    const stamp = new Date(computedAt.epochMilliseconds);
    const rows = pairs.map((pair) => ({
      marketId: market.marketId,
      tenantId: market.tenantId,
      productId: pair.productId,
      pairedProductId: pair.pairedProductId,
      buyers: pair.buyers,
      computedAt: stamp,
    }));
    for (let at = 0; at < rows.length; at += INSERT_CHUNK) {
      await tx.orderingProductPair.createMany({ data: rows.slice(at, at + INSERT_CHUNK) });
    }
    return rows.length;
  }

  async partnersOf(
    market: MarketContext,
    productId: Id<'Product'>,
    limit: number,
  ): Promise<readonly Id<'Product'>[]> {
    const rows = await this.prisma.tx(market).orderingProductPair.findMany({
      where: { marketId: market.marketId, productId },
      select: { pairedProductId: true },
      orderBy: [{ buyers: 'desc' }, { pairedProductId: 'asc' }],
      take: limit,
    });
    return rows.map((row) => row.pairedProductId as Id<'Product'>);
  }
}
