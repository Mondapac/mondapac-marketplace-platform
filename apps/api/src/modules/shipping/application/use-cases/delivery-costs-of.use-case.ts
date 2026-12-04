import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SHIPPING_CARRIER_DELIVERY_VIEW } from '../../contracts/permissions';
import type { DeliveryCostView } from '../../domain/delivery-cost';
import { readDeliveryCosts, type DeliveryCostsFailure } from '../delivery-costs-flow';
import type { ShippingDependencies } from '../shipping-dependencies';

type Input = { readonly sellerOrderIds: unknown };

/**
 * `shipping.delivery-costs-of`: the fallback booking and the fleet fees of some seller orders, for
 * the admin Delivery costs list. Rule `permissions [shipping.carrier-delivery.view]` under the
 * admin's own context (never `system`, never `own-resources`): a platform key, so a seller or
 * customer actor is always refused. Not exposed over HTTP; `ordering` calls it through the facade.
 */
export class DeliveryCostsOf extends UseCase<
  Input,
  ReadonlyMap<Id<'SellerOrder'>, DeliveryCostView>,
  DeliveryCostsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.delivery-costs-of',
    rule: { kind: 'permissions', allOf: [SHIPPING_CARRIER_DELIVERY_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ShippingDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<ReadonlyMap<Id<'SellerOrder'>, DeliveryCostView>, DeliveryCostsFailure>> {
    return readDeliveryCosts(this.deps, context, input);
  }
}
