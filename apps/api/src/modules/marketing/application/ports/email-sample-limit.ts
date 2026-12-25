import type { Id, MarketContext } from '@mondapac/shared-kernel';

/** How many sample emails one admin may send themselves in an hour. */
export const MAX_SAMPLES_PER_HOUR = 10;

export interface EmailSampleLimit {
  /** Counts one more sample of the admin; false when the hour is full. */
  take(market: MarketContext, accountId: Id<'Account'>): Promise<boolean>;
}

export const EMAIL_SAMPLE_LIMIT = Symbol('EMAIL_SAMPLE_LIMIT');
