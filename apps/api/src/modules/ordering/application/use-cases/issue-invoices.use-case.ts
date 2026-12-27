import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { issueInvoices, type InvoiceIssuing, type InvoicingDependencies } from '../invoicing-flow';

/** Issues the invoices that are due (tax 3.1). Rule `system`: only the worker's job
 * `ordering.issue-invoices` calls it.
 */
export class IssueInvoices extends UseCase<Record<string, never>, InvoiceIssuing, never> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.issue-invoices',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: InvoicingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return issueInvoices(this.deps, context);
  }
}
