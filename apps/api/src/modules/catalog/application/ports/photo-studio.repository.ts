import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';

/** The version of the studio engine and its steps; a new engine is new work for every photo. */
export const STUDIO_ENGINE_VERSION = 'studio-1';

/** The cutout modes of a Market (phase 2c-1): no cutout, or the model on the worker's CPU. */
export const CUTOUT_MODES = ['off', 'local-cpu'] as const;
export type CutoutMode = (typeof CUTOUT_MODES)[number];

/** The bounds of the Market's daily cutout cap (CHECK on the column). */
export const CUTOUT_DAILY_CAP_MIN = 1;
export const CUTOUT_DAILY_CAP_MAX = 5000;

/** The studio settings of a Market at one version (admin page: phase 3). */
export interface StudioSettings {
  readonly version: number;
  /** New photos get a private master and a job only while this is true. */
  readonly enabled: boolean;
  readonly backgroundHex: string;
  readonly fillPercent: number;
  readonly shadowStrength: number;
  readonly retouchStrength: number;
  /** The cutout switch (phase 2c-1); read by the worker before each photo. */
  readonly cutoutMode: CutoutMode;
  /** The most cutouts the worker may start in 24 hours. */
  readonly cutoutDailyCap: number;
  /** The invisible mark (phase 3g): the worker hides the photo's mark number in every size. */
  readonly invisibleMark: boolean;
}

/**
 * The built-in settings of a Market that never saved any (version 0): studio and cutout off. The
 * first saved version starts from these.
 */
export const DEFAULT_STUDIO_SETTINGS: StudioSettings = Object.freeze({
  version: 0,
  enabled: false,
  backgroundHex: '#FFFFFF',
  fillPercent: 85,
  shadowStrength: 40,
  retouchStrength: 50,
  cutoutMode: 'off',
  cutoutDailyCap: 100,
  invisibleMark: true,
});

/** A saved settings version with who saved it and when (null for the built-in version 0). */
export interface StudioSettingsRecord {
  readonly settings: StudioSettings;
  readonly createdAt: Temporal.Instant | null;
  readonly createdBy: Id<'Account'> | null;
}

/** The file a master was written as. */
export interface StoredMaster {
  readonly objectKey: string;
  readonly sha256: Buffer;
  readonly byteSize: number;
  readonly width: number;
  readonly height: number;
}

/**
 * 0: a seller's own photo. 1: a photo of an import (lower). 2: Re-process all (phase 3b, lowest),
 * so a long re-run never holds back the photos sellers upload meanwhile.
 */
export type StudioJobPriority = 0 | 1 | 2;

/** The queue priority of the jobs Re-process all queues. */
export const STUDIO_REPROCESS_PRIORITY: StudioJobPriority = 2;

/**
 * A photo that Re-process all would queue (phase 3b): clean, with no upload-key job at the
 * current settings and engine version. `legacy` is a photo with no private master (uploaded
 * before the studio): the worker makes its studio version from the stored `large` JPEG.
 */
export interface StudioReprocessCandidate {
  readonly imageId: Id<'ProductImage'>;
  readonly productId: Id<'Product'>;
  readonly legacy: boolean;
}

/** The work of a version for Re-process all. */
export interface StudioWorkVersion {
  readonly settingsVersion: number;
  readonly engineVersion: string;
}

/** The state of a studio job in the queue. */
export type StudioJobStatus = 'queued' | 'running' | 'done' | 'failed';

export interface StudioJobRequest {
  readonly id: Id<'PhotoStudioJob'>;
  readonly imageId: Id<'ProductImage'>;
  readonly productId: Id<'Product'>;
  readonly settingsVersion: number;
  readonly engineVersion: string;
  readonly priority: StudioJobPriority;
  readonly createdAt: Temporal.Instant;
  /**
   * The seller account that asked for this photo's background removal (phase 2d, Remove
   * background): the job is a request, outside the idempotency key of the upload's jobs, and at
   * most one is open per photo. Absent for the jobs the upload queues.
   */
  readonly cutoutRequestedBy?: Id<'Account'>;
  /**
   * The admin account that asked to re-process this one photo (phase 3c, the product version
   * review): like a request, outside the upload's key and at most one open per photo. Never with
   * `cutoutRequestedBy`. The worker treats it as Re-process all does: no seller quota.
   */
  readonly reprocessRequestedBy?: Id<'Account'>;
}

/** What a seller's submit needs to queue the photos that were never checked (ADR-0071). */
export interface UncheckedPhotoQueue extends Pick<
  PhotoStudioRepository,
  'currentSettings' | 'enqueue'
> {
  /** Of these photos of the product, the clean ones with a private master and no studio job of any kind. */
  photosWithoutJob(
    market: MarketContext,
    productId: Id<'Product'>,
    imageIds: readonly string[],
  ): Promise<readonly Id<'ProductImage'>[]>;
}

/** The photo studio's own rows: settings, masters and the job queue (photo studio phase 1a). */
export interface PhotoStudioRepository {
  /** The highest settings version of the Market; null when none was ever saved (studio off). */
  currentSettings(market: MarketContext): Promise<StudioSettings | null>;
  /** The highest settings version with who saved it; null when none was ever saved. */
  currentSettingsRecord(market: MarketContext): Promise<StudioSettingsRecord | null>;
  /**
   * Saves `settings` as the next version (`settings.version`). False when that version exists
   * already (another admin saved first): nothing is written.
   */
  appendSettings(
    market: MarketContext,
    settings: StudioSettings,
    createdAt: Temporal.Instant,
    createdBy: Id<'Account'>,
  ): Promise<boolean>;
  /** How many cutouts the worker started in the Market since `since` (the daily cap's count). */
  cutoutRunsSince(market: MarketContext, since: Temporal.Instant): Promise<number>;
  /** Records the master of a photo; the photo row is already written in the same unit. */
  addMaster(
    market: MarketContext,
    imageId: Id<'ProductImage'>,
    productId: Id<'Product'>,
    master: StoredMaster,
    createdAt: Temporal.Instant,
  ): Promise<void>;
  /**
   * Queues one job. Idempotent by (photo, settings version, engine version): true when this call
   * added the job, false when the same work was queued before. A request (`cutoutRequestedBy`) is
   * refused (false) while another request of the photo is queued or running.
   */
  enqueue(market: MarketContext, job: StudioJobRequest): Promise<boolean>;
  /**
   * Re-process all (phase 3b): the clean photos of the Market with no upload-key job at `work`,
   * by id after `afterId` (a keyset cursor kept within one run, so a page never walks the photos
   * already queued again), at most `limit`. Queuing them takes them off the list, so a run that
   * stops is resumed by running again from the start (no stored cursor).
   */
  reprocessCandidates(
    market: MarketContext,
    work: StudioWorkVersion,
    page: { readonly afterId: string | null; readonly limit: number },
  ): Promise<readonly StudioReprocessCandidate[]>;
  /**
   * How many photos {@link reprocessCandidates} would list in all; with `legacy`, also how many of
   * them have no master (a second count: only the admin's confirm dialog asks it).
   */
  countReprocessCandidates(
    market: MarketContext,
    work: StudioWorkVersion,
    options?: { readonly legacy?: boolean },
  ): Promise<{ readonly photos: number; readonly legacy: number | null }>;
  /**
   * Queues several jobs of the upload's key in one statement (Re-process all). A job whose work is
   * queued already adds nothing. Returns how many were added.
   */
  enqueueMany(market: MarketContext, jobs: readonly StudioJobRequest[]): Promise<number>;
  /**
   * How many photos of the seller were counted against its background removal quota in the month
   * starting `month` (the Market's calendar month; phase 2d).
   */
  sellerCutoutsInMonth(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    month: Temporal.PlainDate,
  ): Promise<number>;
  /** Whether the photo was counted against a seller's quota already (it never counts again). */
  cutoutCounted(market: MarketContext, imageId: Id<'ProductImage'>): Promise<boolean>;
  /**
   * How many Remove background requests were queued since `since`: of one photo, or of all the
   * photos of one seller's products (the use case's limits; phase 2d).
   */
  cutoutRequestsSince(
    market: MarketContext,
    of: { readonly imageId: Id<'ProductImage'> } | { readonly sellerId: Id<'Seller'> },
    since: Temporal.Instant,
  ): Promise<number>;
}

/**
 * The most Remove background requests one seller may queue in 24 hours, whatever its plan: each one
 * is a whole studio job, even when its cutout is then skipped (phase 2d; Hassan).
 */
export const CUTOUT_REQUESTS_PER_SELLER_DAY = 100;

/** The window of the request limits and of the Market's daily cutout cap: the last 24 hours. */
export const CUTOUT_CAP_WINDOW_MS = 24 * 60 * 60 * 1000;

/** The first day of the Market calendar month of a `YYYY-MM-DD` Market day (the quota's month). */
export function monthOfDay(day: string): Temporal.PlainDate {
  return Temporal.PlainDate.from(day).with({ day: 1 });
}

export const PHOTO_STUDIO_REPOSITORY = Symbol('PHOTO_STUDIO_REPOSITORY');

/** The queue priority of the studio job a use case queues: 0 by default; the seller import asks for 1. */
export const STUDIO_PRIORITY = Symbol('STUDIO_PRIORITY');
