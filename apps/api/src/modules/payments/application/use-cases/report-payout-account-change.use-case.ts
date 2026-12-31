import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PAYMENTS_PAYOUT_ACCOUNT_VIEW } from '../../contracts/permissions';
import {
  reportOwnChange,
  type SellerReportFailure,
  type SellerReportInput,
} from '../account-report-flow';
import type { PayoutAccountView } from '../connect-flow';
import type { PaymentsDependencies } from '../payments-dependencies';

/**
 * `payments.report-payout-account-change`: "This wasn't me" for one change of the acting seller's own
 * payout account, with a current two-step code. Rule `permissions [payments.payout-account.view]`
 * (protected, so the Seller Owner), never in an acting-as session. Allowed while the seller is not
 * approved: a suspended seller's money is worth stealing too.
 */
export class ReportPayoutAccountChange extends UseCase<
  SellerReportInput,
  PayoutAccountView,
  SellerReportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.report-payout-account-change',
    rule: { kind: 'permissions', allOf: [PAYMENTS_PAYOUT_ACCOUNT_VIEW.key] },
    whenSellerNotApproved: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: SellerReportInput) {
    return reportOwnChange(this.deps, context, input);
  }
}
