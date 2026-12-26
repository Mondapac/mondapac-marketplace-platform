import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { InstantWindow } from '../../domain/period';
import type { SellerProgressTimes, SellerSignUpTimes } from '../../domain/seller-sign-ups';
import type { StartedSellerSignUp } from './seller-sign-up-sources';

/** A sign-up whose seller has no sale yet. */
export interface OpenSellerSignUp {
  readonly signUpId: string;
  readonly sellerId: Id<'Seller'>;
  readonly times: SellerProgressTimes;
}

/** `reporting.seller_sign_ups` (seller sign-up 4.2). Every method runs in the caller's unit. */
export interface SellerSignUpStore {
  /** When the newest kept sign-up started; null with none. */
  newestStart(market: MarketContext): Promise<Temporal.Instant | null>;
  /**
   * Keeps what identity says of these sign-ups: adds the new ones, fills in a proven email and a
   * seller, and removes those whose address had an account. Answers how many rows changed.
   */
  keepStarted(
    market: MarketContext,
    signUps: readonly StartedSellerSignUp[],
    now: Temporal.Instant,
  ): Promise<number>;
  /** The sign-ups with a seller and no sale yet, by id after `after`. */
  openAfter(
    market: MarketContext,
    after: string | null,
    limit: number,
  ): Promise<readonly OpenSellerSignUp[]>;
  /** When each of these sellers had its first paid order, from reporting's own sales. */
  firstSales(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, Temporal.Instant>>;
  keepTimes(
    market: MarketContext,
    signUpId: string,
    times: SellerProgressTimes,
    now: Temporal.Instant,
  ): Promise<void>;
  /** Deletes the sign-ups started before `before`; answers how many went. */
  purgeStartedBefore(market: MarketContext, before: Temporal.Instant): Promise<number>;
  /** The sign-ups started in the window: how many, and the times of those with a proven email. */
  startedIn(
    market: MarketContext,
    window: InstantWindow,
  ): Promise<{ readonly started: number; readonly proven: readonly SellerSignUpTimes[] }>;
}

export const SELLER_SIGN_UP_STORE = Symbol('reporting.SellerSignUpStore');
