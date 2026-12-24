import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import {
  recordNetRevenueFromEvent,
  type NetRevenueFailure,
  type NetRevenueRequest,
  type OrderNetRevenueDependencies,
} from '../order-net-revenue-sync';

export interface RecordNetRevenueInput {
  readonly delivery: EventDelivery;
  readonly request: NetRevenueRequest;
}

type Recorded = { readonly handled: boolean; readonly recorded: number };

/**
 * `reporting.record-net-revenue` (net revenue, PR 2.2): the handler of every event that can change
 * what an order, or a credit given outside one, left the platform. Rule `system`. Reads it again
 * from its owners and records it, once per event.
 */
export class RecordNetRevenue extends UseCase<RecordNetRevenueInput, Recorded, NetRevenueFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.record-net-revenue',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderNetRevenueDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: RecordNetRevenueInput,
  ): Promise<Result<Recorded, NetRevenueFailure>> {
    return recordNetRevenueFromEvent(this.deps, context, input.delivery, input.request);
  }
}
