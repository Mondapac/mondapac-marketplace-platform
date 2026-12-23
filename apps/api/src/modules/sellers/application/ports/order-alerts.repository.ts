import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { ShopOrderAlerts } from '../../domain/order-alerts';

/** A shop's choices as stored, with the version a save must name. */
export interface StoredOrderAlerts extends ShopOrderAlerts {
  readonly version: number;
}

/**
 * `sellers.seller_order_alerts`: a shop's own Order alerts. Every method runs inside the caller's
 * unit and is scoped by the Market and the seller.
 */
export interface OrderAlertsRepository {
  /** Null while the shop never saved them. */
  find(market: MarketContext, sellerId: Id<'Seller'>): Promise<StoredOrderAlerts | null>;

  /** Those of these sellers that turned phone notifications off. */
  phoneNotificationsOff(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlySet<Id<'Seller'>>>;

  /**
   * Writes the choices over `expectedVersion` (0: the first save) and returns the new version, or
   * null when another save came first.
   */
  save(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    change: ShopOrderAlerts & {
      readonly expectedVersion: number;
      readonly by: Id<'Account'>;
      readonly at: Temporal.Instant;
    },
  ): Promise<number | null>;
}

export const ORDER_ALERTS_REPOSITORY = Symbol('ORDER_ALERTS_REPOSITORY');
