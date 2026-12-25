import type { CallContext, Temporal } from '@mondapac/shared-kernel';
import type { OrderingFacade } from '../../ordering';
import type { StoreOpenOrders } from '../application/ports/store-open-orders';

/** {@link StoreOpenOrders} on the ordering facade, with the seller's own context unchanged. */
export class OrderingStoreOpenOrders implements StoreOpenOrders {
  constructor(private readonly ordering: OrderingFacade) {}

  async between(
    context: CallContext,
    span: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
  ) {
    const read = await this.ordering.ownOpenOrdersBetween(context, span);
    return read.ok ? read.value : null;
  }
}
