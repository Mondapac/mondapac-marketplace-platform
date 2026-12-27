import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_DISPUTE_EVIDENCE } from '../../../commission-payouts';
import { CUSTOMER_ACCOUNT_VIEW } from '../../../identity';
import type {
  DisputedOrderBuyer,
  DisputedOrderFailure,
} from '../../contracts/ordering-dispute-evidence.facade';
import { ORDERING_ORDER_VIEW } from '../../contracts/permissions';
import type { OrderingDependencies } from '../checkout-flow';
import { disputedOrderBuyer } from '../dispute-evidence-flow';

type Input = { readonly orderId: unknown };

/**
 * `ordering.disputed-order-buyer` (accounting PR 3.1): the buyer's name, sign-in address and delivery
 * address of one disputed order, for its evidence pack. Keys `ordering.order.view`,
 * `commission-payouts.dispute.evidence` (protected) and `identity.customer-account.view`. PERSONAL
 * DATA: the pack counts and audits the opening before it calls this.
 */
export class DisputedOrderBuyerQuery extends UseCase<
  Input,
  DisputedOrderBuyer,
  DisputedOrderFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.disputed-order-buyer',
    rule: {
      kind: 'permissions',
      allOf: [
        ORDERING_ORDER_VIEW.key,
        COMMISSION_PAYOUTS_DISPUTE_EVIDENCE.key,
        CUSTOMER_ACCOUNT_VIEW.key,
      ],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return disputedOrderBuyer(this.deps, context, input);
  }
}
