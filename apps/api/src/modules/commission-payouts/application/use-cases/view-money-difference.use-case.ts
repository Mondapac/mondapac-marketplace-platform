import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_MONEY_CHECK_VIEW } from '../../contracts/permissions';
import {
  viewMoneyDifference,
  type AdminMoneyCheckDependencies,
  type MoneyCheckPageFailure,
  type MoneyDifferenceDetail,
} from '../admin-money-check-flow';

export type { MoneyDifferenceDetail };

/**
 * `commission-payouts.view-money-difference`: one difference, with the payout holds it placed.
 */
export class ViewMoneyDifference extends UseCase<
  { readonly differenceId: unknown },
  MoneyDifferenceDetail,
  MoneyCheckPageFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.view-money-difference',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_MONEY_CHECK_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminMoneyCheckDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly differenceId: unknown }) {
    return viewMoneyDifference(this.deps, context, input);
  }
}
