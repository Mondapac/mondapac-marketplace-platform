import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { DeliveryDelayView } from '../../domain/delivery-delay';
import { readDeliveryDelays } from '../carrier-flow';
import type { ShippingDependencies } from '../shipping-dependencies';

type Input = { readonly orderId: unknown; readonly sellerOrderIds: unknown };
type Failure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed' }
  | { readonly code: 'shipping.unavailable' };

/**
 * `shipping.delivery-delays`: which seller orders of one order their courier will bring late, with
 * the new time, for the buyer's order page and the seller's. Rule `own-resources`: `ordering` asks
 * under the customer's or the seller's own context for seller orders it has just read as theirs, and
 * shipping checks the order, and the seller, of every booking itself. Not exposed over HTTP.
 */
export class DeliveryDelays extends UseCase<
  Input,
  ReadonlyMap<string, DeliveryDelayView>,
  Failure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.delivery-delays',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
    whenActingAs: 'allow',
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
  ): Promise<Result<ReadonlyMap<string, DeliveryDelayView>, Failure>> {
    return readDeliveryDelays(this.deps, context, input);
  }
}
