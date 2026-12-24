import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { ConfirmedDates } from '../../domain/occasion';

export interface OccasionDatesRecord extends ConfirmedDates {
  readonly id: Id<'OccasionDates'>;
  readonly confirmedAt: Temporal.Instant;
  readonly confirmedByAccountId: Id<'Account'>;
}

/** The dates admins confirmed for the occasions of a Market, one row per occasion and year. */
export interface OccasionDatesRepository {
  ofYears(market: MarketContext, years: readonly number[]): Promise<readonly OccasionDatesRecord[]>;
  find(market: MarketContext, key: string, year: number): Promise<OccasionDatesRecord | null>;
  /** Stores the dates of an occasion and year, replacing the ones there (their id stays). */
  save(market: MarketContext, record: OccasionDatesRecord): Promise<void>;
}

export const OCCASION_DATES_REPOSITORY = Symbol('MARKETING_OCCASION_DATES_REPOSITORY');
