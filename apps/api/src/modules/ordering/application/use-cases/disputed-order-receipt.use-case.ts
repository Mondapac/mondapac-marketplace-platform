import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_DISPUTE_EVIDENCE } from '../../../commission-payouts';
import type {
  DisputedOrderReceipt,
  DisputedOrderFailure,
} from '../../contracts/ordering-dispute-evidence.facade';
import { ORDERING_ORDER_VIEW } from '../../contracts/permissions';
import type { OrderingDependencies } from '../checkout-flow';
import { disputedOrderReceipt } from '../dispute-evidence-flow';

type Input = { readonly orderId: unknown };

/**
 * `ordering.disputed-order-receipt` (accounting PR 3.1): the order and receipt part of a dispute's
 * evidence pack, without anything about the buyer. Keys `ordering.order.view` and
 * `commission-payouts.dispute.evidence` (protected).
 */
export class DisputedOrderReceiptQuery extends UseCase<
  Input,
  DisputedOrderReceipt,
  DisputedOrderFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.disputed-order-receipt',
    rule: {
      kind: 'permissions',
      allOf: [ORDERING_ORDER_VIEW.key, COMMISSION_PAYOUTS_DISPUTE_EVIDENCE.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return disputedOrderReceipt(this.deps, context, input);
  }
}
