import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SHIPPING_CARRIER_DELIVERY_VIEW } from '../../contracts/permissions';
import { viewFleetBoard, type FleetBoardFailure, type FleetBoardView } from '../fleet-board-flow';
import type { ShippingDependencies } from '../shipping-dependencies';

/**
 * `shipping.view-fleet-board`: how each fleet's deliveries are going (the admin Shipments page's
 * Fleet board). Rule `permissions [shipping.carrier-delivery.view]`: the same key as the carrier
 * progress of the Shipments list. Reads shipping's own tables only; nothing personal.
 */
export class ViewFleetBoard extends UseCase<
  { readonly range?: unknown },
  FleetBoardView,
  FleetBoardFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.view-fleet-board',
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
    input: { readonly range?: unknown },
  ): Promise<Result<FleetBoardView, FleetBoardFailure>> {
    return viewFleetBoard(this.deps, context, input);
  }
}
