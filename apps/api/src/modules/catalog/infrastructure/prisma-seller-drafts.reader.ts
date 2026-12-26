import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { SellerDraftsReader } from '../application/ports/seller-drafts.reader';
import type { SellerProductDraftWork } from '../contracts/catalog-seller-drafts.facade';

/** {@link SellerDraftsReader}, each read on its index by seller and scoped by `market_id`. */
export class PrismaSellerDraftsReader implements SellerDraftsReader {
  constructor(private readonly prisma: PrismaService) {}

  async workOf(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, SellerProductDraftWork>> {
    if (sellerIds.length === 0) return new Map();
    const tx = this.prisma.tx(market);
    const products = await tx.catalogProduct.findMany({
      where: { marketId: market.marketId, ownerSellerId: { in: [...sellerIds] } },
      select: {
        ownerSellerId: true,
        status: true,
        lastChangedAt: true,
        pendingSubmittedAt: true,
        publishedRevisionId: true,
        workingCopy: { select: { lastSavedAt: true } },
        images: { select: { createdAt: true }, orderBy: { createdAt: 'desc' }, take: 1 },
      },
    });
    // A drafting seller's only Offers stand on its own drafts and were never sent.
    const beyond = await tx.catalogOffer.groupBy({
      by: ['sellerId'],
      where: {
        marketId: market.marketId,
        sellerId: { in: [...sellerIds] },
        OR: [
          { submittedAt: { not: null } },
          { firstPublishedAt: { not: null } },
          { product: { scope: 'PLATFORM' } },
        ],
      },
    });
    const work = new Map<Id<'Seller'>, SellerProductDraftWork>();
    for (const row of products) {
      const sellerId = row.ownerSellerId as Id<'Seller'>;
      const known = work.get(sellerId);
      const last = Math.max(
        row.lastChangedAt.getTime(),
        row.workingCopy?.lastSavedAt.getTime() ?? 0,
        row.images[0]?.createdAt.getTime() ?? 0,
        known?.lastWorkAt?.epochMilliseconds ?? 0,
      );
      work.set(sellerId, {
        lastWorkAt: Temporal.Instant.fromEpochMilliseconds(last),
        beyondDraft:
          known?.beyondDraft === true ||
          !['draft', 'discarded'].includes(row.status) ||
          row.pendingSubmittedAt !== null ||
          row.publishedRevisionId !== null,
      });
    }
    for (const row of beyond) {
      const sellerId = row.sellerId as Id<'Seller'>;
      work.set(sellerId, {
        lastWorkAt: work.get(sellerId)?.lastWorkAt ?? null,
        beyondDraft: true,
      });
    }
    return work;
  }

  async productsOf(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    after: Id<'Product'> | null,
    limit: number,
  ): Promise<readonly Id<'Product'>[]> {
    const rows = await this.prisma.tx(market).catalogProduct.findMany({
      where: {
        marketId: market.marketId,
        ownerSellerId: sellerId,
        ...(after === null ? {} : { id: { gt: after } }),
      },
      orderBy: { id: 'asc' },
      take: limit,
      select: { id: true },
    });
    return rows.map((row) => row.id as Id<'Product'>);
  }
}
