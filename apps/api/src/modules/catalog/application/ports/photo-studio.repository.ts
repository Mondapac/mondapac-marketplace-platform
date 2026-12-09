import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';

/** The version of the studio engine and its steps; a new engine is new work for every photo. */
export const STUDIO_ENGINE_VERSION = 'studio-1';

/** The studio settings of a Market at one version (admin page: phase 3). */
export interface StudioSettings {
  readonly version: number;
  /** New photos get a private master and a job only while this is true. */
  readonly enabled: boolean;
  readonly backgroundHex: string;
  readonly fillPercent: number;
  readonly shadowStrength: number;
  readonly retouchStrength: number;
}

/** The file a master was written as. */
export interface StoredMaster {
  readonly objectKey: string;
  readonly sha256: Buffer;
  readonly byteSize: number;
  readonly width: number;
  readonly height: number;
}

/** 0: a seller's own photo. 1: a photo of an import (lower). */
export type StudioJobPriority = 0 | 1;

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
}

/** The photo studio's own rows: settings, masters and the job queue (photo studio phase 1a). */
export interface PhotoStudioRepository {
  /** The highest settings version of the Market; null when none was ever saved (studio off). */
  currentSettings(market: MarketContext): Promise<StudioSettings | null>;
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
   * added the job, false when the same work was queued before.
   */
  enqueue(market: MarketContext, job: StudioJobRequest): Promise<boolean>;
}

export const PHOTO_STUDIO_REPOSITORY = Symbol('PHOTO_STUDIO_REPOSITORY');

/** The queue priority of the studio job a use case queues: 0 by default; the seller import asks for 1. */
export const STUDIO_PRIORITY = Symbol('STUDIO_PRIORITY');
