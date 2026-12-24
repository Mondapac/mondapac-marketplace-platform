import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  AdminCreditReportFailure,
  AdminCreditReportPage,
} from '../../contracts/wallet-reporting.facade';
import {
  adminCreditsGiven,
  type AdminCreditReportDependencies,
  type AdminCreditsGivenInput,
} from '../admin-credit-report-flow';

/**
 * `wallet.admin-credits-given` (Net revenue PR 1.2): the admin credits given in a window, a page at
 * a time, for reporting's backfill and reconcile. Rule `system`.
 */
export class AdminCreditsGivenQuery extends UseCase<
  AdminCreditsGivenInput,
  AdminCreditReportPage,
  AdminCreditReportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.admin-credits-given',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminCreditReportDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: AdminCreditsGivenInput,
  ): Promise<Result<AdminCreditReportPage, AdminCreditReportFailure>> {
    return adminCreditsGiven(this.deps, context, input);
  }
}
