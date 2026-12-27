import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_MONEY_CHECK_VIEW } from '../../contracts/permissions';
import {
  viewMoneyChecks,
  type AdminMoneyCheckDependencies,
  type MoneyCheckPageFailure,
  type MoneyCheckView,
} from '../admin-money-check-flow';

export type { MoneyCheckView };

/**
 * `commission-payouts.view-money-checks`: an admin sees what each nightly money check said last and
 * how many differences are open (accounting 1.4).
 */
export class ViewMoneyChecks extends UseCase<
  Record<string, never>,
  readonly MoneyCheckView[],
  MoneyCheckPageFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.view-money-checks',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_MONEY_CHECK_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminMoneyCheckDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewMoneyChecks(this.deps, context);
  }
}
