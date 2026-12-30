import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  issueCommissionInvoices,
  type CommissionDocumentDependencies,
  type CommissionDocumentIssuing,
} from '../commission-document-flow';

/** Issues Mondapac's invoices for the commission of the final payouts (tax 3.5). Rule `system`: only the worker's job
 * `commission-payouts.issue-commission-invoices` calls it.
 */
export class IssueCommissionInvoices extends UseCase<
  Record<string, never>,
  CommissionDocumentIssuing,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.issue-commission-invoices',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommissionDocumentDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return issueCommissionInvoices(this.deps, context);
  }
}
