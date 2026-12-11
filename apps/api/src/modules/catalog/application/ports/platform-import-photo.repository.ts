import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';

/** A picture staged for a job: the cleaned lower-case name and its size. */
export interface StagedImportPhoto {
  readonly nameKey: string;
  readonly bytes: number;
}

/**
 * The staged pictures of the admin import's photo step (catalog data design 3.29-2, photo studio
 * phase 3h). The rows say which names have a picture; the pictures are in the {@link ImportPhotoStore}.
 * Every method runs in the open unit of the caller.
 */
export interface PlatformImportPhotoRepository {
  /** The names staged for the job, with their sizes. */
  staged(market: MarketContext, id: Id<'PlatformImport'>): Promise<readonly StagedImportPhoto[]>;

  /** How many pictures and bytes the job holds (the per-job caps). */
  totals(
    market: MarketContext,
    id: Id<'PlatformImport'>,
  ): Promise<{ readonly count: number; readonly bytes: number }>;

  /** Records a staged name. False when the name was already staged (nothing is changed). */
  stage(
    market: MarketContext,
    photo: {
      readonly jobId: Id<'PlatformImport'>;
      readonly nameKey: string;
      readonly bytes: number;
      readonly stagedAt: Temporal.Instant;
    },
  ): Promise<boolean>;

  /** Forgets a staged name (the picture was refused or could not be written). */
  unstage(market: MarketContext, id: Id<'PlatformImport'>, nameKey: string): Promise<void>;

  /** The distinct photo names the READY rows of the job list, in first-seen order. */
  listedNames(market: MarketContext, id: Id<'PlatformImport'>): Promise<readonly string[]>;
}

export const PLATFORM_IMPORT_PHOTO_REPOSITORY = Symbol('CATALOG_PLATFORM_IMPORT_PHOTO_REPOSITORY');

/**
 * Private storage of the staged pictures (ADR-0016). The key is built from the Market, the job id
 * and a hash of the name, never from request text. A job's file and its pictures go together:
 * deleting the file with `ImportFileStore.delete` removes the job's pictures too.
 */
export interface ImportPhotoStore {
  put(
    market: MarketContext,
    id: Id<'PlatformImport'>,
    nameKey: string,
    bytes: Buffer,
  ): Promise<void>;
  get(market: MarketContext, id: Id<'PlatformImport'>, nameKey: string): Promise<Buffer | null>;
  delete(market: MarketContext, id: Id<'PlatformImport'>, nameKey: string): Promise<void>;
}

export const IMPORT_PHOTO_STORE = Symbol('CATALOG_IMPORT_PHOTO_STORE');
