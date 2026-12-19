import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  BrandImageFacts,
  BrandImageStore,
  NewBrandImage,
  StoredBrandRendition,
} from '../application/ports/brand-image.store';
import {
  BRAND_IMAGE_FORMATS,
  isBrandImageSize,
  isBrandImageSlot,
  type BrandImageFormat,
  type BrandImageSize,
} from '../domain/brand-image';

const toDate = (instant: { readonly epochMilliseconds: number }): Date =>
  new Date(instant.epochMilliseconds);

/**
 * {@link BrandImageStore} on `catalog.brand_images` and `brand_image_renditions` (migration
 * `20261219040000_catalog_brand_images`). Both models are exempt from the market scope (a brand is
 * shared by every Market); the statements still run in the open unit through
 * `PrismaService.tx(market)`. Every row is inserted once and never changed.
 */
export class PrismaBrandImageStore implements BrandImageStore {
  constructor(private readonly prisma: PrismaService) {}

  async insert(market: MarketContext, image: NewBrandImage): Promise<void> {
    const tx = this.prisma.tx(market);
    await tx.catalogBrandImage.create({
      data: {
        id: image.id,
        slot: image.slot,
        uploaderAccountId: image.uploaderAccountId,
        pixelWidth: image.width,
        pixelHeight: image.height,
        byteSize: image.uploadedBytes,
        createdAt: toDate(image.createdAt),
      },
    });
    await tx.catalogBrandImageRendition.createMany({
      data: image.renditions.map((rendition) => ({
        imageId: image.id,
        sizeCode: rendition.size,
        formatCode: rendition.format,
        objectKey: rendition.objectKey,
        sha256: Uint8Array.from(rendition.sha256),
        byteSize: rendition.byteSize,
        pixelWidth: rendition.width,
        pixelHeight: rendition.height,
      })),
    });
  }

  async facts(
    market: MarketContext,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, BrandImageFacts>> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Map();
    const rows = await this.prisma.tx(market).catalogBrandImage.findMany({
      where: { id: { in: unique } },
      select: { id: true, slot: true, pixelWidth: true, pixelHeight: true },
    });
    const found = new Map<string, BrandImageFacts>();
    for (const row of rows) {
      if (!isBrandImageSlot(row.slot)) continue;
      found.set(row.id, {
        id: row.id,
        slot: row.slot,
        width: row.pixelWidth,
        height: row.pixelHeight,
      });
    }
    return found;
  }

  async rendition(
    market: MarketContext,
    imageId: Id<'BrandImage'>,
    size: BrandImageSize,
    format: BrandImageFormat,
  ): Promise<StoredBrandRendition | null> {
    const row = await this.prisma.tx(market).catalogBrandImageRendition.findUnique({
      where: { imageId_sizeCode_formatCode: { imageId, sizeCode: size, formatCode: format } },
    });
    if (row === null || !isBrandImageSize(row.sizeCode)) return null;
    const stored = BRAND_IMAGE_FORMATS.find((candidate) => candidate === row.formatCode);
    if (stored === undefined) return null;
    return {
      size: row.sizeCode,
      format: stored,
      objectKey: row.objectKey,
      sha256: Buffer.from(row.sha256),
      byteSize: row.byteSize,
      width: row.pixelWidth,
      height: row.pixelHeight,
    };
  }
}
