import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_EARNINGS_VIEW } from '../../contracts/permissions';
import {
  viewOwnPayout,
  type PayoutOrdersDependencies,
  type PayoutOrdersFailure,
} from '../payout-orders-flow';
import type { OwnPayoutDetailView } from '../payout-seller-flow';

export type { OwnPayoutDetailView };

type Input = { readonly payoutId: unknown };

/** `commission-payouts.view-own-payout`: the signed-in seller reads one of its payouts. */
export class ViewOwnPayout extends UseCase<Input, OwnPayoutDetailView, PayoutOrdersFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.view-own-payout',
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
    return viewOwnPayout(this.deps, context, input);
  }
}
