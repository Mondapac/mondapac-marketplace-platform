import { Temporal, type Id, type MarketContext } from '@mondapac/shared-kernel';
import type {
  ImageStudio,
  StudioChoice,
  StudioSize,
  ProductImage,
  ProductImageRepository,
  ImageMissingFormats,
  RenditionFormat,
  RenditionSize,
  StoredRendition,
  RevisionImage,
  TakedownMark,
  UnattachedImage,
} from '../application/ports/product-image.repository';
import type { PrismaService } from '../../../platform/persistence/prisma.service';

const ORDER = { thumb: 0, medium: 1, large: 2 } as const;
const FORMAT_ORDER = { jpeg: 0, webp: 1, avif: 2 } as const;

/** Photos of products over the `product_images` family of tables. */
export class PrismaProductImageRepository implements ProductImageRepository {
  constructor(private readonly prisma: PrismaService) {}

  async add(market: MarketContext, image: ProductImage): Promise<void> {
    const tx = this.prisma.tx(market);
    const base = { marketId: market.marketId, tenantId: market.tenantId };
    await tx.catalogProductImage.create({
      data: {
        ...base,
        id: image.id,
        productId: image.productId,
        uploaderAccountId: image.uploaderAccountId,
        state: image.state,
        pixelWidth: image.width,
        pixelHeight: image.height,
        byteSize: image.uploadedBytes,
        createdAt: new Date(image.createdAt.epochMilliseconds),
      },
      select: { id: true },
    });
    await tx.catalogProductImageRendition.createMany({
      data: image.renditions.map((rendition) => ({
        ...base,
        imageId: image.id,
        productId: image.productId,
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

  async listMissingFormats(
    market: MarketContext,
    query: { readonly afterId: string | null; readonly limit: number },
  ): Promise<readonly ImageMissingFormats[]> {
    const alternates = ['webp', 'avif'] as const;
    const found: ImageMissingFormats[] = [];
    // Photos that already have every format are skipped, so one page of rows can hold none that
    // lack something. Keep reading pages until `limit` photos are found or the photos run out:
    // a short or empty answer must mean "no more", or the reprocess would stop at the first
    // page of complete photos and never reach an older photo behind it.
    let cursor = query.afterId;
    while (found.length < query.limit) {
      const rows = await this.prisma.tx(market).catalogProductImage.findMany({
        where: {
          marketId: market.marketId,
          state: 'clean',
          ...(cursor === null ? {} : { id: { gt: cursor } }),
        },
        select: {
          id: true,
          productId: true,
          renditions: { select: { sizeCode: true, formatCode: true, objectKey: true } },
        },
        orderBy: { id: 'asc' },
        take: query.limit,
      });
      for (const row of rows) {
        if (found.length >= query.limit) break;
        const jpegs = row.renditions
          .filter((r) => r.formatCode === 'jpeg')
          .map((r) => ({ size: r.sizeCode as RenditionSize, objectKey: r.objectKey }));
        const missing = jpegs.flatMap((jpeg) =>
          alternates
            .filter(
              (format) =>
                !row.renditions.some((r) => r.sizeCode === jpeg.size && r.formatCode === format),
            )
            .map((format) => ({ size: jpeg.size, format })),
        );
        if (missing.length === 0) continue;
        found.push({
          id: row.id as Id<'ProductImage'>,
          productId: row.productId as Id<'Product'>,
          jpegs,
          missing,
        });
      }
      const last = rows[rows.length - 1];
      if (rows.length < query.limit || last === undefined) break;
      cursor = last.id;
    }
    return found;
  }

  async addRenditions(
    market: MarketContext,
    productId: Id<'Product'>,
    imageId: Id<'ProductImage'>,
    renditions: readonly StoredRendition[],
  ): Promise<boolean> {
    const tx = this.prisma.tx(market);
    // A photo taken down since it was listed gets no new files (the takedown removed its own).
    const clean = await tx.catalogProductImage.findFirst({
      where: { marketId: market.marketId, productId, id: imageId, state: 'clean' },
      select: { id: true },
    });
    if (clean === null) return false;
    await tx.catalogProductImageRendition.createMany({
      data: renditions.map((rendition) => ({
        marketId: market.marketId,
        tenantId: market.tenantId,
        imageId,
        productId,
        sizeCode: rendition.size,
        formatCode: rendition.format,
        objectKey: rendition.objectKey,
        sha256: Uint8Array.from(rendition.sha256),
        byteSize: rendition.byteSize,
        pixelWidth: rendition.width,
        pixelHeight: rendition.height,
      })),
      skipDuplicates: true,
    });
    return true;
  }

  async list(market: MarketContext, productId: Id<'Product'>): Promise<readonly ProductImage[]> {
    const rows = await this.prisma.tx(market).catalogProductImage.findMany({
      where: { marketId: market.marketId, productId },
      include: {
        renditions: true,
        masters: { select: { objectKey: true } },
        studioRenditions: STUDIO_FILES_SELECT,
        studioJobs: {
          select: { status: true, cutoutRequestedBy: true },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 1,
        },
        studioChoices: { select: { choice: true, originalForced: true } },
        quality: { select: { flags: true } },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 100,
    });
    return rows.map(toImage);
  }

  async find(
    market: MarketContext,
    productId: Id<'Product'>,
    imageId: Id<'ProductImage'>,
  ): Promise<ProductImage | null> {
    const row = await this.prisma.tx(market).catalogProductImage.findFirst({
      where: { marketId: market.marketId, productId, id: imageId },
      include: {
        renditions: true,
        masters: { select: { objectKey: true } },
        studioRenditions: STUDIO_FILES_SELECT,
        studioJobs: {
          select: { status: true, cutoutRequestedBy: true },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 1,
        },
        studioChoices: { select: { choice: true, originalForced: true } },
        quality: { select: { flags: true } },
      },
    });
    return row === null ? null : toImage(row);
  }

  async cleanIdsOf(
    market: MarketContext,
    productId: Id<'Product'>,
    ids: readonly string[],
  ): Promise<ReadonlySet<string>> {
    if (ids.length === 0) return new Set();
    const rows = await this.prisma.tx(market).catalogProductImage.findMany({
      where: { marketId: market.marketId, productId, state: 'clean', id: { in: [...ids] } },
      select: { id: true },
    });
    return new Set(rows.map((row) => row.id));
  }

  async listForRevision(
    market: MarketContext,
    productId: Id<'Product'>,
    revisionId: Id<'ProductRevision'>,
  ): Promise<readonly RevisionImage[]> {
    const rows = await this.prisma.tx(market).catalogProductRevisionImage.findMany({
      where: { marketId: market.marketId, productId, revisionId },
      include: {
        image: {
          select: {
            state: true,
            pixelWidth: true,
            pixelHeight: true,
            studioRenditions: STUDIO_FILES_SELECT,
            studioJobs: {
              select: { status: true, cutoutRequestedBy: true },
              orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
              take: 1,
            },
            studioChoices: { select: { choice: true, originalForced: true } },
            quality: {
              select: { flags: true, copiedFromImageId: true, copiedFromProductId: true },
            },
            looksFine: { select: { markedAt: true } },
          },
        },
      },
      orderBy: { position: 'asc' },
      take: 100,
    });
    // The products a copied photo was seen on first (photo studio 3e): their codes, while they exist.
    const sources = [
      ...new Set(
        rows.flatMap((row) => {
          const id = row.image.quality[0]?.copiedFromProductId;
          return id === null || id === undefined ? [] : [id];
        }),
      ),
    ];
    const codes = new Map(
      sources.length === 0
        ? []
        : (
            await this.prisma.tx(market).catalogProduct.findMany({
              where: { marketId: market.marketId, id: { in: sources } },
              select: { id: true, productCode: true },
            })
          ).map((product) => [product.id, product.productCode] as const),
    );
    return rows.map((row) => {
      const quality = row.image.quality[0];
      const copied =
        quality?.copiedFromImageId === null ||
        quality?.copiedFromImageId === undefined ||
        quality.copiedFromProductId === null
          ? undefined
          : {
              imageId: quality.copiedFromImageId as Id<'ProductImage'>,
              productId: quality.copiedFromProductId as Id<'Product'>,
              productCode: codes.get(quality.copiedFromProductId) ?? null,
            };
      return {
        imageId: row.imageId as Id<'ProductImage'>,
        position: row.position,
        state: row.image.state as ProductImage['state'],
        width: row.image.pixelWidth,
        height: row.image.pixelHeight,
        ...(quality === undefined ? {} : { qualityFlags: quality.flags }),
        studio: studioOf(row.image),
        ...(copied === undefined ? {} : { copiedFrom: copied }),
        ...(row.image.looksFine.length === 0 ? {} : { looksFine: true as const }),
      };
    });
  }

  async setStudioChoice(
    market: MarketContext,
    productId: Id<'Product'>,
    imageId: Id<'ProductImage'>,
    choice: StudioChoice,
    by: { readonly accountId: Id<'Account'>; readonly at: Temporal.Instant },
  ): Promise<boolean | 'forced'> {
    const tx = this.prisma.tx(market);
    const clean = await tx.catalogProductImage.findFirst({
      where: { marketId: market.marketId, productId, id: imageId, state: 'clean' },
      select: { id: true },
    });
    if (clean === null) return false;
    const chosenAt = new Date(by.at.epochMilliseconds);
    const change = { choice, chosenAt, chosenByAccountId: by.accountId };
    const where = { marketId: market.marketId, imageId };
    // The studio version is never chosen over a forced Original (photo studio 3c): the update
    // names the lock it saw, so a force that lands first leaves this update matching no row.
    const open = choice === 'studio' ? { ...where, originalForced: false } : where;
    const { count } = await tx.catalogProductImageStudioChoice.updateMany({
      where: open,
      data: change,
    });
    if (count === 0) {
      const created = await tx.catalogProductImageStudioChoice.createMany({
        data: [{ ...where, tenantId: market.tenantId, productId, ...change }],
        skipDuplicates: true,
      });
      if (created.count === 0) {
        // A row exists: forced (a studio choice is refused), or a choice that landed between the
        // two statements (this one is the later, so it wins).
        const again = await tx.catalogProductImageStudioChoice.updateMany({
          where: open,
          data: change,
        });
        if (again.count === 0) return 'forced';
      }
    }
    return true;
  }

  async setOriginalForced(
    market: MarketContext,
    productId: Id<'Product'>,
    imageId: Id<'ProductImage'>,
    forced: boolean,
    by: { readonly accountId: Id<'Account'>; readonly at: Temporal.Instant },
  ): Promise<boolean> {
    const tx = this.prisma.tx(market);
    const clean = await tx.catalogProductImage.findFirst({
      where: { marketId: market.marketId, productId, id: imageId, state: 'clean' },
      select: { id: true },
    });
    if (clean === null) return false;
    const where = { marketId: market.marketId, imageId };
    if (!forced) {
      // Lifting keeps the Original chosen; the seller may choose the studio version again.
      await tx.catalogProductImageStudioChoice.updateMany({
        where,
        data: { originalForced: false },
      });
      return true;
    }
    const change = {
      choice: 'original',
      originalForced: true,
      chosenAt: new Date(by.at.epochMilliseconds),
      chosenByAccountId: by.accountId,
    };
    const { count } = await tx.catalogProductImageStudioChoice.updateMany({ where, data: change });
    if (count === 0) {
      const created = await tx.catalogProductImageStudioChoice.createMany({
        data: [{ ...where, tenantId: market.tenantId, productId, ...change }],
        skipDuplicates: true,
      });
      if (created.count === 0) {
        await tx.catalogProductImageStudioChoice.updateMany({ where, data: change });
      }
    }
    return true;
  }

  async setLooksFine(
    market: MarketContext,
    productId: Id<'Product'>,
    imageId: Id<'ProductImage'>,
    looksFine: boolean,
    by: { readonly accountId: Id<'Account'>; readonly at: Temporal.Instant },
  ): Promise<{ readonly before: boolean } | 'not-found' | 'no-warning'> {
    const tx = this.prisma.tx(market);
    const clean = await tx.catalogProductImage.findFirst({
      where: { marketId: market.marketId, productId, id: imageId, state: 'clean' },
      select: { quality: { select: { flags: true } } },
    });
    if (clean === null) return 'not-found';
    const where = { marketId: market.marketId, imageId, productId };
    if (looksFine) {
      if ((clean.quality[0]?.flags.length ?? 0) === 0) return 'no-warning';
      // One row per photo: of two admins at once, one inserts and the other finds it marked.
      const { count } = await tx.catalogProductImageLooksFine.createMany({
        data: [
          {
            ...where,
            tenantId: market.tenantId,
            markedAt: new Date(by.at.epochMilliseconds),
            markedByAccountId: by.accountId,
          },
        ],
        skipDuplicates: true,
      });
      return { before: count === 0 };
    }
    const { count } = await tx.catalogProductImageLooksFine.deleteMany({ where });
    if (count === 0 && (clean.quality[0]?.flags.length ?? 0) === 0) return 'no-warning';
    return { before: count > 0 };
  }

  async takeDown(
    market: MarketContext,
    productId: Id<'Product'>,
    imageId: Id<'ProductImage'>,
    mark: TakedownMark,
  ): Promise<boolean> {
    const { count } = await this.prisma.tx(market).catalogProductImage.updateMany({
      where: { marketId: market.marketId, productId, id: imageId, state: 'clean' },
      data: {
        state: 'taken-down',
        takenDownAt: new Date(mark.at.epochMilliseconds),
        takenDownByAccountId: mark.byAccountId,
        takedownReasonCode: mark.reasonCode,
      },
    });
    return count === 1;
  }

  async unreferencedObjectKeys(
    market: MarketContext,
    keys: readonly string[],
  ): Promise<readonly string[]> {
    if (keys.length === 0) return [];
    const tx = this.prisma.tx(market);
    const productIds = [...new Set(keys.map((key) => key.split('/')[0] ?? ''))];
    const [products, named, namedMasters, namedStudio] = await Promise.all([
      tx.catalogProduct.findMany({
        where: { marketId: market.marketId, id: { in: productIds } },
        select: { id: true },
      }),
      tx.catalogProductImageRendition.findMany({
        where: { marketId: market.marketId, objectKey: { in: [...keys] } },
        select: { objectKey: true },
      }),
      tx.catalogProductImageMaster.findMany({
        where: { marketId: market.marketId, objectKey: { in: [...keys] } },
        select: { objectKey: true },
      }),
      tx.catalogProductImageStudioRendition.findMany({
        where: { marketId: market.marketId, objectKey: { in: [...keys] } },
        select: { objectKey: true },
      }),
    ]);
    const owned = new Set(products.map((product) => product.id));
    const referenced = new Set(
      [...named, ...namedMasters, ...namedStudio].map((row) => row.objectKey),
    );
    return keys.filter((key) => owned.has(key.split('/')[0] ?? '') && !referenced.has(key));
  }

  async listUnattached(
    market: MarketContext,
    query: {
      readonly createdBefore: Temporal.Instant;
      readonly afterId: string | null;
      readonly limit: number;
    },
  ): Promise<readonly UnattachedImage[]> {
    const rows = await this.prisma.tx(market).catalogProductImage.findMany({
      where: {
        marketId: market.marketId,
        state: 'clean',
        createdAt: { lt: new Date(query.createdBefore.epochMilliseconds) },
        revisionImages: { none: {} },
        ...(query.afterId === null ? {} : { id: { gt: query.afterId } }),
      },
      select: {
        id: true,
        productId: true,
        renditions: { select: { objectKey: true } },
        masters: { select: { objectKey: true } },
        studioRenditions: { select: { objectKey: true } },
      },
      orderBy: { id: 'asc' },
      take: query.limit,
    });
    return rows.map((row) => ({
      id: row.id as Id<'ProductImage'>,
      productId: row.productId as Id<'Product'>,
      objectKeys: [
        ...row.renditions.map((rendition) => rendition.objectKey),
        ...row.masters.map((master) => master.objectKey),
        ...row.studioRenditions.map((studio) => studio.objectKey),
      ],
    }));
  }

  async deleteUnused(
    market: MarketContext,
    productId: Id<'Product'>,
    imageId: Id<'ProductImage'>,
  ): Promise<boolean> {
    const tx = this.prisma.tx(market);
    const used = await tx.catalogProductRevisionImage.count({
      where: { marketId: market.marketId, imageId },
    });
    if (used > 0) return false;
    try {
      const { count } = await tx.catalogProductImage.deleteMany({
        // Clean only: a taken-down row is the takedown's record (Hassan #384 L1), also for the sweep.
        where: { marketId: market.marketId, productId, id: imageId, state: 'clean' },
      });
      return count === 1;
    } catch (error) {
      // A revision took the photo after the count: the foreign key (23503) refuses the delete. The
      // statement aborted the unit; the caller ends it with an `err`, which rolls it back.
      if (isForeignKeyViolation(error)) return false;
      throw error;
    }
  }
}

/**
 * The SQLSTATE `23503` of a statement, read where the driver adapter puts it
 * (`meta.driverAdapterError.cause.originalCode`; the platform's conflict classifier reads the
 * same place but is private to persistence).
 */
function isForeignKeyViolation(error: unknown): boolean {
  const meta = (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: unknown } } } })
    ?.meta;
  return meta?.driverAdapterError?.cause?.originalCode === '23503';
}

/** The studio files of a photo with the job each belongs to (newest finished set is picked in `studioOf`). */
const STUDIO_FILES_SELECT = {
  select: {
    jobId: true,
    sizeCode: true,
    formatCode: true,
    objectKey: true,
    pixelWidth: true,
    pixelHeight: true,
    job: { select: { status: true, createdAt: true, steps: true } },
  },
} as const;

interface StudioFileRow {
  jobId?: string;
  sizeCode?: string;
  formatCode?: string;
  objectKey: string;
  pixelWidth?: number;
  pixelHeight?: number;
  job?: { status: string; createdAt: Date; steps?: unknown };
}

/** Whether a job's step log holds a cutout that ran (`cutout` with an `ok:` outcome). */
export function cutoutRan(steps: unknown): boolean {
  return (
    Array.isArray(steps) &&
    steps.some(
      (entry: unknown) =>
        typeof entry === 'object' &&
        entry !== null &&
        (entry as { step?: unknown }).step === 'cutout' &&
        typeof (entry as { outcome?: unknown }).outcome === 'string' &&
        (entry as { outcome: string }).outcome.startsWith('ok:'),
    )
  );
}

function studioOf(row: {
  studioRenditions?: readonly StudioFileRow[];
  studioJobs?: readonly { status: string; cutoutRequestedBy?: string | null }[];
  studioChoices?: readonly { choice: string; originalForced?: boolean }[];
}): ImageStudio {
  const finished = (row.studioRenditions ?? []).filter(
    (file) =>
      file.job?.status === 'done' &&
      file.sizeCode !== undefined &&
      file.formatCode !== undefined &&
      file.pixelWidth !== undefined &&
      file.pixelHeight !== undefined,
  );
  // The newest finished job's set: an older set only lives until the newer one has replaced it.
  // Two jobs of the same millisecond are told apart by id (as the jobs are ordered).
  const jobKey = (file: StudioFileRow): string =>
    `${(file.job?.createdAt.getTime() ?? 0).toString().padStart(16, '0')}|${file.jobId ?? ''}`;
  const newest = finished.reduce<string>(
    (latest, file) => (jobKey(file) > latest ? jobKey(file) : latest),
    '',
  );
  const files = finished
    .filter((file) => jobKey(file) === newest)
    .map((file) => ({
      size: file.sizeCode as StudioSize,
      format: file.formatCode as RenditionFormat,
      objectKey: file.objectKey,
      width: file.pixelWidth ?? 0,
      height: file.pixelHeight ?? 0,
    }));
  const newestJob = row.studioJobs?.[0];
  const status = newestJob?.status;
  const newestSet = finished.find((file) => jobKey(file) === newest);
  return {
    choice: row.studioChoices?.[0]?.choice === 'original' ? 'original' : 'studio',
    ...(row.studioChoices?.[0]?.originalForced === true ? { originalForced: true } : {}),
    jobStatus:
      status === 'queued' || status === 'running' || status === 'done' || status === 'failed'
        ? status
        : null,
    files,
    backgroundRemoved: files.length > 0 && cutoutRan(newestSet?.job?.steps),
    cutoutRequested:
      (status === 'queued' || status === 'running') &&
      newestJob?.cutoutRequestedBy !== null &&
      newestJob?.cutoutRequestedBy !== undefined,
  };
}

function toImage(row: {
  id: string;
  productId: string;
  uploaderAccountId: string;
  state: string;
  pixelWidth: number;
  pixelHeight: number;
  byteSize: number;
  createdAt: Date;
  masters?: readonly { objectKey: string }[];
  studioRenditions?: readonly StudioFileRow[];
  studioJobs?: readonly { status: string; cutoutRequestedBy?: string | null }[];
  studioChoices?: readonly { choice: string; originalForced?: boolean }[];
  quality?: readonly { flags: string[] }[];
  renditions: readonly {
    sizeCode: string;
    formatCode: string;
    objectKey: string;
    sha256: Uint8Array;
    byteSize: number;
    pixelWidth: number;
    pixelHeight: number;
  }[];
}): ProductImage {
  return {
    id: row.id as Id<'ProductImage'>,
    productId: row.productId as Id<'Product'>,
    uploaderAccountId: row.uploaderAccountId as Id<'Account'>,
    state: row.state as ProductImage['state'],
    width: row.pixelWidth,
    height: row.pixelHeight,
    uploadedBytes: row.byteSize,
    createdAt: Temporal.Instant.fromEpochMilliseconds(row.createdAt.getTime()),
    masterObjectKey: row.masters?.[0]?.objectKey ?? null,
    studioObjectKeys: (row.studioRenditions ?? []).map((studio) => studio.objectKey),
    ...(row.quality?.[0] === undefined ? {} : { qualityFlags: row.quality[0].flags }),
    studio: studioOf(row),
    renditions: [...row.renditions]
      .sort(
        (a, b) =>
          ORDER[a.sizeCode as RenditionSize] - ORDER[b.sizeCode as RenditionSize] ||
          FORMAT_ORDER[a.formatCode as RenditionFormat] -
            FORMAT_ORDER[b.formatCode as RenditionFormat],
      )
      .map((r) => ({
        size: r.sizeCode as RenditionSize,
        format: r.formatCode as RenditionFormat,
        objectKey: r.objectKey,
        sha256: Buffer.from(r.sha256),
        byteSize: r.byteSize,
        width: r.pixelWidth,
        height: r.pixelHeight,
      })),
  };
}
