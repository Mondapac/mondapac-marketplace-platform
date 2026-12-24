import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { BrandStatus } from '../../domain/brand';

/** The seller notice of a proposal merge: none, held until due, sent, or cancelled by an Undo. */
export type BrandMergeNoticeState = 'none' | 'pending' | 'sent' | 'cancelled';

/**
 * One merge of a source brand into a target (brands upgrade PR 2.1): what it changed on the shared
 * brands, so Undo can put it back. Brands are shared by every Market, so this record is too.
 */
export interface BrandMergeRecord {
  readonly id: Id<'BrandMerge'>;
  readonly sourceBrandId: Id<'Brand'>;
  readonly targetBrandId: Id<'Brand'>;
  /** The status the source had before the merge; `archived` for one a refused Restore sent here. */
  readonly sourcePriorStatus: BrandStatus;
  /** Whether the source was a seller's proposal. */
  readonly proposal: boolean;
  /**
   * The source's own spellings that moved to the target, exactly as stored. For a source that was
   * archived already: those the target got anew; the source keeps its set-aside ones.
   */
  readonly sourceAliases: readonly string[];
  /** The spelling made of the source's name on the target; null when none was new. */
  readonly nameAlias: string | null;
  /** The brands whose open Duplicates rows the merge resolved. */
  readonly resolvedCandidates: readonly Id<'Brand'>[];
  readonly mergedBy: Id<'Account'>;
  readonly mergedAt: Temporal.Instant;
  /** The Markets whose run is not undone. */
  readonly openRuns: number;
  readonly undoneAt: Temporal.Instant | null;
  readonly undoneBy: Id<'Account'> | null;
  readonly version: number;
}

/** One Market's part of a merge. */
export interface BrandMergeRun {
  readonly id: Id<'BrandMergeRun'>;
  readonly mergeId: Id<'BrandMerge'>;
  readonly mergedBy: Id<'Account'>;
  readonly mergedAt: Temporal.Instant;
  /** The last moment this Market may undo. */
  readonly undoUntil: Temporal.Instant;
  readonly productsMoved: number;
  readonly productsLinked: number;
  readonly noticeState: BrandMergeNoticeState;
  readonly noticeDueAt: Temporal.Instant | null;
  readonly undoneAt: Temporal.Instant | null;
  readonly undoneBy: Id<'Account'> | null;
  readonly productsBack: number | null;
  readonly productsKept: number | null;
  readonly version: number;
}

/** A held seller notice that is due, with the facts its event needs. */
export interface DueBrandMergeNotice {
  readonly runId: Id<'BrandMergeRun'>;
  readonly runVersion: number;
  readonly sourceBrandId: Id<'Brand'>;
}

/**
 * The store of brand merges, their runs and the products they moved (brands upgrade PR 2.1).
 * Every method runs in the open unit of the use case, which is opened for the request's Market:
 * merges are shared, runs and moves are the unit's Market's only.
 */
export interface BrandMergeStore {
  /** The merge of `sourceBrandId` that is not undone, if any (at most one). */
  openMergeOf(market: MarketContext, sourceBrandId: Id<'Brand'>): Promise<BrandMergeRecord | null>;

  byId(market: MarketContext, mergeId: Id<'BrandMerge'>): Promise<BrandMergeRecord | null>;

  /** The merges where the brand is the source or the target, newest first, at most `limit`. */
  ofBrand(
    market: MarketContext,
    brandId: Id<'Brand'>,
    limit: number,
  ): Promise<readonly BrandMergeRecord[]>;

  addMerge(market: MarketContext, merge: BrandMergeRecord): Promise<void>;

  /**
   * Writes the changed counters of a merge under the version it was read at. Throws
   * `StaleAggregateError` when it changed since.
   */
  saveMerge(market: MarketContext, merge: BrandMergeRecord, expectedVersion: number): Promise<void>;

  /** This Market's run of a merge. */
  runOf(market: MarketContext, mergeId: Id<'BrandMerge'>): Promise<BrandMergeRun | null>;

  /** This Market's runs of these merges. */
  runsOf(
    market: MarketContext,
    mergeIds: readonly Id<'BrandMerge'>[],
  ): Promise<readonly BrandMergeRun[]>;

  addRun(market: MarketContext, run: BrandMergeRun): Promise<void>;

  /** Writes a changed run under the version it was read at; `StaleAggregateError` otherwise. */
  saveRun(market: MarketContext, run: BrandMergeRun, expectedVersion: number): Promise<void>;

  /**
   * Re-points this Market's products from `from` to `to` and records each one, with its brand text
   * key, as a move of `runId`. In pages, all in the open unit. The number moved.
   */
  moveProducts(
    market: MarketContext,
    input: {
      readonly runId: Id<'BrandMergeRun'>;
      readonly from: Id<'Brand'>;
      readonly to: Id<'Brand'>;
    },
  ): Promise<number>;

  /** Records products that had no brand and were linked to the target as moves of `runId`. */
  recordLinked(
    market: MarketContext,
    runId: Id<'BrandMergeRun'>,
    productIds: readonly string[],
  ): Promise<void>;

  /**
   * Moves back the products of a run that still point at `target` with the brand text key they had
   * at the merge: a moved product to `source`, a linked one to no brand. The products that went
   * back and the moves left behind (published again since, or moved on by an admin).
   */
  returnProducts(
    market: MarketContext,
    input: {
      readonly runId: Id<'BrandMergeRun'>;
      readonly source: Id<'Brand'>;
      readonly target: Id<'Brand'>;
    },
  ): Promise<{ readonly back: number; readonly kept: number }>;

  /** How many moves of a run could go back now (the Status card's "9 of 11"). */
  returnable(
    market: MarketContext,
    input: { readonly runId: Id<'BrandMergeRun'>; readonly target: Id<'Brand'> },
  ): Promise<{ readonly back: number; readonly total: number }>;

  /** Opens again the Duplicates rows a merge resolved, when they are still resolved as merged. */
  reopenCandidates(market: MarketContext, brandIds: readonly Id<'Brand'>[]): Promise<number>;

  /** The open Duplicates rows of these brands (merge impact). */
  openCandidates(
    market: MarketContext,
    brandIds: readonly Id<'Brand'>[],
  ): Promise<readonly Id<'Brand'>[]>;

  /**
   * The open Duplicates rows of the group the brand's own open row is in (the brand included);
   * empty when the brand has no open row (merge impact).
   */
  openGroupOf(market: MarketContext, brandId: Id<'Brand'>): Promise<readonly Id<'Brand'>[]>;

  /**
   * This Market's products that point at each brand and their distinct sellers, and the distinct
   * sellers of all of them together (merge impact).
   */
  productStats(
    market: MarketContext,
    brandIds: readonly Id<'Brand'>[],
  ): Promise<{
    readonly byBrand: ReadonlyMap<string, { readonly products: number; readonly sellers: number }>;
    readonly sellers: number;
  }>;

  /**
   * Re-points to `to` the spellings of `from` that are among `aliases` (exact text); the number
   * moved. Undo hands the source's own spellings back.
   */
  returnAliases(
    market: MarketContext,
    input: {
      readonly from: Id<'Brand'>;
      readonly to: Id<'Brand'>;
      readonly aliases: readonly string[];
    },
  ): Promise<number>;

  /** This Market's held seller notices due at `now`, oldest first, at most `limit`. */
  dueNotices(
    market: MarketContext,
    now: Temporal.Instant,
    limit: number,
  ): Promise<readonly DueBrandMergeNotice[]>;

  /** Marks a held notice as sent when it is still pending at that version; whether it was. */
  markNoticeSent(
    market: MarketContext,
    runId: Id<'BrandMergeRun'>,
    expectedVersion: number,
  ): Promise<boolean>;

  /**
   * Deletes the moves of this Market's runs whose Undo ended before `now`, at most `runs` runs a
   * call. The number of runs cleared.
   */
  purgeMoves(market: MarketContext, now: Temporal.Instant, runs: number): Promise<number>;
}

export const BRAND_MERGE_STORE = Symbol('BRAND_MERGE_STORE');
