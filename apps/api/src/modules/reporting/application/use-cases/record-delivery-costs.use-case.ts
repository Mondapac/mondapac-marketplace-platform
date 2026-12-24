import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import {
  recordDeliveryCostsFromEvent,
  type DeliveryCostsDependencies,
  type DeliveryCostsFailure,
  type DeliveryCostsRequest,
} from '../delivery-costs-sync';

export interface RecordDeliveryCostsInput {
  readonly delivery: EventDelivery;
  readonly request: DeliveryCostsRequest;
}

type Recorded = { readonly handled: boolean; readonly deliveries: number };

/**
 * `reporting.record-delivery-costs` (delivery cost report, PR 1.3): the handler of the ordering and
 * shipping events that can change what a delivery cost. Rule `system`. Reads the deliveries again
 * from their owners and records them, once per event.
 */
export class RecordDeliveryCosts extends UseCase<
  RecordDeliveryCostsInput,
  Recorded,
  DeliveryCostsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.record-delivery-costs',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryCostsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: RecordDeliveryCostsInput,
  ): Promise<Result<Recorded, DeliveryCostsFailure>> {
    return recordDeliveryCostsFromEvent(this.deps, context, input.delivery, input.request);
  }
}
