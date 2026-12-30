import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  issueCommissionNotes,
  type CommissionDocumentDependencies,
  type CommissionDocumentIssuing,
} from '../commission-document-flow';

/** Issues the notes for commission that refunds gave back after an invoice (tax 3.5). Rule `system`: only the worker's job
 * `commission-payouts.issue-commission-notes` calls it.
 */
export class IssueCommissionNotes extends UseCase<
  Record<string, never>,
  CommissionDocumentIssuing,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.issue-commission-notes',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommissionDocumentDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return issueCommissionNotes(this.deps, context);
  }
}
