import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { checkMoney, type MoneyCheckSummary } from '../money-check-flow';
import type { MoneyCheckDependencies } from '../payout-dependencies';

/**
 * `commission-payouts.check-money`, from the job of the same name (every hour, once a night's work):
 * compares yesterday and every day still without an answer with Stripe, stores the differences,
 * alerts an admin and holds the payouts of a seller whose transfer differs. It corrects nothing.
 * Rule `system`.
 */
export class CheckMoney extends UseCase<
  Record<string, never>,
  MoneyCheckSummary,
  { readonly code: 'commission-payouts.money-check-failed' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.check-money',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MoneyCheckDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return checkMoney(this.deps, context);
  }
}
