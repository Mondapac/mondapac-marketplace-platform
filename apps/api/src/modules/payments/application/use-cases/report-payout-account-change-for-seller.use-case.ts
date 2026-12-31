import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  PAYMENTS_CONNECTED_ACCOUNT_VIEW,
  PAYMENTS_PAYOUT_ACCOUNT_REPORT_MANAGE,
} from '../../contracts/permissions';
import {
  reportForSeller,
  type AdminReportDependencies,
  type AdminReportFailure,
  type AdminReportInput,
} from '../account-report-flow';
import type { ConnectedAccountDetail } from '../admin-account-flow';

/**
 * `payments.report-payout-account-change-for-seller`: an admin reports a change for an owner who cannot
 * use the panel, with a two-step code given for this change. It only stops money. Rule `permissions
 * [payments.connected-account.view, payments.payout-account-report.manage]`, platform admins only.
 */
export class ReportPayoutAccountChangeForSeller extends UseCase<
  AdminReportInput,
  ConnectedAccountDetail,
  AdminReportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.report-payout-account-change-for-seller',
    rule: {
      kind: 'permissions',
      allOf: [PAYMENTS_CONNECTED_ACCOUNT_VIEW.key, PAYMENTS_PAYOUT_ACCOUNT_REPORT_MANAGE.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminReportDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: AdminReportInput) {
    return reportForSeller(this.deps, context, input);
  }
}
