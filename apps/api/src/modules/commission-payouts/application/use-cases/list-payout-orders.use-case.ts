import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_PAYOUT_VIEW } from '../../contracts/permissions';
import {
  listPayoutOrders,
  type PayoutOrdersDependencies,
  type PayoutOrdersFailure,
  type PayoutOrdersPage,
} from '../payout-orders-flow';

export type { PayoutOrdersPage };

type Input = Readonly<Record<string, unknown>>;

/** `commission-payouts.list-payout-orders`: an admin reads what each order gave a payout. */
export class ListPayoutOrders extends UseCase<Input, PayoutOrdersPage, PayoutOrdersFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.list-payout-orders',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_PAYOUT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PayoutOrdersDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return listPayoutOrders(this.deps, context, 'admin', input);
  }
}
