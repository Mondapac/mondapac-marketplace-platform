import type { CallContext, Temporal } from '@mondapac/shared-kernel';
import type { StoreOpenOrders } from '../application/ports/store-open-orders';

/**
 * {@link StoreOpenOrders} as `SellersModule` provides it: ordering imports sellers, so
 * `SellerStoreStatusModule` binds the real reader at start. Until then a read throws and no store
 * is closed unseen.
 */
export class LateBoundStoreOpenOrders implements StoreOpenOrders {
  #bound: StoreOpenOrders | null = null;

  /** Binds the real reader once; a second bind is a wiring fault and throws. */
  bind(orders: StoreOpenOrders): void {
    if (this.#bound !== null) throw new Error('LateBoundStoreOpenOrders is already bound');
    this.#bound = orders;
  }

  between(
    context: CallContext,
    span: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
  ): ReturnType<StoreOpenOrders['between']> {
    if (this.#bound === null) {
      return Promise.reject(new Error('store-open-orders: the reader is not bound'));
    }
    return this.#bound.between(context, span);
  }
}
