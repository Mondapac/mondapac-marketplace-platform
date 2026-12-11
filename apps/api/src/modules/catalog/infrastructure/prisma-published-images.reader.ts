import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { PublishedImagesReader } from '../application/ports/published-images.reader';
import type {
  PublicPhotoSize,
  RenditionFormat,
} from '../application/ports/product-image.repository';
import type { PublishedImageRef } from '../contracts/catalog.facade';

/**
 * {@link PublishedImagesReader}: the product by `(market_id, id)` with status `published`, then the
 * published revision's photo rows and their states (and, for one rendition, its stored key). No
 * join across modules; every statement is scoped by `market_id`; nothing of a draft or pending
 * revision is read.
 */
export class PrismaPublishedImagesReader implements PublishedImagesReader {
  constructor(private readonly prisma: PrismaService) {}

  async imagesOf(
    market: MarketContext,
    productIds: readonly Id<'Product'>[],
    perProduct: number,
  ): Promise<ReadonlyMap<Id<'Product'>, readonly PublishedImageRef[]>> {
    const result = new Map<Id<'Product'>, readonly PublishedImageRef[]>();
    if (productIds.length === 0) return result;
    const tx = this.prisma.tx(market);
    const products = await tx.catalogProduct.findMany({
      where: {
        marketId: market.marketId,
        id: { in: [...productIds] },
        status: 'published',
        pausedAt: null,
        publishedRevisionId: { not: null },
      },
      select: { id: true, publishedRevisionId: true },
    });
    const revisionOf = new Map<string, string>();
    for (const row of products) {
      if (row.publishedRevisionId !== null) revisionOf.set(row.publishedRevisionId, row.id);
    }
    if (revisionOf.size === 0) return result;
    const rows = await tx.catalogProductRevisionImage.findMany({
      where: {
        marketId: market.marketId,
        revisionId: { in: [...revisionOf.keys()] },
        // The revision's own product, so a photo row of another product never matches.
        productId: { in: [...revisionOf.values()] },
        image: { is: { marketId: market.marketId, state: 'clean' } },
      },
      orderBy: [{ revisionId: 'asc' }, { position: 'asc' }],
      select: {
        revisionId: true,
        productId: true,
        imageId: true,
        image: {
          select: {
            pixelWidth: true,
            pixelHeight: true,
            studioChoices: { select: { choice: true } },
            // The studio version's largest JPEG of finished jobs (the newest set is picked below).
            studioRenditions: {
              where: { sizeCode: 'large', formatCode: 'jpeg', job: { is: { status: 'done' } } },
              select: { pixelWidth: true, pixelHeight: true, job: { select: { createdAt: true } } },
            },
          },
        },
      },
      take: revisionOf.size * (perProduct * 2),
    });
    const lists = new Map<Id<'Product'>, PublishedImageRef[]>();
    for (const row of rows) {
      if (revisionOf.get(row.revisionId) !== row.productId) continue;
      const productId = row.productId as Id<'Product'>;
      const list = lists.get(productId) ?? [];
      if (list.length >= perProduct) continue;
      // The shop shows the studio version unless the Original was chosen; its size is square.
      const studio =
        row.image.studioChoices[0]?.choice === 'original'
          ? undefined
          : newestOf(row.image.studioRenditions);
      list.push({
        imageId: row.imageId as Id<'ProductImage'>,
        width: studio?.pixelWidth ?? row.image.pixelWidth,
        height: studio?.pixelHeight ?? row.image.pixelHeight,
      });
      lists.set(productId, list);
    }
    for (const [productId, list] of lists) result.set(productId, list);
    return result;
  }

  async renditionKey(
    market: MarketContext,
    productId: Id<'Product'>,
    imageId: Id<'ProductImage'>,
    size: PublicPhotoSize,
    format: RenditionFormat,
  ): Promise<string | null> {
    // Zoom and og (photo studio 3f) are studio sizes: without that file, the large file answers.
    const fileSize = size === 'zoom' || size === 'og' ? 'large' : size;
    const tx = this.prisma.tx(market);
    const product = await tx.catalogProduct.findFirst({
      where: { marketId: market.marketId, id: productId, status: 'published', pausedAt: null },
      select: { publishedRevisionId: true },
    });
    if (product === null || product.publishedRevisionId === null) return null;
    const held = await tx.catalogProductRevisionImage.findFirst({
      where: {
        marketId: market.marketId,
        revisionId: product.publishedRevisionId,
        productId,
        imageId,
      },
      select: { imageId: true },
    });
    if (held === null) return null;
    const image = await tx.catalogProductImage.findFirst({
      where: { marketId: market.marketId, id: imageId, productId, state: 'clean' },
      select: {
        renditions: {
          where: { sizeCode: fileSize, formatCode: format },
          select: { objectKey: true },
          take: 1,
        },
        studioChoices: { select: { choice: true } },
        studioRenditions: {
          where: {
            sizeCode: { in: size === fileSize ? [size] : [size, 'large'] },
            formatCode: format,
            job: { is: { status: 'done' } },
          },
          select: {
            sizeCode: true,
            jobId: true,
            objectKey: true,
            job: { select: { createdAt: true } },
          },
        },
      },
    });
    if (image === null) return null;
    // The studio version is what the shop shows, unless the Original was chosen or the studio has
    // no file of this size and format; then the Original's file answers, as it always did.
    // For zoom or og, the newest set's file of that size, else that set's large file (a photo with
    // no more detail than large has no zoom file; a set from before og has no og file).
    const newest = newestOf(image.studioRenditions);
    const set = image.studioRenditions.filter((row) => row.jobId === newest?.jobId);
    const studio =
      image.studioChoices[0]?.choice === 'original'
        ? undefined
        : (set.find((row) => row.sizeCode === size) ??
          set.find((row) => row.sizeCode === fileSize));
    return studio?.objectKey ?? image.renditions[0]?.objectKey ?? null;
  }
}

/** The row of the newest finished job (a newer set replaces an older one, and both can exist briefly). */
function newestOf<T extends { readonly job: { readonly createdAt: Date } }>(
  rows: readonly T[],
): T | undefined {
  return rows.reduce<T | undefined>(
    (best, row) =>
      best === undefined || row.job.createdAt.getTime() > best.job.createdAt.getTime() ? row : best,
    undefined,
  );
}
