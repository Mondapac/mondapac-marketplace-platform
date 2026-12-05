import type { CallContext } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type PermissionKey,
  type UseCaseGate,
} from '../../../../platform/authz';
import type {
  CarrierBookingOutcome,
  CarrierDeliveryFailure,
  CarrierDeliveryRequest,
} from '../../contracts/shipping.facade';
import { bookCarrierDelivery } from '../carrier-flow';
import type { ShippingDependencies } from '../shipping-dependencies';

/**
 * The protected key `ordering` owns for "Book another courier", named here by its string because
 * shipping may not import `ordering` (it depends on shipping's facade). A contract test pins the
 * literal to ordering's declaration.
 */
export const ORDERING_DELIVERY_REBOOK_KEY = 'ordering.order.delivery-rebook' as PermissionKey;

/**
 * `shipping.rebook-carrier-delivery`: books another fleet for a seller order whose delivery failed,
 * was cancelled or found no fleet (Fulfilment phase 6). Rule `permissions
 * [ordering.order.delivery-rebook]` under the admin's own context: ordering's admin use case spends
 * the admin's fresh two-step code first and then calls this through the facade, so the admin who
 * asked is the actor (never `system`, never `own-resources`). The booking itself is the same step as
 * `shipping.book-carrier-delivery` with `rebook` set: the old booking is closed first and no fleet
 * that already held the delivery is offered. Not exposed over HTTP.
 */
export class RebookCarrierDelivery extends UseCase<
  CarrierDeliveryRequest,
  CarrierBookingOutcome,
  CarrierDeliveryFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.rebook-carrier-delivery',
    rule: { kind: 'permissions', allOf: [ORDERING_DELIVERY_REBOOK_KEY] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ShippingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: CarrierDeliveryRequest) {
    return bookCarrierDelivery(this.deps, context, { ...input, rebook: true });
  }
}
