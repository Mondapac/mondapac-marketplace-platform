import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import type { DeliveredPurchase } from '../../domain/counting/counted-order';

export interface DeliveredPurchasesCursor {
  readonly deliveredAt: Temporal.Instant;
  readonly sellerOrderId: Id<'SellerOrder'>;
}

export interface DeliveredPurchasesPage {
  readonly items: readonly DeliveredPurchase[];
  /** Seller orders of the page whose paid amount was never recorded: nothing to count. */
  readonly uncountable: number;
  readonly next: DeliveredPurchasesCursor | null;
}

/**
 * The delivered seller orders of the Market. Declared here because memberships never imports
 * ordering (ordering imports promotions, which will import memberships):
 * `MembershipsOrderEventsModule` binds it to ordering's facade. Called outside any unit.
 */
export interface DeliveredPurchases {
  /**
   * One seller order; `not-countable` when it is not delivered (yet), is unknown or has no
   * recorded amount, `'unavailable'` when orders cannot answer (try again).
   */
  one(
    context: CallContext,
    request: { readonly orderId: string; readonly sellerOrderId: string },
  ): Promise<DeliveredPurchase | 'not-countable' | 'unavailable'>;
  /** Oldest delivery first, `from <= deliveredAt < to`, after `after`; at most `limit` (1 to 200). */
  page(
    context: CallContext,
    request: {
      readonly from: Temporal.Instant;
      readonly to: Temporal.Instant;
      readonly after: DeliveredPurchasesCursor | null;
      readonly limit: number;
    },
  ): Promise<DeliveredPurchasesPage | 'unavailable'>;
}

/** Which buyer accounts still exist: an erased account must leave no counted order behind. */
export interface BuyerAccounts {
  /** The ids among `accountIds` whose account exists; `'unavailable'` when identity cannot say. */
  existing(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<ReadonlySet<Id<'Account'>> | 'unavailable'>;
}

/** What `MembershipsOrderEventsModule` binds at start; until then every answer is `unavailable`. */
export interface CountingPeers {
  readonly purchases: DeliveredPurchases;
  readonly accounts: BuyerAccounts;
}

export const COUNTING_PEERS = Symbol('MEMBERSHIPS_COUNTING_PEERS');
