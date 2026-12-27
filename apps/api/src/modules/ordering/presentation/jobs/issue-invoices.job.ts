import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { IssueInvoices } from '../../application/use-cases/issue-invoices.use-case';

export const ISSUE_INVOICES_JOB = 'ordering.issue-invoices';

/**
 * `ordering.issue-invoices`, every minute: for each hosted Market, the scheduler's system-actor context
 * goes unchanged to `IssueInvoices` (rule `system`). Safe to run twice and concurrently: a seller order
 * has one task and one invoice. An invoice that cannot be issued is logged and tried again later.
 */
export function issueInvoicesJob(issue: IssueInvoices): JobDefinition {
  const logger = new Logger('IssueInvoicesJob');
  return {
    name: ISSUE_INVOICES_JOB,
    every: Temporal.Duration.from({ minutes: 1 }),
    async run(context: JobContext): Promise<void> {
      const result = await issue.execute(context, {});
      if (!result.ok) throw new Error(`${ISSUE_INVOICES_JOB} refused: ${result.error.code}`);
      const fields = { marketId: context.market.marketId, correlationId: context.correlationId };
      for (const problem of result.value.failed) {
        logger.warn({ msg: `${ISSUE_INVOICES_JOB}.failed`, ...fields, ...problem });
      }
      for (const problem of result.value.stuck) {
        logger.error({ msg: 'ordering.invoice.stuck', ...fields, ...problem });
      }
      if (result.value.issued > 0) {
        logger.log({ msg: ISSUE_INVOICES_JOB, ...fields, issued: result.value.issued });
      }
    },
  };
}
