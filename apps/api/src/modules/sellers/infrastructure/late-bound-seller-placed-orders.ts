import type { SellerPlacedOrders } from '../application/ports/seller-placed-orders';

/**
 * {@link SellerPlacedOrders} as `SellersModule` provides it: ordering imports sellers, so
 * `SellerTaxRegistrationModule` binds the real reader at start. Until then a read throws and no
 * change is prepared.
 */
export class LateBoundSellerPlacedOrders implements SellerPlacedOrders {
  #bound: SellerPlacedOrders | null = null;

  /** Binds the real reader once; a second bind is a wiring fault and throws. */
  bind(orders: SellerPlacedOrders): void {
    if (this.#bound !== null) throw new Error('LateBoundSellerPlacedOrders is already bound');
    this.#bound = orders;
  }

  countIn(...args: Parameters<SellerPlacedOrders['countIn']>): Promise<number | null> {
    if (this.#bound === null) {
      return Promise.reject(new Error('seller-placed-orders: the reader is not bound'));
    }
    return this.#bound.countIn(...args);
  }
}
