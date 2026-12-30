import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  DisputedOrderFacts,
  DisputedOrderFailure,
} from '../../contracts/ordering-dispute-evidence.facade';
import { ORDERING_ORDER_VIEW } from '../../contracts/permissions';
import type { OrderingDependencies } from '../checkout-flow';
import { disputedOrderFacts } from '../dispute-evidence-flow';

type Input = { readonly orderId: unknown };

/**
 * `ordering.disputed-order-facts` (accounting PR 3.1): whether a disputed order was paid, sent and
 * delivered, per seller, for the evidence card of the dispute page. Key `ordering.order.view`.
 */
export class DisputedOrderFactsQuery extends UseCase<
  Input,
  DisputedOrderFacts,
  DisputedOrderFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.disputed-order-facts',
    rule: { kind: 'permissions', allOf: [ORDERING_ORDER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return disputedOrderFacts(this.deps, context, input);
  }
}
