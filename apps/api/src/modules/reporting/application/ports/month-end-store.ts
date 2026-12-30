import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { MonthEndMonth } from '../../domain/month-end';
import type { MonthEndFigures } from '../../domain/month-end-figures';
import type {
  MonthEndFailure,
  MonthEndFile,
  MonthEndPackage,
  MonthEndRequest,
} from '../../domain/month-end-package';

/** A waiting request a worker took to build it. */
export interface TakenMonthEnd extends MonthEndRequest {
  /** How often it was taken, this time included: the end of the build must still find this number. */
  readonly takes: number;
}

export type MonthEndOutcome =
  | {
      readonly state: 'ready';
      readonly version: number;
      readonly file: MonthEndFile;
      readonly figures: MonthEndFigures;
    }
  | { readonly state: 'unchanged' }
  | { readonly state: 'failed'; readonly failure: MonthEndFailure };

/** `reporting.month_end_packages`, inside the caller's unit and for its Market only. */
export interface MonthEndStore {
  /** Asks for a package. When one of the month waits already, that one, and `created` is false. */
  request(
    market: MarketContext,
    request: MonthEndRequest,
  ): Promise<{ readonly id: Id<'MonthEndPackage'>; readonly created: boolean }>;
  /** The requests of the months, oldest first. */
  ofMonths(
    market: MarketContext,
    from: MonthEndMonth,
    to: MonthEndMonth,
  ): Promise<readonly MonthEndPackage[]>;
  version(
    market: MarketContext,
    month: MonthEndMonth,
    version: number,
  ): Promise<MonthEndPackage | null>;
  /** Takes the oldest waiting request that nobody took since `staleBefore`; null: nothing to do. */
  take(
    market: MarketContext,
    now: Temporal.Instant,
    staleBefore: Temporal.Instant,
  ): Promise<TakenMonthEnd | null>;
  /** Ends a request; false when another worker took it meanwhile. */
  finish(
    market: MarketContext,
    taken: TakenMonthEnd,
    outcome: MonthEndOutcome,
    at: Temporal.Instant,
  ): Promise<boolean>;
  /** The versions made before `edge` whose file is still there, oldest first. */
  filesBefore(
    market: MarketContext,
    edge: Temporal.Instant,
    limit: number,
  ): Promise<readonly { readonly id: Id<'MonthEndPackage'>; readonly objectKey: string }[]>;
  markPurged(market: MarketContext, id: Id<'MonthEndPackage'>, at: Temporal.Instant): Promise<void>;
  /** Those of the keys that no version names. */
  unknownKeys(market: MarketContext, keys: readonly string[]): Promise<readonly string[]>;
}

export const MONTH_END_STORE = Symbol('reporting.MonthEndStore');
