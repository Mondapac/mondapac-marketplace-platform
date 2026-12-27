import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_MONEY_CHECK_CLOSE } from '../../contracts/permissions';
import {
  closeMoneyDifference,
  type AdminMoneyCheckDependencies,
  type CloseMoneyDifferenceFailure,
  type MoneyDifferenceClosedView,
} from '../admin-money-check-flow';

export type { MoneyDifferenceClosedView };

/**
 * `commission-payouts.close-money-difference`: an admin closes an open difference with a reason
 * (protected key, two-step code, audited). It corrects no book and releases no hold.
 */
export class CloseMoneyDifference extends UseCase<
  { readonly differenceId: unknown; readonly reason: unknown },
  MoneyDifferenceClosedView,
  CloseMoneyDifferenceFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.close-money-difference',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_MONEY_CHECK_CLOSE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminMoneyCheckDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly differenceId: unknown; readonly reason: unknown },
  ) {
    return closeMoneyDifference(this.deps, context, input);
  }
}
