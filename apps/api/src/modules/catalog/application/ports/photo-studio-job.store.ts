import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { CutoutMode, StudioSettings } from './photo-studio.repository';

/** The most times a job is taken (each claim counts) before it is given up. */
export const STUDIO_MAX_ATTEMPTS = 3;

/** A job a worker holds: what to process, and the settings it was queued with. */
export interface ClaimedStudioJob {
  readonly id: Id<'PhotoStudioJob'>;
  readonly imageId: Id<'ProductImage'>;
  readonly productId: Id<'Product'>;
  /**
   * The owning seller of a seller's product, whose membership decides its background removal;
   * null for a platform product (no quota, the Market's daily cap only).
   */
  readonly sellerId: Id<'Seller'> | null;
  readonly engineVersion: string;
  /**
   * The seller asked for this photo's background removal (phase 2d, Remove background): a plan in
   * `manual` mode lets the cutout run for it.
   */
  readonly cutoutRequested: boolean;
  /** Claims so far, this one included. */
  readonly attempts: number;
  /**
   * The picture to process: the private master, or for a legacy photo (no master: uploaded before
   * the studio, queued by Re-process all) its stored `large` JPEG.
   */
  readonly masterObjectKey: string;
  /** The photo has no master and is processed from its `large` JPEG (phase 3b). */
  readonly legacy: boolean;
  /**
   * A job of Re-process all (queue priority 2, phase 3b) or an admin's re-process of one photo
   * (phase 3c): it never spends a seller's quota.
   */
  readonly reprocess: boolean;
  /** The settings at the job's settings version. */
  readonly settings: StudioSettings;
  /**
   * The photo's invisible mark number (phase 3g) when the job's settings have the mark on: the
   * photo's own number, drawn at the first claim that needed it and kept; null when the mark is off.
   */
  readonly mark: number | null;
}

/** One step of the log of a job. */
export interface StudioJobStep {
  readonly step: string;
  readonly outcome: string;
  readonly ms: number;
}

/** The studio version files of a finished job, as they were stored. */
export interface StudioRenditionRecord {
  readonly size: 'thumb' | 'card' | 'medium' | 'large' | 'zoom' | 'og';
  readonly format: 'jpeg' | 'webp' | 'avif';
  readonly objectKey: string;
  readonly sha256: Buffer;
  readonly byteSize: number;
  readonly width: number;
  readonly height: number;
}

/** The quality control of a photo, recorded with the job's result (phase 1c). */
export interface StudioQualityRecord {
  readonly flags: readonly string[];
  readonly metrics: Readonly<Record<string, string | number>>;
  /** The 64-bit difference hash, 8 bytes. */
  readonly dhash: Buffer;
}

/** `studio.${string}`-free failure codes of a job (stored in `failure_code`). */
export type StudioFailureCode =
  | 'taken-down'
  | 'master-missing'
  | 'unreadable'
  | 'timeout'
  | 'storage-unavailable'
  | 'attempts-exceeded'
  /**
   * A Re-process all job whose cutout the Market refused for now (daily cap, load, the gate
   * unreadable) while the photo's ready set has its background removed: the set is kept rather
   * than replaced by one with the background back (phase 3b).
   */
  | 'cutout-deferred';

/** What the worker reads before a cutout (phase 2c-1): the Market's switch, its cap and load. */
export interface CutoutGateState {
  /** The mode of the Market's current settings version (`off` with none). */
  readonly mode: CutoutMode;
  readonly dailyCap: number;
  /** Cutouts started since the moment asked (24 hours back). */
  readonly runsSince: number;
  /**
   * Jobs of the Market waiting in the queue, Re-process all's own (priority 2) left out: its
   * backlog must not stop the cutout of the photos sellers upload meanwhile (phase 3b).
   */
  readonly queued: number;
}

/** What {@link PhotoStudioJobStore.complete} did. */
export type StudioCompletion =
  | { readonly kind: 'done'; readonly supersededKeys: readonly string[] }
  /** The photo was taken down meanwhile; the job is failed with `taken-down`. */
  | { readonly kind: 'taken-down' }
  /** This worker no longer holds the job (its lease ended and another took it). */
  | { readonly kind: 'lost' };

/**
 * The queue of the photo worker (photo studio phase 1b). A claim is exclusive: of several workers
 * after the same job, one wins (the update names the state it saw, so the loser's update matches
 * no row). A job is held by a lease the worker renews with a heartbeat; a job whose lease ended is
 * taken again, up to {@link STUDIO_MAX_ATTEMPTS} times. Every call is its own short unit; the
 * photo is processed between them, with no unit open.
 */
export interface PhotoStudioJobStore {
  /**
   * Gives up the jobs whose lease ended after their last allowed attempt (`attempts-exceeded`).
   * Returns how many.
   */
  failExhausted(market: MarketContext, now: Temporal.Instant): Promise<number>;
  /**
   * Takes the next job: queued ones by priority and age, then running ones whose lease ended.
   * A job whose photo is taken down, or has neither a master nor a `large` JPEG, is failed on the
   * spot and the next is tried. A photo with no master is processed from its `large` JPEG (legacy).
   * Null when there is none.
   */
  claim(
    market: MarketContext,
    workerId: string,
    now: Temporal.Instant,
    leaseUntil: Temporal.Instant,
  ): Promise<ClaimedStudioJob | null>;
  /** Extends the lease. False when this worker no longer holds the job. */
  heartbeat(
    market: MarketContext,
    jobId: Id<'PhotoStudioJob'>,
    workerId: string,
    now: Temporal.Instant,
    leaseUntil: Temporal.Instant,
  ): Promise<boolean>;
  /**
   * Records the studio version and marks the job done, in one unit, clearing the lease. Older
   * studio sets of the same photo are removed and their keys returned. Refuses (`taken-down`,
   * `lost`) without writing rows when the photo is no longer clean or the lease is gone. The
   * quality record, when given, is written once per photo, with `duplicate` added when another
   * checked photo of the same product (the one that finished first) has a fingerprint within {@link DUPLICATE_MAX_DISTANCE} bits.
   * For a seller's photo it also keeps, for the admin, the earliest like photo of another seller's
   * live product (photo studio 3e, `copied_from_*`).
   */
  complete(
    market: MarketContext,
    job: ClaimedStudioJob,
    workerId: string,
    now: Temporal.Instant,
    steps: readonly StudioJobStep[],
    renditions: readonly StudioRenditionRecord[],
    quality?: StudioQualityRecord,
  ): Promise<StudioCompletion>;
  /** The Market's cutout switch, cap and queue, read in the caller's unit before a cutout. */
  cutoutGate(market: MarketContext, since: Temporal.Instant): Promise<CutoutGateState>;
  /**
   * Whether the photo's newest finished studio set had its background removed (its job logged a
   * cutout `ok:`); read before a Re-process all job would replace it without one (phase 3b).
   */
  readySetHasCutout(market: MarketContext, imageId: Id<'ProductImage'>): Promise<boolean>;
  /** Records that this try of a job starts a cutout (insert-only; counted by the daily cap). */
  recordCutoutRun(
    market: MarketContext,
    run: {
      readonly jobId: Id<'PhotoStudioJob'>;
      readonly attempt: number;
      readonly engine: string;
      readonly startedAt: Temporal.Instant;
    },
  ): Promise<void>;
  /**
   * A seller's background removal quota for one photo (phase 2d), read in the caller's unit:
   * whether the photo was counted already (it never counts again) and how many photos of the
   * seller were counted in the month starting `month` (the Market's calendar month).
   */
  sellerCutoutUse(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    imageId: Id<'ProductImage'>,
    month: Temporal.PlainDate,
  ): Promise<{ readonly counted: boolean; readonly used: number }>;
  /** Counts the photo against the seller's month (insert-only; a second count adds nothing). */
  recordSellerCutout(
    market: MarketContext,
    count: {
      readonly imageId: Id<'ProductImage'>;
      readonly sellerId: Id<'Seller'>;
      readonly month: Temporal.PlainDate;
      readonly countedAt: Temporal.Instant;
    },
  ): Promise<void>;
  /**
   * Ends a try that failed. `retry` puts the job back in the queue (same row, `finished_at` and
   * `failure_code` cleared); otherwise it is failed with the code. Clears the lease either way.
   * False when this worker no longer holds the job.
   */
  release(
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
  ): Promise<boolean>;
}

export const PHOTO_STUDIO_JOB_STORE = Symbol('PHOTO_STUDIO_JOB_STORE');

/** The limits the photo worker runs under (from its config). */
export interface PhotoStudioRunLimits {
  readonly jobTimeoutMs: number;
  /** No cutout while more jobs than this wait in the Market's queue (phase 2c-1). */
  readonly cutoutMaxQueue: number;
  /** No cutout while the 1-minute load per CPU of this machine is above this (phase 2c-1). */
  readonly cutoutMaxLoadPerCpu: number;
  /** The 1-minute load per CPU of this machine; absent = the operating system's. Tests set it. */
  readonly hostLoadPerCpu?: () => number;
}
export const PHOTO_STUDIO_RUN_LIMITS = Symbol('PHOTO_STUDIO_RUN_LIMITS');

/** Used by tests and the worker's `StudioSettings` default. */
export type { StudioSettings };
