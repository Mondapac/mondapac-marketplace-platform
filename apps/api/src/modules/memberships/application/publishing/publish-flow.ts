import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { MEMBERSHIPS_CHANGE_STEP_UP } from '../../contracts/step-up';
import { PlanScheduleMade } from '../../domain/audit';
import type { ValueIssue } from '../../domain/entitlements';
import { publishConflicts, type PublishConflict } from '../../domain/evaluation/publish-conflicts';
import {
  needsSecondPerson,
  versionChanges,
  worseForMembers,
  type VersionChange,
} from '../../domain/evaluation/version-changes';
import { earliestAfterNotice, parsePublishTimes } from '../../domain/plan-schedule';
import { parseReason } from '../../domain/reason';
import type { DraftContent } from '../../domain/version-content';
import type { MembershipsFailure } from '../memberships-failure';
import { adminAccountId, stepUpFailure } from '../memberships-flow';
import { idOf, invalid, logOutcome } from '../plan-builder-flow';
import type { PlanDetail, ProgramRecord } from '../ports/plan-builder.repository';
import type { ScheduleRecord } from '../ports/plan-schedules.repository';
import { candidatesWith, closeSchedule, contentOf, goLive } from './go-live';
import {
  MEMBERSHIPS_REVIEW_AREA,
  PLAN_PUBLISH_SUBJECT_KIND,
  publishValues,
  requestRef,
  type RequestRef,
} from './plan-review';
import type { PublishingDependencies } from './publishing-dependencies';

// Publishing a draft (membership plan v5.2 section 13; build PR 0.4): the only way a change of a plan
// goes live, now or at a set time, with an optional return to the version before it. Everything is
// checked under the plan's lock in one serializable unit, and the fresh two-step code is spent in it.

export interface PlanOfProgram {
  readonly program: ProgramRecord;
  readonly plan: PlanDetail;
  readonly plans: readonly PlanDetail[];
}

/** A plan with its program and the program's other plans, inside a unit. */
export async function planOfProgram(
  deps: PublishingDependencies,
  market: MarketContext,
  planId: Id<'MembershipPlan'>,
): Promise<PlanOfProgram | null> {
  const found = await deps.planBuilder.plan(market, planId);
  const program = found === null ? null : await deps.planBuilder.program(market, found.programId);
  if (program === null) return null;
  const plans = await deps.planBuilder.plansOf(market, [program.id]);
  const plan = plans.find((entry) => entry.id === planId);
  return plan === undefined ? null : { program, plan, plans };
}

/** Who a change of the plan reaches. */
export interface PlanMembers {
  readonly count: number;
  /** The plan is the program's default: who is on no other plan has it, counted or not. */
  readonly everyoneElse: boolean;
}

export interface PublishFindings {
  readonly conflicts: readonly PublishConflict[];
  readonly changes: readonly VersionChange[];
  readonly members: PlanMembers;
  /** Something is worse for members: they are told first. */
  readonly noticeNeeded: boolean;
  readonly secondPerson: boolean;
  /** The new version is not worse than any version a member holds. */
  readonly canApplyToMembers: boolean;
}

/** Everything a publish of `content` as the next version of the plan must know, inside a unit. */
export async function findingsOf(
  deps: PublishingDependencies,
  market: MarketContext,
  { program, plan, plans }: PlanOfProgram,
  content: DraftContent,
  /** `marketFacts.taxConfirmed`, asked before the unit. */
  taxConfirmed: boolean,
): Promise<PublishFindings> {
  const { currency } = deps.marketFacts.of(market);
  const on = program.status === 'on';
  const changes = versionChanges(plan.live === null ? null : contentOf(plan.live), content);
  const { members, versionIds } = await deps.members.onPlan(market, plan.id);
  const held = await deps.planBuilder.publishedVersions(market, versionIds);
  const later = (await deps.planBuilder.versionsForMembers(market, [plan.id])).get(plan.id);
  const reached = on && (plan.isDefault || members > 0 || held.length > 0);
  return {
    conflicts: publishConflicts(
      candidatesWith(plans, plan.id, content),
      program.audience,
      { currency },
      { on, taxConfirmed },
      plan.id,
    ),
    changes,
    members: { count: members, everyoneElse: on && plan.isDefault },
    // While a program is off nothing of it is promised to anyone who does not hold it already.
    noticeNeeded: reached && worseForMembers(changes),
    // Turning the program on is looked at by a second person with all its versions.
    secondPerson: on && needsSecondPerson(changes),
    canApplyToMembers: [...held, ...(later === undefined ? [] : [later])].every(
      (version) => !worseForMembers(versionChanges(contentOf(version), content)),
    ),
  };
}

export interface PublishCheckView extends PublishFindings {
  /** The draft's revision these findings are about. */
  readonly draftVersion: number;
  readonly baseNumber: number | null;
  /** Another version went live after the draft was made: the changes show what it would undo. */
  readonly draftIsOld: boolean;
  /** When a change that is worse for members may start, if it is approved now; null: at once. */
  readonly earliestStart: Temporal.Instant | null;
  /** How many days before such a change members are told. */
  readonly noticeDays: number;
  readonly timeZone: string;
  /** Whether System requests reviews this publish in the Market. */
  readonly reviewed: boolean;
  readonly openSchedule: ScheduleRecord | null;
}

/** What the publish dialog shows before the admin decides. Reads only. */
export async function checkPublish(
  deps: PublishingDependencies,
  context: CallContext,
  rawPlanId: unknown,
): Promise<Result<PublishCheckView, MembershipsFailure>> {
  const planId = idOf<'MembershipPlan'>(rawPlanId);
  if (planId === null) return invalid({ path: 'planId', code: 'type' });
  const { market } = context;
  const policy = await deps.review.areaPolicy(context, MEMBERSHIPS_REVIEW_AREA);
  const noticeDays = await deps.notice.days(context);
  if (noticeDays === null) return err({ code: 'memberships.unavailable' });
  const taxConfirmed = await deps.marketFacts.taxConfirmed(context).catch(() => false);
  const now = deps.clock.now();
  return deps.unitOfWork.run<PublishCheckView, MembershipsFailure>(
    market,
    async () => {
      const found = await planOfProgram(deps, market, planId);
      if (found === null) return err({ code: 'memberships.not-found' });
      const { plan, program } = found;
      if (plan.draft === null) return invalid({ path: 'draftVersion', code: 'no-draft' });
      const findings = await findingsOf(deps, market, found, contentOf(plan.draft), taxConfirmed);
      const [openSchedule = null] = await deps.schedules.openOf(market, [planId]);
      return ok({
        ...findings,
        draftVersion: plan.draft.revision,
        baseNumber: plan.live?.number ?? null,
        draftIsOld: (plan.draft.basedOnNumber ?? 0) < (plan.live?.number ?? 0),
        earliestStart: findings.noticeNeeded
          ? earliestAfterNotice(now, program.timeZone, noticeDays)
          : null,
        noticeDays,
        timeZone: program.timeZone,
        reviewed: findings.secondPerson && policy.enabled,
        openSchedule,
      });
    },
    { readOnly: true },
  );
}

export interface PublishPlanInput {
  readonly planId?: unknown;
  /** The revision of the draft the admin reviewed. */
  readonly draftVersion?: unknown;
  /** `YYYY-MM-DDTHH:mm` in the program's zone; null or absent: now. */
  readonly startsAt?: unknown;
  /** When the version before it goes back up; null or absent: never. */
  readonly endsAt?: unknown;
  readonly reason?: unknown;
  /** Members who hold an older version get the benefits of this one at once. */
  readonly applyNowToMembers?: unknown;
}

export interface PublishPlanResult {
  /** Null when it waits for its start. */
  readonly publishedNumber: number | null;
  /** The open schedule: a start or a return that waits. */
  readonly schedule: ScheduleRecord | null;
  readonly request: RequestRef | null;
}

/** Publishes the draft an admin reviewed, now or at a set time. */
export async function publishPlan(
  deps: PublishingDependencies,
  context: CallContext,
  input: PublishPlanInput,
): Promise<Result<PublishPlanResult, MembershipsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const fields: ValueIssue[] = [];
  const planId = idOf<'MembershipPlan'>(input.planId);
  if (planId === null) fields.push({ path: 'planId', code: 'type' });
  const seen = Number.isSafeInteger(input.draftVersion) ? (input.draftVersion as number) : 0;
  if (seen < 1) fields.push({ path: 'draftVersion', code: 'type' });
  const reason = parseReason(input.reason);
  if (reason === null) fields.push({ path: 'reason', code: 'value' });
  const applies = input.applyNowToMembers ?? false;
  if (typeof applies !== 'boolean') fields.push({ path: 'applyNowToMembers', code: 'type' });
  if (planId === null || reason === null || typeof applies !== 'boolean' || fields.length > 0) {
    return invalid(...fields);
  }
  const { market } = context;
  // Before the unit: settings answers in its own.
  const noticeDays = await deps.notice.days(context);
  if (noticeDays === null) return err({ code: 'memberships.unavailable' });
  const taxConfirmed = await deps.marketFacts.taxConfirmed(context).catch(() => false);
  const result = await deps.unitOfWork.run<PublishPlanResult, MembershipsFailure>(
    market,
    async () => {
      // The lock comes first: of two publishes at once the second reads what the first wrote.
      if (!(await deps.planBuilder.lockPlan(market, planId))) {
        return err({ code: 'memberships.not-found' });
      }
      const now = deps.clock.now();
      const found = await planOfProgram(deps, market, planId);
      if (found === null) return err({ code: 'memberships.not-found' });
      const { program, plan } = found;
      const { draft, live } = plan;
      if (plan.retiredAt !== null || program.status === 'retired' || draft?.revision !== seen) {
        return err({ code: 'memberships.conflict' });
      }
      const times = parsePublishTimes(input, program.timeZone, now);
      if ('length' in times) return invalid(...times);
      const { startsAt, endsAt } = times;
      const [open] = await deps.schedules.openOf(market, [planId]);
      // A pending return gives way to a publish now, and closes; to a new schedule it does not.
      if (
        open !== undefined &&
        (open.state === 'scheduled' || startsAt !== null || endsAt !== null)
      ) {
        return err({ code: 'memberships.schedule-open' });
      }
      const content = contentOf(draft);
      const findings = await findingsOf(deps, market, found, content, taxConfirmed);
      if (findings.conflicts.some((conflict) => conflict.blocking)) {
        return err({ code: 'memberships.plan-conflicts', conflicts: findings.conflicts });
      }
      const issues: ValueIssue[] = [];
      if (findings.changes.length === 0) issues.push({ path: 'draftVersion', code: 'unchanged' });
      if (
        findings.noticeNeeded &&
        Temporal.Instant.compare(
          startsAt ?? now,
          earliestAfterNotice(now, program.timeZone, noticeDays),
        ) < 0
      ) {
        issues.push({ path: 'startsAt', code: 'notice' });
      }
      if (endsAt !== null && live === null) {
        issues.push({ path: 'endsAt', code: 'nothing-to-return-to' });
      }
      if (applies && endsAt !== null) {
        issues.push({ path: 'applyNowToMembers', code: 'not-with-return' });
      }
      if (applies && !findings.canApplyToMembers) {
        issues.push({ path: 'applyNowToMembers', code: 'worse' });
      }
      if (issues.length > 0) return invalid(...issues);

      const spent = await deps.stepUp.consume(context, MEMBERSHIPS_CHANGE_STEP_UP);
      if (!spent.ok) return err(stepUpFailure(spent.error));

      const worse = worseForMembers(findings.changes);
      const base = live?.number ?? null;
      const scheduleId =
        startsAt === null && endsAt === null ? null : deps.ids.next<'MembershipPlanSchedule'>();
      let publishedNumber: number | null = null;
      if (startsAt === null) {
        if (open !== undefined) {
          await closeSchedule(deps, context, open, {
            outcome: 'return-skipped',
            at: now,
            by: adminId,
            hasDraft: true,
          });
        }
        publishedNumber = await goLive(deps, context, {
          program,
          plan,
          from: { id: draft.id, state: 'draft', revision: seen },
          content,
          by: adminId,
          at: now,
          reason,
          appliesToMembers: applies,
          origin: 'draft',
          worseForMembers: worse,
          scheduleId,
        });
        if (publishedNumber === null) return err({ code: 'memberships.conflict' });
      } else if (!(await deps.planBuilder.freezeDraft(market, draft.id, seen))) {
        return err({ code: 'memberships.conflict' });
      }
      let schedule: ScheduleRecord | null = null;
      if (scheduleId !== null) {
        schedule = {
          id: scheduleId,
          planId,
          planVersionId: draft.id,
          baseNumber: base,
          startsAt: startsAt ?? now,
          endsAt,
          reason,
          appliesToMembers: applies,
          noticeDays,
          state: startsAt === null ? 'live' : 'scheduled',
          outcome: null,
          publishedNumber,
          version: 1,
          createdAt: now,
          createdBy: adminId,
          updatedAt: now,
          updatedBy: adminId,
        };
        if (!(await deps.schedules.add(market, schedule))) {
          return err({ code: 'memberships.schedule-open' });
        }
        await deps.audit.record(
          context,
          PlanScheduleMade.entry(planId, {
            after: {
              scheduleId,
              baseNumber: base,
              startsAt: schedule.startsAt,
              endsAt,
              worseForMembers: worse,
              appliesToMembers: applies,
            },
          }),
        );
      }
      if (!findings.secondPerson) return ok({ publishedNumber, schedule, request: null });
      const review = await deps.review.openReview(context, {
        area: MEMBERSHIPS_REVIEW_AREA,
        subjectKind: PLAN_PUBLISH_SUBJECT_KIND,
        subjectRef: planId,
        ...publishValues(
          base,
          publishedNumber === null ? null : { number: publishedNumber, publishedAt: now },
          schedule,
          findings.changes,
        ),
        note: reason,
        // Money is always high risk, as commission-payouts does.
        risk: 'high',
      });
      if (!review.ok) return err(review.error);
      return ok({ publishedNumber, schedule, request: requestRef(review.value) });
    },
    { isolation: 'serializable' },
  );
  logOutcome(context, 'publish-plan', result);
  return result;
}

export interface CancelScheduleInput {
  readonly planId?: unknown;
  /** The schedule the admin saw. */
  readonly scheduleId?: unknown;
}

/**
 * Takes a schedule back before its start: nothing went live. The frozen version is the plan's draft
 * again, or is set aside when the plan has a newer draft. A schedule that started cannot be
 * cancelled; publishing another version takes the place of its return.
 */
export async function cancelSchedule(
  deps: PublishingDependencies,
  context: CallContext,
  input: CancelScheduleInput,
): Promise<Result<null, MembershipsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const planId = idOf<'MembershipPlan'>(input.planId);
  const scheduleId = idOf<'MembershipPlanSchedule'>(input.scheduleId);
  if (planId === null || scheduleId === null) {
    return invalid(
      ...(planId === null ? [{ path: 'planId', code: 'type' }] : []),
      ...(scheduleId === null ? [{ path: 'scheduleId', code: 'type' }] : []),
    );
  }
  const { market } = context;
  const result = await deps.unitOfWork.run<null, MembershipsFailure>(
    market,
    async () => {
      const plan = (await deps.planBuilder.lockPlan(market, planId))
        ? await deps.planBuilder.plan(market, planId)
        : null;
      const schedule = plan === null ? null : await deps.schedules.find(market, scheduleId);
      if (plan === null || schedule?.planId !== planId) {
        return err({ code: 'memberships.not-found' });
      }
      if (schedule.state !== 'scheduled') return err({ code: 'memberships.conflict' });
      await closeSchedule(deps, context, schedule, {
        outcome: 'cancelled',
        at: deps.clock.now(),
        by: adminId,
        hasDraft: plan.draft !== null,
      });
      return ok(null);
    },
    { isolation: 'serializable' },
  );
  logOutcome(context, 'cancel-plan-schedule', result);
  return result;
}
