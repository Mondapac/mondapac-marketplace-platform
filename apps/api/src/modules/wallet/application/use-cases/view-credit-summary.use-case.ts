import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { WALLET_CREDIT_VIEW } from '../../contracts/permissions';
import type { AdminCreditFailure } from '../admin-credit-flow';
import { creditSummary, type CreditSummaryView } from '../admin-credit-list-flow';

export type { CreditSummaryView };

/**
 * `wallet.view-credit-summary`: the three figures above the Store credit list, for the whole Market:
 * what customers hold, what of it ends within 30 days, and what waits for a second admin.
 */
export class ViewCreditSummary extends UseCase<
  Record<string, never>,
  CreditSummaryView,
  AdminCreditFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.view-credit-summary',
    rule: { kind: 'permissions', allOf: [WALLET_CREDIT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: Parameters<typeof creditSummary>[0],
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return creditSummary(this.deps, context);
  }
}
