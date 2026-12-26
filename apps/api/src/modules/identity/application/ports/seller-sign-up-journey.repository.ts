import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  SellerSignUpPageStart,
  SellerSignUpProgress,
} from '../../contracts/seller-sign-up-journeys.facade';

/**
 * `identity.seller_sign_up_journeys` (seller sign-up 4.2): how far each seller sign-up with an
 * emailed code got, for reporting's funnel. Written in the unit of the step it records, by request
 * id: a request without a row (one older than the table) changes nothing. No address, name or
 * account is stored, and nothing here ever refuses a sign-up.
 */
export interface SellerSignUpJourneyRepository {
  /**
   * A code was asked for. The unfinished sign-up of `replaces` goes on with the new request; with
   * none, a new sign-up starts.
   */
  asked(
    market: MarketContext,
    request: {
      readonly id: Id<'SellerSignUpJourney'>;
      readonly requestId: Id<'SellerSignUpRequest'>;
      readonly replaces: Id<'SellerSignUpRequest'> | null;
      readonly at: Temporal.Instant;
    },
  ): Promise<void>;
  /** The right code was entered; the first time counts. */
  emailProven(
    market: MarketContext,
    requestId: Id<'SellerSignUpRequest'>,
    at: Temporal.Instant,
  ): Promise<void>;
  /** The sign-up ended in this seller. */
  accountMade(
    market: MarketContext,
    requestId: Id<'SellerSignUpRequest'>,
    sellerId: Id<'Seller'>,
  ): Promise<void>;
  /** The address already had an account, so this was no sign-up. */
  hadAccount(market: MarketContext, requestId: Id<'SellerSignUpRequest'>): Promise<void>;
  /** The sign-ups started at `since` or later, oldest first, after `after`. */
  startedSince(
    market: MarketContext,
    since: Temporal.Instant,
    after: SellerSignUpPageStart | null,
    limit: number,
  ): Promise<readonly SellerSignUpProgress[]>;
  /** Deletes the sign-ups started before `before`; answers how many went. */
  purgeStartedBefore(market: MarketContext, before: Temporal.Instant): Promise<number>;
}

export const SELLER_SIGN_UP_JOURNEY_REPOSITORY = Symbol('SELLER_SIGN_UP_JOURNEY_REPOSITORY');
