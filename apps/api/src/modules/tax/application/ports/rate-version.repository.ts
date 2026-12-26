import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { DatedRates, DraftStart, RateTable } from '../../domain/rate-version';

export interface RateVersionRecord extends DatedRates {
  /** Raised by every write. */
  readonly version: number;
  readonly name: string;
  /** A draft that starts when it is scheduled; stays true on the version it became. */
  readonly startsNow: boolean;
  readonly scheduledAt: Temporal.Instant | null;
  readonly scheduledBy: Id<'Account'> | null;
  readonly scheduleReason: string | null;
  readonly cancelledAt: Temporal.Instant | null;
  readonly cancelledBy: Id<'Account'> | null;
  readonly cancelReason: string | null;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
  readonly updatedBy: Id<'Account'>;
}

/** Who writes, when, and the row version the write replaces. */
export interface VersionStamp {
  readonly id: Id<'TaxStrategy'>;
  readonly expectedVersion: number;
  readonly at: Temporal.Instant;
  readonly by: Id<'Account'>;
}

export interface DraftContent {
  readonly name: string;
  readonly rates: RateTable;
  readonly start: DraftStart;
}

/**
 * The rate versions of one Market (`tax.tax_strategies`). Every method runs inside the caller's unit
 * and is scoped by the Market. A write whose row is no longer at `expectedVersion` throws
 * `StaleAggregateError`; the database refuses what a version's state does not allow.
 */
export interface RateVersionRepository {
  /** Newest first, at most `limit`. */
  list(market: MarketContext, limit: number): Promise<readonly RateVersionRecord[]>;
  /** Every scheduled version, whatever its start: what decides the rates in force. */
  scheduled(market: MarketContext): Promise<readonly RateVersionRecord[]>;
  find(market: MarketContext, id: Id<'TaxStrategy'>): Promise<RateVersionRecord | null>;
  /**
   * The version in force at `instant`, or null for the built-in rates. Throws when its stored rates
   * are damaged: the caller then has no tax.
   */
  inForceAt(market: MarketContext, instant: Temporal.Instant): Promise<RateVersionRecord | null>;
  countDrafts(market: MarketContext): Promise<number>;

  /** Takes the Market's lock row for the rest of the unit: writes of its versions serialise. */
  lock(market: MarketContext, at: Temporal.Instant): Promise<void>;
  insertDraft(
    market: MarketContext,
    draft: DraftContent & Omit<VersionStamp, 'expectedVersion'>,
  ): Promise<void>;
  saveDraft(market: MarketContext, draft: DraftContent & VersionStamp): Promise<void>;
  removeDraft(
    market: MarketContext,
    stamp: Pick<VersionStamp, 'id' | 'expectedVersion'>,
  ): Promise<void>;
  schedule(
    market: MarketContext,
    change: VersionStamp & { readonly startsAt: Temporal.Instant; readonly reason: string },
  ): Promise<void>;
  cancel(market: MarketContext, change: VersionStamp & { readonly reason: string }): Promise<void>;
}

export const RATE_VERSION_REPOSITORY = Symbol('TAX_RATE_VERSION_REPOSITORY');
