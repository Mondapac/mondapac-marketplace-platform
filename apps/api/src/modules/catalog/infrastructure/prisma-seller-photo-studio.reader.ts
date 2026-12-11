import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  SellerPhotoStudioCounts,
  SellerPhotoStudioReader,
} from '../application/ports/seller-photo-studio.reader';

/**
 * The photo studio's counts for one seller: seven counts over the clean photos of the seller's own
 * products (`product_images` by its (market, product) index through the product's owner index), each
 * a plain `count` with a relation filter; no row is read. The rows are made disjoint here, in the
 * order the port lists them, so a photo is counted once.
 */
export class PrismaSellerPhotoStudioReader implements SellerPhotoStudioReader {
  constructor(private readonly prisma: PrismaService) {}

  async counts(market: MarketContext, sellerId: Id<'Seller'>): Promise<SellerPhotoStudioCounts> {
    const tx = this.prisma.tx(market);
    const own = {
      marketId: market.marketId,
      state: 'clean',
      product: { scope: 'SELLER', ownerSellerId: sellerId },
    } as const;
    const original = { studioChoices: { some: { choice: 'original' } } } as const;
    const notOriginal = { studioChoices: { none: { choice: 'original' } } } as const;
    const photos = await tx.catalogProductImage.count({ where: own });
    const originalCount = await tx.catalogProductImage.count({ where: { ...own, ...original } });
    const originalForced = await tx.catalogProductImage.count({
      where: { ...own, studioChoices: { some: { choice: 'original', originalForced: true } } },
    });
    const studio = await tx.catalogProductImage.count({
      where: { ...own, ...notOriginal, studioRenditions: { some: {} } },
    });
    const noSet = { ...own, ...notOriginal, studioRenditions: { none: {} } } as const;
    const processing = await tx.catalogProductImage.count({
      where: { ...noSet, studioJobs: { some: { status: { in: ['queued', 'running'] } } } },
    });
    const failed = await tx.catalogProductImage.count({
      where: {
        ...noSet,
        studioJobs: { some: { status: 'failed' }, none: { status: { in: ['queued', 'running'] } } },
      },
    });
    return {
      photos,
      original: originalCount,
      originalForced,
      studio,
      processing,
      failed,
      waiting: Math.max(0, photos - originalCount - studio - processing - failed),
    };
  }
}
