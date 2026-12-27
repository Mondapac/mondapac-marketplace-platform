import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { issueAdjustmentNotes, type AdjustmentNoteIssuing } from '../adjustment-note-flow';
import type { InvoicingDependencies } from '../invoicing-flow';

/** Issues the notes of refunds that are due (tax 3.2). Rule `system`: only the worker's job
 * `ordering.issue-adjustment-notes` calls it.
 */
export class IssueAdjustmentNotes extends UseCase<
  Record<string, never>,
  AdjustmentNoteIssuing,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.issue-adjustment-notes',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: InvoicingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return issueAdjustmentNotes(this.deps, context);
  }
}
