import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { ImageFormat } from '../../../platform/images/image-pipeline';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  ListedSlideImage,
  NewSlideImage,
  SlideImageFacts,
  SlideImageShape,
  SlideImageStore,
  StoredSlideRendition,
} from '../application/ports/slide-image.store';
import { isSlideImageSize, type SlideImageSize } from '../application/slide-images/slide-image';

const toDate = (instant: { readonly epochMilliseconds: number }): Date =>
  new Date(instant.epochMilliseconds);

/**
 * {@link SlideImageStore} on `storefront.slide_images` and `slide_image_renditions` (migration
 * `20261106220000_storefront_slide_images`). Every statement goes through `PrismaService.tx(market)`
 * with `marketId` at the top level of `where`; rows are inserted once and never changed.
 */
export class PrismaSlideImageStore implements SlideImageStore {
  constructor(private readonly prisma: PrismaService) {}

  async insert(market: MarketContext, image: NewSlideImage): Promise<void> {
    const tx = this.prisma.tx(market);
    await tx.storefrontSlideImage.create({
      data: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        id: image.id,
        uploaderAccountId: image.uploaderAccountId,
        hasMobile: image.hasMobile,
        pixelWidth: image.width,
        pixelHeight: image.height,
        popupWidth: image.popup?.width ?? null,
        popupHeight: image.popup?.height ?? null,
        byteSize: image.uploadedBytes,
        createdAt: toDate(image.createdAt),
      },
    });
    await tx.storefrontSlideImageRendition.createMany({
      data: image.renditions.map((rendition) => ({
        marketId: market.marketId,
        tenantId: market.tenantId,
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

  async existing(
    market: MarketContext,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, SlideImageFacts>> {
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.tx(market).storefrontSlideImage.findMany({
      where: { marketId: market.marketId, id: { in: [...ids] } },
      select: { id: true, hasMobile: true, popupWidth: true, popupHeight: true },
    });
    return new Map(
      rows.map(({ id, hasMobile, popupWidth, popupHeight }) => [
        id,
        {
          hasMobile,
          popup:
            popupWidth === null || popupHeight === null
              ? null
              : { width: popupWidth, height: popupHeight },
        },
      ]),
    );
  }

  /** Ids are UUID v7, so their order is the order of upload and the primary key serves the read. */
  async list(
    market: MarketContext,
    {
      before,
      limit,
      shape,
    }: {
      readonly before: Id<'SlideImage'> | null;
      readonly limit: number;
      readonly shape: SlideImageShape | null;
    },
  ): Promise<readonly ListedSlideImage[]> {
    const rows = await this.prisma.tx(market).storefrontSlideImage.findMany({
      where: {
        marketId: market.marketId,
        ...(before === null ? {} : { id: { lt: before } }),
        ...(shape === 'mobile' ? { hasMobile: true } : {}),
        ...(shape === 'popup' ? { popupWidth: { not: null } } : {}),
        ...(shape === 'wide' ? { hasMobile: false, popupWidth: null } : {}),
      },
      orderBy: { id: 'desc' },
      take: limit,
      select: {
        id: true,
        hasMobile: true,
        popupWidth: true,
        pixelWidth: true,
        pixelHeight: true,
        createdAt: true,
      },
    });
    return rows.map((row) => ({
      id: row.id as Id<'SlideImage'>,
      hasMobile: row.hasMobile,
      hasPopup: row.popupWidth !== null,
      width: row.pixelWidth,
      height: row.pixelHeight,
      createdAt: Temporal.Instant.fromEpochMilliseconds(row.createdAt.getTime()),
    }));
  }

  async rendition(
    market: MarketContext,
    imageId: Id<'SlideImage'>,
    size: SlideImageSize,
    format: ImageFormat = 'jpeg',
  ): Promise<StoredSlideRendition | null> {
    const tx = this.prisma.tx(market);
    const select = {
      sizeCode: true,
      formatCode: true,
      objectKey: true,
      sha256: true,
      byteSize: true,
      pixelWidth: true,
      pixelHeight: true,
    } as const;
    // The format asked for, or the JPEG of that size when the image was made before the other formats.
    const row =
      (format === 'jpeg'
        ? null
        : await tx.storefrontSlideImageRendition.findFirst({
            where: { marketId: market.marketId, imageId, sizeCode: size, formatCode: format },
            select,
          })) ??
      (await tx.storefrontSlideImageRendition.findFirst({
        where: { marketId: market.marketId, imageId, sizeCode: size, formatCode: 'jpeg' },
        select,
      }));
    if (row === null || !isSlideImageSize(row.sizeCode)) return null;
    return {
      size: row.sizeCode,
      format: row.formatCode === 'webp' || row.formatCode === 'avif' ? row.formatCode : 'jpeg',
      objectKey: row.objectKey,
      sha256: Buffer.from(row.sha256),
      byteSize: row.byteSize,
      width: row.pixelWidth,
      height: row.pixelHeight,
    };
  }
}
