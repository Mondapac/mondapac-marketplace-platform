import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  PAYMENTS_CONNECTED_ACCOUNT_VIEW,
  PAYMENTS_PAYOUT_ACCOUNT_REPORT_MANAGE,
} from '../../contracts/permissions';
import {
  resolveReport,
  type AdminReportDependencies,
  type AdminReportFailure,
  type ResolveReportInput,
} from '../account-report-flow';
import type { ConnectedAccountDetail } from '../admin-account-flow';

export type { AdminReportFailure } from '../account-report-flow';

/**
 * `payments.resolve-payout-account-change-report`: an admin settles a "this wasn't me", with a two-step
 * code given for this change and this way: `owner-confirmed` only after the owner withdrew it in the
 * panel, `account-closed` only for an account that Stripe closed. Rule `permissions
 * [payments.connected-account.view, payments.payout-account-report.manage]`, platform admins only.
 */
export class ResolvePayoutAccountReport extends UseCase<
  ResolveReportInput,
  ConnectedAccountDetail,
  AdminReportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.resolve-payout-account-change-report',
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

  protected handle(context: CallContext, input: ResolveReportInput) {
    return resolveReport(this.deps, context, input);
  }
}
