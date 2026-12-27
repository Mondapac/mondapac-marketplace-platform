import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { IssueAdjustmentNotes } from '../../application/use-cases/issue-adjustment-notes.use-case';

export const ISSUE_ADJUSTMENT_NOTES_JOB = 'ordering.issue-adjustment-notes';

/**
 * `ordering.issue-adjustment-notes`, every minute, as `ordering.issue-invoices` does it: the notes of the
 * refunds of invoiced sales. Safe to run twice and concurrently: a refund has one task and one note.
 */
export function issueAdjustmentNotesJob(issue: IssueAdjustmentNotes): JobDefinition {
  const logger = new Logger('IssueAdjustmentNotesJob');
  return {
    name: ISSUE_ADJUSTMENT_NOTES_JOB,
    every: Temporal.Duration.from({ minutes: 1 }),
    async run(context: JobContext): Promise<void> {
      const result = await issue.execute(context, {});
      if (!result.ok) {
        throw new Error(`${ISSUE_ADJUSTMENT_NOTES_JOB} refused: ${result.error.code}`);
      }
      const fields = { marketId: context.market.marketId, correlationId: context.correlationId };
      for (const problem of result.value.failed) {
        logger.warn({ msg: `${ISSUE_ADJUSTMENT_NOTES_JOB}.failed`, ...fields, ...problem });
      }
      for (const problem of result.value.stuck) {
        logger.error({ msg: 'ordering.adjustment-note.stuck', ...fields, ...problem });
      }
      if (result.value.issued > 0) {
        logger.log({ msg: ISSUE_ADJUSTMENT_NOTES_JOB, ...fields, issued: result.value.issued });
      }
    },
  };
}
