import type { Id, MarketContext } from '@mondapac/shared-kernel';

/** Counts the tests of a connection; a counter that cannot be read rejects, so no test runs. */
export interface ConnectionTestLimit {
  /** Null when one more test may run now, else in how many seconds. */
  take(
    market: MarketContext,
    by: Id<'Account'>,
    service: string,
    purpose: 'button' | 'save',
  ): Promise<number | null>;
}

export const CONNECTION_TEST_LIMIT = Symbol('CONNECTION_TEST_LIMIT');
