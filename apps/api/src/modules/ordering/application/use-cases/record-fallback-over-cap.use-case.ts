import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import {
  recordFallbackOverCap,
  type CarrierStepFailure,
  type CarrierStepOutput,
} from '../carrier-flow';
import type { OrderingDependencies } from '../checkout-flow';

interface RecordFallbackOverCapInput {
  readonly delivery: EventDelivery;
  readonly orderId: string;
  readonly sellerOrderId: string;
}

/**
 * `ordering.record-fallback-over-cap`, from the subscription of the same name on
 * `shipping.delivery-fallback-over-cap.v1`, and from `ordering.record-charged-over-cap` on
 * `shipping.delivery-charged-over-cap.v1`: marks the seller order for the admin Shipments chip
 * "Cost over cap". Rule `system`.
 */
export class RecordFallbackOverCap extends UseCase<
  RecordFallbackOverCapInput,
  CarrierStepOutput,
  CarrierStepFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.record-fallback-over-cap',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: RecordFallbackOverCapInput) {
    return recordFallbackOverCap(this.deps, context, input);
  }
}
