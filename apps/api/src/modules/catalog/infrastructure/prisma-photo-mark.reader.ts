import { Temporal, type Id, type MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { PhotoMarkOwner, PhotoMarkReader } from '../application/ports/photo-mark.reader';

/**
 * The owner of a mark number (photo studio 3g): the mark row by its key, then the photo and the
 * product by theirs, each read on its own (the mark has no foreign key: either may be gone).
 */
export class PrismaPhotoMarkReader implements PhotoMarkReader {
  constructor(private readonly prisma: PrismaService) {}

  async ownerOf(market: MarketContext, mark: number): Promise<PhotoMarkOwner | null> {
    const tx = this.prisma.tx(market);
    const row = await tx.catalogProductImageMark.findFirst({
      where: { marketId: market.marketId, mark: BigInt(mark) },
      select: { imageId: true, productId: true, createdAt: true },
    });
    if (row === null) return null;
    const image = await tx.catalogProductImage.findFirst({
      where: { marketId: market.marketId, id: row.imageId },
      select: { state: true },
    });
    const product = await tx.catalogProduct.findFirst({
      where: { marketId: market.marketId, id: row.productId },
      select: { productCode: true, scope: true, ownerSellerId: true },
    });
    const scope =
      product?.scope === 'PLATFORM' || product?.scope === 'SELLER' ? product.scope : null;
    return {
      imageId: row.imageId as Id<'ProductImage'>,
      productId: row.productId as Id<'Product'>,
      productCode: product?.productCode ?? null,
      productScope: scope,
      sellerId:
        scope === 'SELLER' && product?.ownerSellerId
          ? (product.ownerSellerId as Id<'Seller'>)
          : null,
      photoState: image === null ? 'deleted' : image.state === 'clean' ? 'clean' : 'taken-down',
      markedAt: Temporal.Instant.fromEpochMilliseconds(row.createdAt.getTime()),
    };
  }
}
