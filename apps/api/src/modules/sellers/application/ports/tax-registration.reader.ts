import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';

/** The one period of a seller in force at an instant: its id and the answer, nothing else. */
export interface TaxPeriodInForce {
  readonly periodId: Id<'TaxRegistrationPeriod'>;
  readonly registered: boolean;
}

/** Reads the registration periods of many sellers at one instant, in the open unit. */
export interface TaxRegistrationReader {
  /** A seller of the Market without a period at `at`, and any other id, is absent from the map. */
  inForceAt(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
    at: Temporal.Instant,
  ): Promise<ReadonlyMap<Id<'Seller'>, TaxPeriodInForce>>;
}

export const TAX_REGISTRATION_READER = Symbol('TAX_REGISTRATION_READER');
