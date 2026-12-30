import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  COMMISSION_PAYOUTS_PAYOUT_VIEW,
  COMMISSION_PAYOUTS_SETTLEMENT_VIEW,
} from '../../contracts/permissions';
import {
  viewCommissionInvoice,
  type CommissionDocumentReadDependencies,
  type CommissionInvoiceFailure,
  type CommissionInvoiceView,
} from '../commission-document-read-flow';

export type { CommissionInvoiceView };

type Input = { readonly payoutId: unknown };

/** `commission-payouts.view-commission-invoice`: an admin reads the invoice of any payout. */
export class ViewCommissionInvoice extends UseCase<
  Input,
  CommissionInvoiceView,
  CommissionInvoiceFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.view-commission-invoice',
    // The commission of a seller is its ledger, as on the payout's orders.
    rule: {
      kind: 'permissions',
      allOf: [COMMISSION_PAYOUTS_PAYOUT_VIEW.key, COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommissionDocumentReadDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return viewCommissionInvoice(this.deps, context, 'admin', input);
  }
}
