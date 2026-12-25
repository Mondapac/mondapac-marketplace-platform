import { Temporal, type Id, type MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  CUTOUT_MODES,
  type CutoutMode,
  type PhotoStudioRepository,
  type UncheckedPhotoQueue,
  type StoredMaster,
  type StudioJobRequest,
  type StudioReprocessCandidate,
  type StudioWorkVersion,
  type StudioSettings,
  type StudioSettingsRecord,
} from '../application/ports/photo-studio.repository';

/** A settings row as the application sees it; an unknown mode (none can pass the CHECK) is off. */
export function studioSettingsOf(row: {
  readonly version: number;
  readonly enabled: boolean;
  readonly backgroundHex: string;
  readonly fillPercent: number;
  readonly shadowStrength: number;
  readonly retouchStrength: number;
  readonly cutoutMode: string;
  readonly cutoutDailyCap: number;
  readonly invisibleMark: boolean;
}): StudioSettings {
  return {
    version: row.version,
    enabled: row.enabled,
    backgroundHex: row.backgroundHex,
    fillPercent: row.fillPercent,
    shadowStrength: row.shadowStrength,
    retouchStrength: row.retouchStrength,
    cutoutMode: (CUTOUT_MODES as readonly string[]).includes(row.cutoutMode)
      ? (row.cutoutMode as CutoutMode)
      : 'off',
    cutoutDailyCap: row.cutoutDailyCap,
    invisibleMark: row.invisibleMark,
  };
}

/** The cutouts of a Market started since a moment (the daily cap's count; indexed). */
export function countCutoutRuns(
  prisma: PrismaService,
  market: MarketContext,
  since: Temporal.Instant,
): Promise<number> {
  return prisma.tx(market).catalogPhotoStudioCutoutRun.count({
    where: { marketId: market.marketId, startedAt: { gte: new Date(since.epochMilliseconds) } },
  });
}

/**
 * The photos Re-process all queues: clean, with no job of the upload's key at the version. Prisma
 * writes the relation filter as `NOT IN (SELECT ... FROM photo_studio_jobs WHERE market, version,
 * engine, cutout_requested_by IS NULL)`, a hashed subplan over the jobs of that version; the page
 * walks `product_images` by its primary key from the run's cursor (Mojtaba, 3b).
 */
function reprocessWhere(market: MarketContext, work: StudioWorkVersion) {
  return {
    marketId: market.marketId,
    state: 'clean',
    studioJobs: {
      none: {
        settingsVersion: work.settingsVersion,
        engineVersion: work.engineVersion,
        cutoutRequestedBy: null,
      },
    },
  };
}

/** The photo studio's tables: settings, masters and the job queue. */
export class PrismaPhotoStudioRepository implements PhotoStudioRepository, UncheckedPhotoQueue {
  constructor(private readonly prisma: PrismaService) {}

  async currentSettings(market: MarketContext): Promise<StudioSettings | null> {
    return (await this.currentSettingsRecord(market))?.settings ?? null;
  }

  async currentSettingsRecord(market: MarketContext): Promise<StudioSettingsRecord | null> {
    const row = await this.prisma.tx(market).catalogPhotoStudioSettings.findFirst({
      where: { marketId: market.marketId },
      orderBy: { version: 'desc' },
    });
    if (row === null) return null;
    return {
      settings: studioSettingsOf(row),
      createdAt: Temporal.Instant.fromEpochMilliseconds(row.createdAt.getTime()),
      createdBy: row.createdByAccountId as Id<'Account'> | null,
    };
  }

  async appendSettings(
    market: MarketContext,
    settings: StudioSettings,
    createdAt: Temporal.Instant,
    createdBy: Id<'Account'>,
  ): Promise<boolean> {
    // The version is the key: of two admins saving the same next version, the second insert adds
    // nothing (no error, so the unit is not aborted) and is told so.
    const { count } = await this.prisma.tx(market).catalogPhotoStudioSettings.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          version: settings.version,
          enabled: settings.enabled,
          backgroundHex: settings.backgroundHex,
          fillPercent: settings.fillPercent,
          shadowStrength: settings.shadowStrength,
          retouchStrength: settings.retouchStrength,
          cutoutMode: settings.cutoutMode,
          cutoutDailyCap: settings.cutoutDailyCap,
          invisibleMark: settings.invisibleMark,
          createdAt: new Date(createdAt.epochMilliseconds),
          createdByAccountId: createdBy,
        },
      ],
      skipDuplicates: true,
    });
    return count === 1;
  }

  cutoutRunsSince(market: MarketContext, since: Temporal.Instant): Promise<number> {
    return countCutoutRuns(this.prisma, market, since);
  }

  async addMaster(
    market: MarketContext,
    imageId: Id<'ProductImage'>,
    productId: Id<'Product'>,
    master: StoredMaster,
    createdAt: Temporal.Instant,
  ): Promise<void> {
    await this.prisma.tx(market).catalogProductImageMaster.create({
      data: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        imageId,
        productId,
        objectKey: master.objectKey,
        sha256: Uint8Array.from(master.sha256),
        byteSize: master.byteSize,
        pixelWidth: master.width,
        pixelHeight: master.height,
        createdAt: new Date(createdAt.epochMilliseconds),
      },
      select: { imageId: true },
    });
  }

  async enqueue(market: MarketContext, job: StudioJobRequest): Promise<boolean> {
    const { count } = await this.prisma.tx(market).catalogPhotoStudioJob.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          id: job.id,
          imageId: job.imageId,
          productId: job.productId,
          settingsVersion: job.settingsVersion,
          engineVersion: job.engineVersion,
          status: 'queued',
          priority: job.priority,
          attempts: 0,
          steps: [],
          createdAt: new Date(job.createdAt.epochMilliseconds),
          cutoutRequestedBy: job.cutoutRequestedBy ?? null,
          reprocessRequestedBy: job.reprocessRequestedBy ?? null,
        },
      ],
      // The upload's key, the one-open-request key or the one-open-reprocess key (all partial
      // unique indexes).
      skipDuplicates: true,
    });
    return count === 1;
  }

  async photosWithoutJob(
    market: MarketContext,
    productId: Id<'Product'>,
    imageIds: readonly string[],
  ): Promise<readonly Id<'ProductImage'>[]> {
    const rows = await this.prisma.tx(market).catalogProductImage.findMany({
      where: {
        marketId: market.marketId,
        productId,
        id: { in: [...imageIds] },
        state: 'clean',
        masters: { some: {} },
        studioJobs: { none: {} },
      },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    return rows.map((row) => row.id as Id<'ProductImage'>);
  }

  async reprocessCandidates(
    market: MarketContext,
    work: StudioWorkVersion,
    page: { readonly afterId: string | null; readonly limit: number },
  ): Promise<readonly StudioReprocessCandidate[]> {
    const rows = await this.prisma.tx(market).catalogProductImage.findMany({
      where: {
        ...reprocessWhere(market, work),
        ...(page.afterId === null ? {} : { id: { gt: page.afterId } }),
      },
      select: { id: true, productId: true, masters: { select: { imageId: true } } },
      orderBy: { id: 'asc' },
      take: page.limit,
    });
    return rows.map((row) => ({
      imageId: row.id as Id<'ProductImage'>,
      productId: row.productId as Id<'Product'>,
      legacy: row.masters.length === 0,
    }));
  }

  async countReprocessCandidates(
    market: MarketContext,
    work: StudioWorkVersion,
    options: { readonly legacy?: boolean } = {},
  ): Promise<{ readonly photos: number; readonly legacy: number | null }> {
    const tx = this.prisma.tx(market);
    const where = reprocessWhere(market, work);
    const photos = await tx.catalogProductImage.count({ where });
    const legacy =
      options.legacy === true
        ? await tx.catalogProductImage.count({ where: { ...where, masters: { none: {} } } })
        : null;
    // The two counts are separate statements, each with its own snapshot (read committed), so a
    // photo queued or deleted between them could leave legacy above photos. Legacy photos are a
    // subset of the candidates, so the total is never reported below them.
    return { photos: legacy === null ? photos : Math.max(photos, legacy), legacy };
  }

  async enqueueMany(market: MarketContext, jobs: readonly StudioJobRequest[]): Promise<number> {
    if (jobs.length === 0) return 0;
    const { count } = await this.prisma.tx(market).catalogPhotoStudioJob.createMany({
      data: jobs.map((job) => ({
        marketId: market.marketId,
        tenantId: market.tenantId,
        id: job.id,
        imageId: job.imageId,
        productId: job.productId,
        settingsVersion: job.settingsVersion,
        engineVersion: job.engineVersion,
        status: 'queued',
        priority: job.priority,
        attempts: 0,
        steps: [],
        createdAt: new Date(job.createdAt.epochMilliseconds),
        cutoutRequestedBy: null,
      })),
      // The upload's key (partial unique index): work queued already adds nothing. With no
      // conflict target this would also skip a primary-key collision; accepted with UUIDv7 ids.
      skipDuplicates: true,
    });
    return count;
  }

  sellerCutoutsInMonth(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    month: Temporal.PlainDate,
  ): Promise<number> {
    // The (market, seller, month) index answers this.
    return this.prisma.tx(market).catalogPhotoStudioSellerCutout.count({
      where: {
        marketId: market.marketId,
        sellerId,
        month: new Date(`${month.toString()}T00:00:00Z`),
      },
    });
  }

  cutoutRequestsSince(
    market: MarketContext,
    of: { readonly imageId: Id<'ProductImage'> } | { readonly sellerId: Id<'Seller'> },
    since: Temporal.Instant,
  ): Promise<number> {
    // The partial (market, created_at) index of the requests answers this.
    return this.prisma.tx(market).catalogPhotoStudioJob.count({
      where: {
        marketId: market.marketId,
        cutoutRequestedBy: { not: null },
        createdAt: { gte: new Date(since.epochMilliseconds) },
        ...('imageId' in of
          ? { imageId: of.imageId }
          : { image: { product: { ownerSellerId: of.sellerId } } }),
      },
    });
  }

  async cutoutCounted(market: MarketContext, imageId: Id<'ProductImage'>): Promise<boolean> {
    const row = await this.prisma.tx(market).catalogPhotoStudioSellerCutout.findFirst({
      where: { marketId: market.marketId, imageId },
      select: { imageId: true },
    });
    return row !== null;
  }
}
