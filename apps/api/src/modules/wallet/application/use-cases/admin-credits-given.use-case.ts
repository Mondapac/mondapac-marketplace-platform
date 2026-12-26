import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  AdminCreditReportFailure,
  AdminCreditReportPage,
} from '../../contracts/wallet-reporting.facade';
import {
  creditsGiven,
  type CreditReportDependencies,
  type CreditsGivenInput,
} from '../admin-credit-report-flow';

/**
 * `wallet.admin-credits-given` (Net revenue PR 1.2): the admin credits given in a window, a page at
 * a time, for reporting's backfill and reconcile. Rule `system`.
 */
export class AdminCreditsGivenQuery extends UseCase<
  CreditsGivenInput,
  AdminCreditReportPage,
  AdminCreditReportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.admin-credits-given',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CreditReportDependencies<'WalletCreditRequest'>,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: CreditsGivenInput,
  ): Promise<Result<AdminCreditReportPage, AdminCreditReportFailure>> {
    return creditsGiven(this.deps, context, input);
  }
}
