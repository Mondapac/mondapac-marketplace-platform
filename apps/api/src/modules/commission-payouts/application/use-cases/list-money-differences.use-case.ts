import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_MONEY_CHECK_VIEW } from '../../contracts/permissions';
import {
  listMoneyDifferences,
  type AdminMoneyCheckDependencies,
  type MoneyCheckPageFailure,
  type MoneyDifferenceListInput,
  type MoneyDifferencePage,
  type MoneyDifferenceRow,
} from '../admin-money-check-flow';

export type { MoneyDifferencePage, MoneyDifferenceRow };

/**
 * `commission-payouts.list-money-differences`: the differences the money checks found, as a super list.
 */
export class ListMoneyDifferences extends UseCase<
  MoneyDifferenceListInput,
  MoneyDifferencePage,
  MoneyCheckPageFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.list-money-differences',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_MONEY_CHECK_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminMoneyCheckDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: MoneyDifferenceListInput) {
    return listMoneyDifferences(this.deps, context, input);
  }
}
