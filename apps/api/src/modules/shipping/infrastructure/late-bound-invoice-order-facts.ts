import type { CallContext, Id } from '@mondapac/shared-kernel';
import type {
  InvoiceOrderFacts,
  InvoiceOrderFactsAnswer,
} from '../application/ports/invoice-order-facts';

/**
 * The order facts as `ShippingModule` provides them. Shipping cannot import ordering (ordering
 * imports shipping), so `CourierInvoiceOrdersModule` binds the real reader at start. Until then a
 * read throws, so no invoice is stored unchecked (fail closed).
 */
export class LateBoundInvoiceOrderFacts implements InvoiceOrderFacts {
  #bound: InvoiceOrderFacts | null = null;

  /** Binds the real reader once; a second bind is a wiring fault and throws. */
  bind(facts: InvoiceOrderFacts): void {
    if (this.#bound !== null) throw new Error('LateBoundInvoiceOrderFacts is already bound');
    this.#bound = facts;
  }

  read(
    context: CallContext,
    references: readonly string[],
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<InvoiceOrderFactsAnswer> {
    if (this.#bound === null) {
      return Promise.reject(new Error('courier-invoice.order-facts: the reader is not bound'));
    }
    return this.#bound.read(context, references, sellerOrderIds);
  }
}
