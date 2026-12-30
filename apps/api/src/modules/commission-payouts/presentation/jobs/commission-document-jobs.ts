import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { IssueCommissionInvoices } from '../../application/use-cases/issue-commission-invoices.use-case';
import type { IssueCommissionNotes } from '../../application/use-cases/issue-commission-notes.use-case';

export const ISSUE_COMMISSION_INVOICES_JOB = 'commission-payouts.issue-commission-invoices';
export const ISSUE_COMMISSION_NOTES_JOB = 'commission-payouts.issue-commission-notes';

/**
 * Every minute, for each hosted Market under the scheduler's system actor (rule `system`). Safe to run
 * twice and concurrently: a posting is on one document. What cannot be issued is logged, by ids and codes
 * only, and tried again later.
 */
function documentJob(
  name: string,
  issue: Pick<IssueCommissionInvoices | IssueCommissionNotes, 'execute'>,
): JobDefinition {
  const logger = new Logger('CommissionDocumentsJob');
  return {
    name,
    every: Temporal.Duration.from({ minutes: 1 }),
    // The last task starts within 45 seconds and an invoice takes at most 30.
    maxRunMs: 120_000,
    async run(context: JobContext): Promise<void> {
      const result = await issue.execute(context, {});
      if (!result.ok) throw new Error(`${name} refused: ${result.error.code}`);
      const fields = { marketId: context.market.marketId, correlationId: context.correlationId };
      const { issued, issuerMissing, failed, stuck } = result.value;
      // The Business details page lacks Mondapac's legal name or number: no document goes out.
      if (issuerMissing) logger.error({ msg: `${name}.issuer-missing`, ...fields });
      for (const problem of failed) logger.warn({ msg: `${name}.failed`, ...fields, ...problem });
      for (const problem of stuck) logger.error({ msg: `${name}.stuck`, ...fields, ...problem });
      if (issued > 0) logger.log({ msg: name, ...fields, issued });
    },
  };
}

export const issueCommissionInvoicesJob = (issue: IssueCommissionInvoices): JobDefinition =>
  documentJob(ISSUE_COMMISSION_INVOICES_JOB, issue);
export const issueCommissionNotesJob = (issue: IssueCommissionNotes): JobDefinition =>
  documentJob(ISSUE_COMMISSION_NOTES_JOB, issue);
