import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PAYMENTS_PAYOUT_ACCOUNT_VIEW } from '../../contracts/permissions';
import {
  withdrawOwnReport,
  type SellerReportFailure,
  type SellerReportInput,
} from '../account-report-flow';
import type { PayoutAccountView } from '../connect-flow';
import type { PaymentsDependencies } from '../payments-dependencies';

/**
 * `payments.withdraw-payout-account-change-report`: the Seller Owner takes the own "this wasn't me" back,
 * with a current two-step code. It lets no money go: an admin still settles the report. Rule
 * `permissions [payments.payout-account.view]` (protected), never in an acting-as session.
 */
export class WithdrawPayoutAccountReport extends UseCase<
  SellerReportInput,
  PayoutAccountView,
  SellerReportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.withdraw-payout-account-change-report',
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
    return withdrawOwnReport(this.deps, context, input);
  }
}
