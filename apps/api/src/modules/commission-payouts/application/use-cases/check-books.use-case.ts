import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { checkBooks, type MoneyBooksSummary } from '../money-books-flow';
import type { MoneyBooksDependencies } from '../payout-dependencies';

/**
 * `commission-payouts.check-books`, from the job of the same name (every hour, once a night's work):
 * compares the seller ledger, the store credit and the commission rewards with the books behind
 * them, stores the differences and alerts an admin. It corrects and holds nothing. Rule `system`.
 */
export class CheckBooks extends UseCase<
  Record<string, never>,
  MoneyBooksSummary,
  { readonly code: 'commission-payouts.money-books-failed' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.check-books',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MoneyBooksDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return checkBooks(this.deps, context);
  }
}
