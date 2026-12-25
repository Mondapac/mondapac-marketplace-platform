import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { OrderingFacade } from '../../ordering';
import type { ApologyOrderFacts, ApologyOrders } from '../application/ports/apology-orders';
import type { Known } from '../application/ports/customer-facts';

/**
 * {@link ApologyOrders} on ordering's facade, asked as the admin who gives the apology: without
 * their key for orders, and for any failure, the answer is "not known".
 */
export class FacadeApologyOrders implements ApologyOrders {
  constructor(private readonly ordering: Pick<OrderingFacade, 'adminOrderAccountOf'>) {}

  async read(context: CallContext, orderId: Id<'Order'>): Promise<Known<ApologyOrderFacts | null>> {
    const found = await this.ordering.adminOrderAccountOf(context, orderId);
    if (found.ok) {
      const { accountId, paid } = found.value;
      return { known: true, value: { customerAccountId: accountId, paid } };
    }
    return found.error.code === 'ordering.order-not-found'
      ? { known: true, value: null }
      : { known: false };
  }
}
