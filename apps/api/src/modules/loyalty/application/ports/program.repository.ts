import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { ProgramVersion, RateRow } from '../../domain/program-terms';

/** What buyers call the points. The highest version is the name now. */
export interface ProgramName {
  readonly version: number;
  readonly name: string;
  readonly setAt: Temporal.Instant;
  readonly setBy: Id<'Account'>;
}

/**
 * The published versions of the points program and the name of the points, inside the caller's unit
 * and scoped to its Market. Rows are only added. A read throws when a version cannot be understood.
 */
export interface ProgramRepository {
  /** The version in force at an instant; one that was cancelled never is. */
  inForce(market: MarketContext, at: Temporal.Instant): Promise<ProgramVersion | null>;
  /** The rates of every version that began by an instant and was not cancelled. */
  startedRates(market: MarketContext, at: Temporal.Instant): Promise<readonly RateRow[]>;
  /** The version that waits to start after an instant, if one does. */
  scheduled(market: MarketContext, after: Temporal.Instant): Promise<ProgramVersion | null>;
  /** The number of the newest version, cancelled or not; 0 before the first. */
  lastVersion(market: MarketContext): Promise<number>;
  /** The newest first, cancelled ones too, from below `before` on. */
  list(
    market: MarketContext,
    before: number | null,
    limit: number,
  ): Promise<readonly ProgramVersion[]>;
  /** False when another admin took this number. */
  insert(market: MarketContext, version: ProgramVersion): Promise<boolean>;
  /** False when it was cancelled before. */
  cancel(
    market: MarketContext,
    version: number,
    at: Temporal.Instant,
    by: Id<'Account'>,
  ): Promise<boolean>;
  name(market: MarketContext): Promise<ProgramName | null>;
  /** False when another admin took this number. */
  insertName(market: MarketContext, name: ProgramName): Promise<boolean>;
}

export const PROGRAM_REPOSITORY = Symbol('PROGRAM_REPOSITORY');
