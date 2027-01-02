import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CarrierDeliveryFailure } from '../../contracts/shipping.facade';
import { signalCarrierReady } from '../carrier-flow';
import type { ShippingDependencies } from '../shipping-dependencies';

/**
 * `shipping.signal-carrier-ready`: tells the carrier that a seller order's parcel is ready for the
 * courier. Rule `system`, for ordering when the seller marks the order ready; not exposed over HTTP.
 */
export class SignalCarrierReady extends UseCase<
  { readonly sellerOrderId: unknown },
  'signalled' | 'not-needed',
  CarrierDeliveryFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.signal-carrier-ready',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ShippingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly sellerOrderId: unknown }) {
    return signalCarrierReady(this.deps, context, input);
  }
}
