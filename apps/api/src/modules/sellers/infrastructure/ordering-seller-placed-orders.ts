import type { OrderingFacade } from '../../ordering';
import type { SellerPlacedOrders } from '../application/ports/seller-placed-orders';

/** {@link SellerPlacedOrders} on the ordering facade, with the admin's own context unchanged. */
export class OrderingSellerPlacedOrders implements SellerPlacedOrders {
  constructor(private readonly ordering: OrderingFacade) {}

  async countIn(...args: Parameters<SellerPlacedOrders['countIn']>): Promise<number | null> {
    const read = await this.ordering.sellerOrdersPlacedIn(...args);
    return read.ok ? read.value : null;
  }
}
