import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { earliestAfterNotice, type ScheduleOutcome } from '../../domain/plan-schedule';
import { versionChanges, worseForMembers } from '../../domain/evaluation/version-changes';
import type { MembershipsFailure } from '../memberships-failure';
import type { ScheduleRecord } from '../ports/plan-schedules.repository';
import { closeSchedule, contentOf, goLive } from './go-live';
import { findingsOf, planOfProgram } from './publish-flow';
import type { PublishingDependencies } from './publishing-dependencies';

// The start and the return of a schedule, by the worker. Each due schedule is one serializable unit
// that locks its plan and reads the schedule again, so a run that repeats, or two workers at once,
// find it moved and do nothing.

/** What a step did: `live` started and waits for its return; null: another run did it first. */
export type ScheduleStep = ScheduleOutcome | 'live' | null;

export async function runSchedule(
  deps: PublishingDependencies,
  context: CallContext,
  due: ScheduleRecord,
): Promise<Result<ScheduleStep, MembershipsFailure>> {
  const { market } = context;
  // Only a start asks it. A fault throws: the schedule waits for the next run and is not refused.
  const taxConfirmed = due.state === 'scheduled' && (await deps.marketFacts.taxConfirmed(context));
  return deps.unitOfWork.run<ScheduleStep, MembershipsFailure>(
    market,
    async () => {
      if (!(await deps.planBuilder.lockPlan(market, due.planId))) {
        return err({ code: 'memberships.not-found' });
      }
      const schedule = await deps.schedules.find(market, due.id);
      const found = await planOfProgram(deps, market, due.planId);
      if (schedule === null || found === null) return err({ code: 'memberships.not-found' });
      if (schedule.state !== due.state || schedule.version !== due.version) return ok(null);
      const now = deps.clock.now();
      const { program, plan } = found;
      const close = async (outcome: ScheduleOutcome, publishedNumber?: number) => {
        await closeSchedule(deps, context, schedule, {
          outcome,
          publishedNumber,
          at: now,
          by: null,
          hasDraft: plan.draft !== null,
        });
        return ok(outcome);
      };
      const { endsAt } = schedule;
      const live = plan.live?.number ?? null;

      if (schedule.state === 'live') {
        // Someone published in between: what they chose stays.
        if (live !== schedule.publishedNumber) return close('return-skipped');
        const base = await deps.planBuilder.publishedNumber(
          market,
          plan.id,
          schedule.baseNumber ?? 0,
        );
        if (base === null || plan.live === null) return err({ code: 'memberships.not-found' });
        const content = contentOf(base);
        const number = await goLive(deps, context, {
          program,
          plan,
          from: { state: 'copy' },
          content,
          by: schedule.createdBy,
          at: now,
          reason: schedule.reason,
          appliesToMembers: false,
          origin: 'return',
          // Announced with the change itself, and never below what members had before it.
          worseForMembers: worseForMembers(versionChanges(contentOf(plan.live), content)),
          scheduleId: schedule.id,
        });
        return number === null ? err({ code: 'memberships.conflict' }) : close('returned');
      }

      if (endsAt !== null && Temporal.Instant.compare(endsAt, now) <= 0) {
        return close('return-time-passed');
      }
      if (live !== schedule.baseNumber) return close('superseded');
      const frozen = await deps.planBuilder.version(market, schedule.planVersionId);
      if (frozen === null) return err({ code: 'memberships.not-found' });
      const content = contentOf(frozen);
      const findings = await findingsOf(deps, market, found, content, taxConfirmed);
      // The program may have been turned on, or a plan of it changed, since the admin approved.
      const noticeTooShort =
        findings.noticeNeeded &&
        Temporal.Instant.compare(
          schedule.startsAt,
          earliestAfterNotice(schedule.createdAt, program.timeZone, schedule.noticeDays),
        ) < 0;
      if (
        plan.retiredAt !== null ||
        program.status === 'retired' ||
        noticeTooShort ||
        (schedule.appliesToMembers && !findings.canApplyToMembers) ||
        findings.conflicts.some((conflict) => conflict.blocking)
      ) {
        return close('refused');
      }
      const number = await goLive(deps, context, {
        program,
        plan,
        from: { id: schedule.planVersionId, state: 'scheduled' },
        content,
        by: schedule.createdBy,
        at: now,
        reason: schedule.reason,
        appliesToMembers: schedule.appliesToMembers,
        origin: 'schedule',
        worseForMembers: worseForMembers(findings.changes),
        scheduleId: schedule.id,
      });
      if (number === null) return err({ code: 'memberships.conflict' });
      if (endsAt === null) return close('published', number);
      const moved = await deps.schedules.move(
        market,
        {
          ...schedule,
          state: 'live',
          publishedNumber: number,
          version: schedule.version + 1,
          updatedAt: now,
          updatedBy: null,
        },
        schedule.version,
      );
      return moved ? ok('live' as const) : err({ code: 'memberships.conflict' });
    },
    { isolation: 'serializable' },
  );
}
