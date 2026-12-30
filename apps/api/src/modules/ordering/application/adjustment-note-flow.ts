import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { adjustmentNoteAmounts, adjustmentNumberOf } from '../domain/adjustment-note';
import { ADJUSTMENT_SERIES } from '../domain/invoice';
import {
  issueDueDocuments,
  type IssueOutcome,
} from '../../../platform/issued-documents/document-tasks';
import { parseSellerOrderId, type FulfilmentFailure } from './fulfilment-flow';
import type { InvoicingDependencies } from './invoicing-flow';
import type { AdjustmentNoteTask } from './ports/adjustment-notes';

// The notes of refunds of invoiced sales (tax 3.2; ADR-0073, note of 27 Dec 2026). A refund never waits
// for one. The event of a succeeded refund writes its task when the seller order has an invoice, or is to
// have one; the unit that issues an invoice does the same for the refunds that came before it, so the
// order of the two events does not matter. The Market's switch is not asked here: whoever got an invoice
// is owed the note of a later refund, and closing the topic makes the open tasks wait.

/** How far back the job looks for refunds without a task: two weeks. */
const MISSED_WITHIN_HOURS = 14 * 24;

/** Why no note could be issued now. A code only: it is logged. */
export type AdjustmentNoteRefusal =
  /** The refund does not fit the invoice: nothing is guessed. */
  'ordering.adjustment-note.amounts-unusable' | 'ordering.adjustment-note.unavailable';

export interface AdjustmentNoteIssuing {
  readonly issued: number;
  readonly failed: readonly {
    readonly refundId: string;
    readonly code: AdjustmentNoteRefusal;
    /** The class of a fault, never its text. */
    readonly fault?: string;
  }[];
  readonly stuck: readonly {
    readonly refundId: string;
    readonly attempts: number;
    readonly code: AdjustmentNoteRefusal;
  }[];
}

/** `plan-adjustment-notes`: the tasks of the succeeded refunds of one seller order. */
export async function planAdjustmentNotes(
  deps: InvoicingDependencies,
  { market }: CallContext,
  input: { readonly sellerOrderId: unknown },
): Promise<Result<{ readonly planned: number }, FulfilmentFailure>> {
  const sellerOrderId = parseSellerOrderId(input?.sellerOrderId);
  if (!sellerOrderId.ok) return sellerOrderId;
  return deps.unitOfWork.run(market, async () =>
    ok({ planned: await deps.notes.addTasks(market, sellerOrderId.value, deps.clock.now()) }),
  );
}

/** `issue-adjustment-notes`: the notes of the due tasks. Throws when the gate cannot be read. */
export async function issueAdjustmentNotes(
  deps: InvoicingDependencies,
  context: CallContext,
): Promise<Result<AdjustmentNoteIssuing, never>> {
  const { market } = context;
  if (deps.gate.isSwitchedOn(market)) {
    // An event that was lost, or was read by a node of an older release, never costs a refund its note.
    const now = deps.clock.now();
    const since = now.subtract({ hours: MISSED_WITHIN_HOURS });
    await deps.unitOfWork.run<number, never>(market, async () =>
      ok(await deps.notes.addMissedTasks(market, since, now)),
    );
  }
  if (!(await deps.gate.notesAreOpen(context))) return ok({ issued: 0, failed: [], stuck: [] });
  const run = await issueDueDocuments<AdjustmentNoteTask, AdjustmentNoteRefusal>(deps, market, {
    findDue: (now, limit) => deps.notes.findDueTasks(market, now, limit),
    issueOne: (task) => issueOne(deps, context, task),
    countRefusal: ({ refundId }, next) => deps.notes.countRefusal(market, refundId, next),
    unavailable: 'ordering.adjustment-note.unavailable',
  });
  if (!run.ok) return run;
  const named = <T extends { readonly task: AdjustmentNoteTask }>({ task, ...rest }: T) => ({
    refundId: task.refundId,
    ...rest,
  });
  const { issued, failed, stuck } = run.value;
  return ok({ issued, failed: failed.map(named), stuck: stuck.map(named) });
}

/** The unit that takes the number and writes the note: both or neither. */
async function issueOne(
  deps: InvoicingDependencies,
  { market }: CallContext,
  { refundId, sellerOrderId, sellerId }: AdjustmentNoteTask,
): Promise<IssueOutcome<AdjustmentNoteRefusal>> {
  const done = await deps.unitOfWork.run<IssueOutcome<AdjustmentNoteRefusal>, never>(
    market,
    async () => {
      if (!(await deps.notes.claimTask(market, refundId))) return ok('already-closed');
      const invoice = await deps.invoices.findOfSellerOrder(market, sellerOrderId, sellerId);
      if (invoice === null) {
        // The sale was cancelled before it had an invoice, so there is nothing to adjust.
        await deps.notes.dropTask(market, refundId);
        return ok('already-closed');
      }
      const refund = await deps.refunds.findById(market, refundId);
      const amounts = refund === null ? null : adjustmentNoteAmounts(invoice, refund);
      if (amounts === null) return ok('ordering.adjustment-note.amounts-unusable');
      const sequenceNumber = await deps.invoices.nextNumber(market, sellerId, ADJUSTMENT_SERIES);
      const issuedAt = deps.clock.now();
      await deps.notes.issue(market, {
        ...amounts,
        id: deps.ids.next<'AdjustmentNote'>(),
        invoiceId: invoice.id,
        refundId,
        sellerOrderId,
        sellerId,
        sequenceNumber,
        documentNumber: adjustmentNumberOf(sequenceNumber),
        issuedAt,
        issuedOn: issuedAt.toZonedDateTimeISO(invoice.zone).toPlainDate(),
        zone: invoice.zone,
      });
      return ok('issued');
    },
  );
  return done.ok ? done.value : done.error;
}
