import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  NewSeoImage,
  NewSiteIconChoice,
  SeoImageStore,
  StoredSeoRendition,
} from '../application/ports/seo-image.store';
import {
  isSeoImageSize,
  type SeoImageKind,
  type SeoImageSize,
} from '../application/seo-images/seo-image';

const toDate = (instant: { readonly epochMilliseconds: number }): Date =>
  new Date(instant.epochMilliseconds);

/**
 * {@link SeoImageStore} on `storefront.seo_images`, `seo_image_renditions` and `site_icon_choices`
 * (migration `20261217010000_storefront_seo_images`). Every statement goes through
 * `PrismaService.tx(market)` with `marketId` at the top level of `where`; rows are inserted once.
 */
export class PrismaSeoImageStore implements SeoImageStore {
  constructor(private readonly prisma: PrismaService) {}

  async insert(market: MarketContext, image: NewSeoImage): Promise<void> {
    const tx = this.prisma.tx(market);
    await tx.storefrontSeoImage.create({
      data: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        id: image.id,
        kind: image.kind,
        uploaderAccountId: image.uploaderAccountId,
        pixelWidth: image.width,
        pixelHeight: image.height,
        byteSize: image.uploadedBytes,
        createdAt: toDate(image.createdAt),
      },
    });
    await tx.storefrontSeoImageRendition.createMany({
      data: image.renditions.map((rendition) => ({
        marketId: market.marketId,
        tenantId: market.tenantId,
        imageId: image.id,
        sizeCode: rendition.size,
        objectKey: rendition.objectKey,
        sha256: Uint8Array.from(rendition.sha256),
        byteSize: rendition.byteSize,
        pixelWidth: rendition.width,
        pixelHeight: rendition.height,
      })),
    });
  }

  async kindOf(market: MarketContext, imageId: string): Promise<SeoImageKind | null> {
    const row = await this.prisma.tx(market).storefrontSeoImage.findFirst({
      where: { marketId: market.marketId, id: imageId },
      select: { kind: true },
    });
    return row?.kind === 'share' || row?.kind === 'icon' ? row.kind : null;
  }

  async rendition(
    market: MarketContext,
    imageId: Id<'SeoImage'>,
    size: SeoImageSize,
  ): Promise<StoredSeoRendition | null> {
    const row = await this.prisma.tx(market).storefrontSeoImageRendition.findFirst({
      where: { marketId: market.marketId, imageId, sizeCode: size },
      select: {
        sizeCode: true,
        objectKey: true,
        sha256: true,
        byteSize: true,
        pixelWidth: true,
        pixelHeight: true,
      },
    });
    if (row === null || !isSeoImageSize(row.sizeCode)) return null;
    return {
      size: row.sizeCode,
      objectKey: row.objectKey,
      sha256: Buffer.from(row.sha256),
      byteSize: row.byteSize,
      width: row.pixelWidth,
      height: row.pixelHeight,
    };
  }

  async chooseSiteIcon(market: MarketContext, choice: NewSiteIconChoice): Promise<void> {
    await this.prisma.tx(market).storefrontSiteIconChoice.create({
      data: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        id: choice.id,
        imageId: choice.imageId,
        chosenByAccountId: choice.chosenByAccountId,
        chosenAt: toDate(choice.chosenAt),
      },
    });
  }

  async currentSiteIcon(market: MarketContext): Promise<Id<'SeoImage'> | null> {
    const row = await this.prisma.tx(market).storefrontSiteIconChoice.findFirst({
      where: { marketId: market.marketId },
      orderBy: [{ chosenAt: 'desc' }, { id: 'desc' }],
      select: { imageId: true },
    });
    return (row?.imageId ?? null) as Id<'SeoImage'> | null;
  }
}
