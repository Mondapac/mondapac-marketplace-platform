import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { OrderingCourierInvoiceFacade } from '../../ordering';
import type {
  InvoiceOrderFacts,
  InvoiceOrderFactsAnswer,
} from '../application/ports/invoice-order-facts';

/** {@link InvoiceOrderFacts} on ordering's facade, with the caller's context unchanged. */
export class OrderingInvoiceOrderFacts implements InvoiceOrderFacts {
  constructor(private readonly ordering: OrderingCourierInvoiceFacade) {}

  async read(
    context: CallContext,
    references: readonly string[],
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<InvoiceOrderFactsAnswer> {
    const read = await this.ordering.courierDeliveryFacts(context, { references, sellerOrderIds });
    if (!read.ok) throw new Error(`courier-invoice.order-facts: ${read.error.code}`);
    return read.value;
  }
}
