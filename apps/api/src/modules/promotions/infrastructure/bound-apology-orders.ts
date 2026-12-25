import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { ApologyOrderFacts, ApologyOrders } from '../application/ports/apology-orders';
import type { Known } from '../application/ports/customer-facts';

/**
 * The {@link ApologyOrders} promotions holds. `ordering` imports `promotions`, so promotions cannot
 * import ordering's facade: `PromotionsOrderEventsModule` binds the reader at start-up. Until then,
 * and for any failure, the answer is "not known" and no apology is given.
 */
export class BoundApologyOrders implements ApologyOrders {
  #reader: ApologyOrders | null = null;

  bind(reader: ApologyOrders): void {
    this.#reader = reader;
  }

  async read(context: CallContext, orderId: Id<'Order'>): Promise<Known<ApologyOrderFacts | null>> {
    if (this.#reader === null) return { known: false };
    return this.#reader.read(context, orderId).catch(() => ({ known: false }) as const);
  }
}
