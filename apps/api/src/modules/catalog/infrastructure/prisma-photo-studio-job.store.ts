import { randomInt } from 'node:crypto';
import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import { MARK_MAX } from '../../../platform/images/invisible-mark';
import {
  DUPLICATE_MAX_DISTANCE,
  dhashBands,
  hammingDistance,
} from '../../../platform/images/quality-checks';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  STUDIO_MAX_ATTEMPTS,
  type ClaimedStudioJob,
  type CutoutGateState,
  type PhotoStudioJobStore,
  type StudioCompletion,
  type StudioFailureCode,
  type StudioJobStep,
  type StudioQualityRecord,
  type StudioRenditionRecord,
} from '../application/ports/photo-studio-job.store';
import {
  DEFAULT_STUDIO_SETTINGS,
  STUDIO_REPROCESS_PRIORITY,
} from '../application/ports/photo-studio.repository';
import { countCutoutRuns, studioSettingsOf } from './prisma-photo-studio.repository';
import { cutoutRan } from './prisma-product-image.repository';

/** The step log as plain JSON objects (an interface has no index signature, so Prisma refuses it). */
const stepsJson = (steps: readonly StudioJobStep[]) =>
  steps.map((entry) => ({ step: entry.step, outcome: entry.outcome, ms: entry.ms }));

const at = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
/** A calendar day as Prisma's `@db.Date` value (midnight UTC of that day). */
const dateOf = (day: Temporal.PlainDate): Date => new Date(`${day.toString()}T00:00:00Z`);
/**
 * How many photos of other sellers that share an index band with a new photo are compared bit by
 * bit (photo studio 3e), oldest first. Bands that are all clear or all set are never indexed, so a
 * shared band is rare between unlike pictures.
 */
const COPY_CANDIDATES = 200;
/** How many candidates a claim tries before it reports an empty queue (other workers win some). */
const CLAIM_CANDIDATES = 5;
/** How many random mark numbers a claim draws before it gives up (each clash is 1 in 2^32 / n). */
const MARK_DRAWS = 5;

/**
 * The photo worker's queue over `photo_studio_jobs` (photo studio phase 1b). A claim reads the
 * next candidates and takes one with an update that names the state it saw (status and attempts),
 * so two workers after the same job cannot both win: under READ COMMITTED the second update
 * re-checks its condition after the first commits and matches no row. This keeps the queue in
 * plain Prisma, with no raw SQL; at the worker counts of the plan (a few) the retries are rare.
 */
export class PrismaPhotoStudioJobStore implements PhotoStudioJobStore {
  constructor(private readonly prisma: PrismaService) {}

  async failExhausted(market: MarketContext, now: Temporal.Instant): Promise<number> {
    const { count } = await this.prisma.tx(market).catalogPhotoStudioJob.updateMany({
      where: {
        marketId: market.marketId,
        status: 'running',
        leaseExpiresAt: { lt: at(now) },
        attempts: { gte: STUDIO_MAX_ATTEMPTS },
      },
      data: {
        status: 'failed',
        lockedBy: null,
        leaseExpiresAt: null,
        failureCode: 'attempts-exceeded',
        finishedAt: at(now),
      },
    });
    return count;
  }

  async claim(
    market: MarketContext,
    workerId: string,
    now: Temporal.Instant,
    leaseUntil: Temporal.Instant,
  ): Promise<ClaimedStudioJob | null> {
    const tx = this.prisma.tx(market);
    const candidates = await tx.catalogPhotoStudioJob.findMany({
      where: {
        marketId: market.marketId,
        OR: [
          { status: 'queued' },
          {
            status: 'running',
            leaseExpiresAt: { lt: at(now) },
            attempts: { lt: STUDIO_MAX_ATTEMPTS },
          },
        ],
      },
      orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      take: CLAIM_CANDIDATES,
    });
    for (const candidate of candidates) {
      const { count } = await tx.catalogPhotoStudioJob.updateMany({
        where: {
          marketId: market.marketId,
          id: candidate.id,
          status: candidate.status,
          attempts: candidate.attempts,
        },
        data: {
          status: 'running',
          lockedBy: workerId,
          leaseExpiresAt: at(leaseUntil),
          heartbeatAt: at(now),
          startedAt: candidate.startedAt ?? at(now),
          attempts: candidate.attempts + 1,
          failureCode: null,
          finishedAt: null,
        },
      });
      if (count !== 1) continue;
      const image = await tx.catalogProductImage.findFirst({
        where: { marketId: market.marketId, id: candidate.imageId },
        select: {
          state: true,
          masters: { select: { objectKey: true } },
          // A legacy photo (uploaded before the studio) has no master: Re-process all builds it
          // from the stored `large` JPEG, the biggest picture kept of it (phase 3b).
          renditions: {
            where: { sizeCode: 'large', formatCode: 'jpeg' },
            select: { objectKey: true },
          },
        },
      });
      const settings = await tx.catalogPhotoStudioSettings.findFirst({
        where: { marketId: market.marketId, version: candidate.settingsVersion },
      });
      const ownMaster = image?.masters[0]?.objectKey;
      const masterKey = ownMaster ?? image?.renditions[0]?.objectKey;
      const fail = async (code: StudioFailureCode): Promise<void> => {
        await tx.catalogPhotoStudioJob.updateMany({
          where: { marketId: market.marketId, id: candidate.id, lockedBy: workerId },
          data: {
            status: 'failed',
            lockedBy: null,
            leaseExpiresAt: null,
            failureCode: code,
            finishedAt: at(now),
          },
        });
      };
      if (image === null || image.state !== 'clean') {
        await fail('taken-down');
        continue;
      }
      if (masterKey === undefined || settings === null) {
        await fail('master-missing');
        continue;
      }
      // The owning seller decides the background removal quota (phase 2d); a platform product
      // has none. A product that cannot be read is never taken for a platform one (no quota):
      // its photo is gone with it.
      const product = await tx.catalogProduct.findFirst({
        where: { marketId: market.marketId, id: candidate.productId },
        select: { scope: true, ownerSellerId: true },
      });
      if (product === null || (product.scope === 'SELLER' && product.ownerSellerId === null)) {
        await fail('taken-down');
        continue;
      }
      return {
        id: candidate.id as Id<'PhotoStudioJob'>,
        imageId: candidate.imageId as Id<'ProductImage'>,
        productId: candidate.productId as Id<'Product'>,
        sellerId: product.scope === 'SELLER' ? (product.ownerSellerId as Id<'Seller'>) : null,
        engineVersion: candidate.engineVersion,
        cutoutRequested: candidate.cutoutRequestedBy !== null,
        attempts: candidate.attempts + 1,
        masterObjectKey: masterKey,
        legacy: ownMaster === undefined,
        // Re-process all (priority 2) and an admin's re-process of one photo (phase 3c) never
        // spend a seller's quota.
        reprocess:
          candidate.priority === STUDIO_REPROCESS_PRIORITY ||
          candidate.reprocessRequestedBy !== null,
        settings: studioSettingsOf(settings),
        mark: settings.invisibleMark
          ? await this.#markOf(market, candidate.imageId, candidate.productId, now)
          : null,
      };
    }
    return null;
  }

  /**
   * The photo's invisible mark number (phase 3g), drawn now if it has none: a random 32-bit number,
   * inserted with ON CONFLICT DO NOTHING (no error, so the unit is not aborted), then read back by
   * the photo. Of two workers marking the same photo, the second insert waits for the first and adds
   * nothing; a number another photo holds is drawn again (rare: 32 bits).
   */
  async #markOf(
    market: MarketContext,
    imageId: string,
    productId: string,
    now: Temporal.Instant,
  ): Promise<number> {
    const tx = this.prisma.tx(market);
    const read = async () =>
      tx.catalogProductImageMark.findFirst({
        where: { marketId: market.marketId, imageId },
        select: { mark: true },
      });
    for (let attempt = 0; attempt < MARK_DRAWS; attempt += 1) {
      const found = await read();
      if (found !== null) return Number(found.mark);
      await tx.catalogProductImageMark.createMany({
        data: [
          {
            marketId: market.marketId,
            tenantId: market.tenantId,
            mark: BigInt(randomInt(0, MARK_MAX + 1)),
            imageId,
            productId,
            createdAt: at(now),
          },
        ],
        skipDuplicates: true,
      });
    }
    const found = await read();
    if (found === null) throw new Error('photo mark could not be drawn');
    return Number(found.mark);
  }

  async heartbeat(
    market: MarketContext,
    jobId: Id<'PhotoStudioJob'>,
    workerId: string,
    now: Temporal.Instant,
    leaseUntil: Temporal.Instant,
  ): Promise<boolean> {
    const { count } = await this.prisma.tx(market).catalogPhotoStudioJob.updateMany({
      where: { marketId: market.marketId, id: jobId, status: 'running', lockedBy: workerId },
      data: { heartbeatAt: at(now), leaseExpiresAt: at(leaseUntil) },
    });
    return count === 1;
  }

  async complete(
    market: MarketContext,
    job: ClaimedStudioJob,
    workerId: string,
    now: Temporal.Instant,
    steps: readonly StudioJobStep[],
    renditions: readonly StudioRenditionRecord[],
    quality?: StudioQualityRecord,
  ): Promise<StudioCompletion> {
    const tx = this.prisma.tx(market);
    const held = await tx.catalogPhotoStudioJob.findFirst({
      where: { marketId: market.marketId, id: job.id, status: 'running', lockedBy: workerId },
      select: { id: true, createdAt: true },
    });
    if (held === null) return { kind: 'lost' };
    const image = await tx.catalogProductImage.findFirst({
      where: { marketId: market.marketId, id: job.imageId, state: 'clean' },
      select: { id: true },
    });
    if (image === null) {
      await tx.catalogPhotoStudioJob.updateMany({
        where: { marketId: market.marketId, id: job.id, lockedBy: workerId },
        data: {
          status: 'failed',
          lockedBy: null,
          leaseExpiresAt: null,
          failureCode: 'taken-down',
          finishedAt: at(now),
          steps: stepsJson(steps),
        },
      });
      return { kind: 'taken-down' };
    }
    if (quality !== undefined) await this.#recordQuality(market, job, now, quality);
    // Only a set of an older job is replaced. When a newer job already recorded its set, this
    // (older, late) job records nothing and its own files are handed back to be removed.
    const newer = await tx.catalogProductImageStudioRendition.findFirst({
      where: {
        marketId: market.marketId,
        imageId: job.imageId,
        job: { createdAt: { gt: held.createdAt } },
      },
      select: { jobId: true },
    });
    const supersededKeys: string[] = [];
    if (newer === null) {
      await tx.catalogProductImageStudioRendition.createMany({
        data: renditions.map((rendition) => ({
          marketId: market.marketId,
          tenantId: market.tenantId,
          imageId: job.imageId,
          productId: job.productId,
          jobId: job.id,
          sizeCode: rendition.size,
          formatCode: rendition.format,
          objectKey: rendition.objectKey,
          sha256: Uint8Array.from(rendition.sha256),
          byteSize: rendition.byteSize,
          pixelWidth: rendition.width,
          pixelHeight: rendition.height,
        })),
      });
      const olderWhere = {
        marketId: market.marketId,
        imageId: job.imageId,
        jobId: { not: job.id },
        job: { createdAt: { lt: held.createdAt } },
      };
      const older = await tx.catalogProductImageStudioRendition.findMany({
        where: olderWhere,
        select: { objectKey: true },
      });
      if (older.length > 0) {
        await tx.catalogProductImageStudioRendition.deleteMany({ where: olderWhere });
        supersededKeys.push(...older.map((row) => row.objectKey));
      }
    } else {
      supersededKeys.push(...renditions.map((rendition) => rendition.objectKey));
    }
    const finished = await tx.catalogPhotoStudioJob.updateMany({
      where: { marketId: market.marketId, id: job.id, status: 'running', lockedBy: workerId },
      data: {
        status: 'done',
        lockedBy: null,
        leaseExpiresAt: null,
        finishedAt: at(now),
        steps: stepsJson(steps),
      },
    });
    // The lease was lost between the check and here: undo the rows (the unit is rolled back).
    if (finished.count !== 1) throw new Error('photo studio job lease lost while completing');
    return { kind: 'done', supersededKeys };
  }

  /**
   * Writes the photo's quality row once; `duplicate` when another checked photo of the product
   * looks the same (whichever finishes second). For a seller's photo it also looks for the same
   * picture checked earlier on another seller's product (photo studio 3e) and keeps that photo
   * and product as the admin's hint `copied_from_*`; the seller never sees it.
   */
  async #recordQuality(
    market: MarketContext,
    job: ClaimedStudioJob,
    now: Temporal.Instant,
    quality: StudioQualityRecord,
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    // Written once: a later job of the photo (a retry, Re-process all) changes nothing.
    const written = await tx.catalogProductImageQuality.findFirst({
      where: { marketId: market.marketId, imageId: job.imageId },
      select: { imageId: true },
    });
    if (written !== null) return;
    const earlier = await tx.catalogProductImageQuality.findMany({
      where: {
        marketId: market.marketId,
        productId: job.productId,
        imageId: { not: job.imageId },
        image: { state: 'clean' },
      },
      select: { imageId: true, dhash: true, checkedAt: true },
      orderBy: { checkedAt: 'asc' },
      take: 20,
    });
    const twin = earlier.find(
      (row) => hammingDistance(row.dhash, quality.dhash) <= DUPLICATE_MAX_DISTANCE,
    );
    const flags =
      twin === undefined ? [...quality.flags] : [...new Set([...quality.flags, 'duplicate'])];
    const bands = dhashBands(quality.dhash);
    const copied =
      job.sellerId === null || bands.length === 0
        ? undefined
        : await this.#copiedFrom(market, job, job.sellerId, quality.dhash, bands);
    await tx.catalogProductImageQuality.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          imageId: job.imageId,
          productId: job.productId,
          flags,
          metrics: { ...quality.metrics },
          dhash: Uint8Array.from(quality.dhash),
          duplicateOfImageId: twin?.imageId ?? null,
          dhashBands: bands,
          copiedFromImageId: copied?.imageId ?? null,
          copiedFromProductId: copied?.productId ?? null,
          engineVersion: job.engineVersion,
          checkedAt: at(now),
        },
      ],
      skipDuplicates: true,
    });
  }

  /**
   * The earliest checked clean photo of another seller's live product whose fingerprint is within
   * {@link DUPLICATE_MAX_DISTANCE} bits (photo studio 3e). The GIN index on the bands finds the
   * candidates (two such fingerprints share a band unless the only shared ones are plain); platform
   * products and the seller's own products are left out, and so is a draft: a draft of a seller that waits
   * for approval is private (ADR-0071 decision 2). The hint is written once, so a copy checked while
   * the original is a draft gets none (FE-20261226-copied-photo-hint-after-draft).
   */
  async #copiedFrom(
    market: MarketContext,
    job: ClaimedStudioJob,
    sellerId: Id<'Seller'>,
    dhash: Buffer,
    bands: readonly number[],
  ): Promise<{ readonly imageId: string; readonly productId: string } | undefined> {
    const candidates = await this.prisma.tx(market).catalogProductImageQuality.findMany({
      where: {
        marketId: market.marketId,
        dhashBands: { hasSome: [...bands] },
        imageId: { not: job.imageId },
        image: {
          state: 'clean',
          product: {
            scope: 'SELLER',
            ownerSellerId: { not: sellerId },
            status: { notIn: ['draft', 'discarded'] },
          },
        },
      },
      select: { imageId: true, productId: true, dhash: true },
      orderBy: [{ checkedAt: 'asc' }, { imageId: 'asc' }],
      take: COPY_CANDIDATES,
    });
    const found = candidates.find(
      (row) => hammingDistance(row.dhash, dhash) <= DUPLICATE_MAX_DISTANCE,
    );
    return found === undefined ? undefined : { imageId: found.imageId, productId: found.productId };
  }

  async cutoutGate(market: MarketContext, since: Temporal.Instant): Promise<CutoutGateState> {
    const tx = this.prisma.tx(market);
    const current = await tx.catalogPhotoStudioSettings.findFirst({
      where: { marketId: market.marketId },
      orderBy: { version: 'desc' },
    });
    const settings = current === null ? DEFAULT_STUDIO_SETTINGS : studioSettingsOf(current);
    if (settings.cutoutMode === 'off') {
      return { mode: 'off', dailyCap: settings.cutoutDailyCap, runsSince: 0, queued: 0 };
    }
    const runsSince = await countCutoutRuns(this.prisma, market, since);
    // The queued partial index (market, priority, created_at) answers this; Re-process all's own
    // backlog is left out (phase 3b).
    const queued = await tx.catalogPhotoStudioJob.count({
      where: {
        marketId: market.marketId,
        status: 'queued',
        priority: { lt: STUDIO_REPROCESS_PRIORITY },
      },
    });
    return { mode: settings.cutoutMode, dailyCap: settings.cutoutDailyCap, runsSince, queued };
  }

  async readySetHasCutout(market: MarketContext, imageId: Id<'ProductImage'>): Promise<boolean> {
    // The newest done job that has a set (the one the panels and the shop read, 3.19b/3.19d).
    const ready = await this.prisma.tx(market).catalogPhotoStudioJob.findFirst({
      where: { marketId: market.marketId, imageId, status: 'done', renditions: { some: {} } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { steps: true },
    });
    // The same rule as the panels' `background` (one definition, so the two cannot drift).
    return ready !== null && cutoutRan(ready.steps);
  }

  async recordCutoutRun(
    market: MarketContext,
    run: {
      readonly jobId: Id<'PhotoStudioJob'>;
      readonly attempt: number;
      readonly engine: string;
      readonly startedAt: Temporal.Instant;
    },
  ): Promise<void> {
    // A second record of the same try (none is expected) adds nothing.
    await this.prisma.tx(market).catalogPhotoStudioCutoutRun.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          jobId: run.jobId,
          attempt: run.attempt,
          engine: run.engine,
          startedAt: at(run.startedAt),
        },
      ],
      skipDuplicates: true,
    });
  }

  async sellerCutoutUse(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    imageId: Id<'ProductImage'>,
    month: Temporal.PlainDate,
  ): Promise<{ readonly counted: boolean; readonly used: number }> {
    const tx = this.prisma.tx(market);
    const counted = await tx.catalogPhotoStudioSellerCutout.findFirst({
      where: { marketId: market.marketId, imageId },
      select: { imageId: true },
    });
    // The (market, seller, month) index answers this.
    const used = await tx.catalogPhotoStudioSellerCutout.count({
      where: { marketId: market.marketId, sellerId, month: dateOf(month) },
    });
    return { counted: counted !== null, used };
  }

  async recordSellerCutout(
    market: MarketContext,
    count: {
      readonly imageId: Id<'ProductImage'>;
      readonly sellerId: Id<'Seller'>;
      readonly month: Temporal.PlainDate;
      readonly countedAt: Temporal.Instant;
    },
  ): Promise<void> {
    // A photo counts once: a second count (another worker at the same moment) adds nothing.
    await this.prisma.tx(market).catalogPhotoStudioSellerCutout.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          imageId: count.imageId,
          sellerId: count.sellerId,
          month: dateOf(count.month),
          countedAt: at(count.countedAt),
        },
      ],
      skipDuplicates: true,
    });
  }

  async release(
    market: MarketContext,
    jobId: Id<'PhotoStudioJob'>,
    workerId: string,
    now: Temporal.Instant,
    outcome:
      | { readonly retry: true; readonly steps: readonly StudioJobStep[] }
      | {
          readonly retry: false;
          readonly code: StudioFailureCode;
          readonly steps: readonly StudioJobStep[];
        },
  ): Promise<boolean> {
    const { count } = await this.prisma.tx(market).catalogPhotoStudioJob.updateMany({
      where: { marketId: market.marketId, id: jobId, status: 'running', lockedBy: workerId },
      data: outcome.retry
        ? {
            status: 'queued',
            lockedBy: null,
            leaseExpiresAt: null,
            failureCode: null,
            finishedAt: null,
            steps: stepsJson(outcome.steps),
          }
        : {
            status: 'failed',
            lockedBy: null,
            leaseExpiresAt: null,
            failureCode: outcome.code,
            finishedAt: at(now),
            steps: stepsJson(outcome.steps),
          },
    });
    return count === 1;
  }
}
