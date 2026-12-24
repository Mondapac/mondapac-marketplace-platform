import type { CallContext } from '@mondapac/shared-kernel';
import type {
  CourierDeliveryFactsInput,
  CourierDeliveryFactsQuery,
} from '../application/use-cases/courier-delivery-facts.use-case';
import type { OrderingCourierInvoiceFacade } from '../contracts/ordering-courier-invoice.facade';

/** {@link OrderingCourierInvoiceFacade}: one method, one wrapped use case, the caller's context. */
export class OrderingCourierInvoiceFacadeImplementation implements OrderingCourierInvoiceFacade {
  constructor(private readonly facts: CourierDeliveryFactsQuery) {}

  courierDeliveryFacts(context: CallContext, input: CourierDeliveryFactsInput) {
    return this.facts.execute(context, input);
  }
}
