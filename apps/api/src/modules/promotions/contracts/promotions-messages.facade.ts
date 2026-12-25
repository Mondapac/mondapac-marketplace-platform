import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { PublicOffer } from './promotions.facade';

type Failure = { readonly code: string };

/** From `from` until before `to`, 31 days at most. */
interface EndingWindow {
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant;
}

/**
 * What the automatic emails to customers ask of promotions (marketing plan PR 5.4). Every method
 * runs one use case with the caller's `CallContext` unchanged; rule `system`, never over HTTP. The
 * answers follow the customer's own Rewards page. While promotions are off there is nobody, nothing
 * and no offer.
 */
export interface PromotionsMessagesFacade {
  /**
   * A page (at most 500) of the customers who may have a coupon or an added code that ends in the
   * window, by account id. Ask {@link endingCoupons} for each before saying anything.
   */
  endingCouponOwners(
    context: CallContext,
    page: EndingWindow & { readonly after: Id<'Account'> | null; readonly limit: number },
  ): Promise<
    Result<
      { readonly accountIds: readonly Id<'Account'>[]; readonly nextAfter: Id<'Account'> | null },
      Failure
    >
  >;

  /**
   * How many of the customer's coupons and added codes can be used now and end in the window, and
   * when the first ends. Never which ones, nor their codes.
   */
  endingCoupons(
    context: CallContext,
    input: EndingWindow & { readonly accountId: Id<'Account'> },
  ): Promise<
    Result<{ readonly count: number; readonly firstEndsAt: Temporal.Instant | null }, Failure>
  >;

  /**
   * The first-order discount, only while an order of this customer would get it; null when not, and
   * when it cannot be told.
   */
  firstOrderOffer(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<Pick<PublicOffer, 'reward' | 'cap' | 'minSpend'> | null, Failure>>;
}

/** Nest token of the {@link PromotionsMessagesFacade}, provided and exported by `PromotionsModule`. */
export const PROMOTIONS_MESSAGES_FACADE = Symbol('PROMOTIONS_MESSAGES_FACADE');
