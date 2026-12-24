import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { ReviewMembers } from '../../application/use-cases/review-members.use-case';

/** The job's name. */
export const REVIEW_MEMBERS_JOB = 'memberships.review-members';

/**
 * `memberships.review-members`: hourly per hosted Market, ends and renews the plans whose time has
 * come and looks at every member of a program that is on once a day, through `ReviewMembers` (rule
 * `system`). Members that could not be evaluated make the run fail, after all the others are done.
 */
export function reviewMembersJob(review: ReviewMembers): JobDefinition {
  return {
    name: REVIEW_MEMBERS_JOB,
    every: Temporal.Duration.from({ hours: 1 }),
    maxRunMs: 120_000,
    async run(context: JobContext): Promise<void> {
      const result = await review.execute(context, {});
      if (!result.ok) throw new Error(`${REVIEW_MEMBERS_JOB} refused: ${result.error.code}`);
      if (result.value.failed > 0) {
        throw new Error(`${REVIEW_MEMBERS_JOB}: ${result.value.failed} members were not evaluated`);
      }
    },
  };
}
