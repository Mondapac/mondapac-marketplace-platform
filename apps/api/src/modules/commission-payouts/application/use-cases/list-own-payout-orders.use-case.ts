import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_EARNINGS_VIEW } from '../../contracts/permissions';
import {
  listPayoutOrders,
  type PayoutOrdersDependencies,
  type PayoutOrdersFailure,
  type PayoutOrdersPage,
} from '../payout-orders-flow';

type Input = Readonly<Record<string, unknown>>;

/** `commission-payouts.list-own-payout-orders`: the signed-in seller reads what each order gave its payout. */
export class ListOwnPayoutOrders extends UseCase<Input, PayoutOrdersPage, PayoutOrdersFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.list-own-payout-orders',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_EARNINGS_VIEW.key] },
    whenSellerNotApproved: 'allow',
    whenActingAs: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PayoutOrdersDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return listPayoutOrders(this.deps, context, 'seller', input);
  }
}
