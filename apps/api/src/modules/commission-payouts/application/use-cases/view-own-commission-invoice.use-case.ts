import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_EARNINGS_VIEW } from '../../contracts/permissions';
import {
  viewCommissionInvoice,
  type CommissionDocumentReadDependencies,
  type CommissionInvoiceFailure,
  type CommissionInvoiceView,
} from '../commission-document-read-flow';

type Input = { readonly payoutId: unknown };

/** `commission-payouts.view-own-commission-invoice`: the signed-in seller reads one of its own. */
export class ViewOwnCommissionInvoice extends UseCase<
  Input,
  CommissionInvoiceView,
  CommissionInvoiceFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.view-own-commission-invoice',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_EARNINGS_VIEW.key] },
    whenSellerNotApproved: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommissionDocumentReadDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return viewCommissionInvoice(this.deps, context, 'seller', input);
  }
}
