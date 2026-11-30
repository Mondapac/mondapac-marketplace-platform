import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import {
  bookAcceptedCarrierDelivery,
  type CarrierStepFailure,
  type CarrierStepOutput,
} from '../carrier-flow';
import type { OrderingDependencies } from '../checkout-flow';

interface BookAcceptedCarrierDeliveryInput {
  readonly delivery: EventDelivery;
  readonly orderId: string;
  readonly sellerOrderId: string;
}

/**
 * `ordering.book-accepted-carrier-delivery`, from the subscription of the same name on
 * `ordering.seller-order-accepted.v1`: books the carrier for a `scheduled` seller order once its
 * seller accepted it (seller accept flow). Rule `system`. A temporary fault throws in the
 * subscription, so the delivery is retried.
 */
export class BookAcceptedCarrierDelivery extends UseCase<
  BookAcceptedCarrierDeliveryInput,
  CarrierStepOutput,
  CarrierStepFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.book-accepted-carrier-delivery',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: BookAcceptedCarrierDeliveryInput) {
    return bookAcceptedCarrierDelivery(this.deps, context, input);
  }
}
