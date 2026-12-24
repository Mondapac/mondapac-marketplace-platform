import { ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import type {
  RevertOutcome,
  RevertRequest,
  SystemChangeReverter,
} from '../../../../platform/change-review/change-review';
import { ProgramStatusChanged } from '../../domain/audit';
import { versionChanges, worseForMembers } from '../../domain/evaluation/version-changes';
import { adminAccountId } from '../memberships-flow';
import { planRefOf } from '../live-plans';
import { closeSchedule, contentOf, goLive } from './go-live';
import { planOfProgram } from './publish-flow';
import type { PublishingDependencies } from './publishing-dependencies';

// Putting back a publish or a program that a second person rejected, or its author withdrew (see
// plan-review.ts). They run in the open unit of the decision and open none. No notice is given for
// what is taken back: it was never settled. Members who already hold the rejected version keep it to
// the end of their period, as after any publish.

const refOf = <T extends string>(raw: unknown): Id<T> | null => {
  const parsed = typeof raw === 'string' ? parseId(raw) : null;
  return parsed?.ok === true ? (parsed.value as Id<T>) : null;
};

function adminOf(context: CallContext): Id<'Account'> {
  const admin = adminAccountId(context);
  if (admin === null) {
    throw new Error('memberships: a revert needs a signed-in admin acting as themselves');
  }
  return admin;
}

/** The version before goes back up as a new version; a schedule that did not start is cancelled. */
export class PlanPublishReverter implements SystemChangeReverter {
  constructor(private readonly deps: PublishingDependencies) {}

  /** The plan's name. */
  async describe(
    { market }: CallContext,
    subjectRefs: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    const labels = new Map<string, string>();
    const read = await this.deps.unitOfWork.run<null, never>(
      market,
      async () => {
        for (const ref of subjectRefs) {
          const planId = refOf<'MembershipPlan'>(ref);
          const plan = planId === null ? null : await this.deps.planBuilder.plan(market, planId);
          if (plan === null) continue;
          labels.set(ref, planRefOf(this.deps, market, { ...plan, version: plan.live }).name);
        }
        return ok(null);
      },
      { readOnly: true },
    );
    return read.ok ? labels : new Map();
  }

  async revert(context: CallContext, request: RevertRequest): Promise<RevertOutcome> {
    const by = adminOf(context);
    const { deps } = this;
    const { market } = context;
    const { requestId } = request;
    const planId = refOf<'MembershipPlan'>(request.subjectRef);
    if (planId === null || !(await deps.planBuilder.lockPlan(market, planId))) return 'gone';
    const found = await planOfProgram(deps, market, planId);
    if (found === null) return 'gone';
    const { program, plan } = found;
    const scheduleId = refOf<'MembershipPlanSchedule'>(request.after.scheduleId);
    const schedule = scheduleId === null ? null : await deps.schedules.find(market, scheduleId);
    if (scheduleId !== null && schedule?.planId !== planId) return 'gone';
    const at = deps.clock.now();
    if (schedule?.state === 'scheduled') {
      await closeSchedule(deps, context, schedule, {
        outcome: 'cancelled',
        at,
        by,
        requestId,
        hasDraft: plan.draft !== null,
      });
      return 'reverted';
    }
    const number = schedule === null ? request.after.number : schedule.publishedNumber;
    if (plan.live === null || plan.live.number !== number) return 'changed-since';
    const before = request.before.number;
    const base =
      typeof before === 'number'
        ? await deps.planBuilder.publishedNumber(market, planId, before)
        : null;
    // The first version of a plan has nothing before it: turning the program off is what is left.
    if (base === null) return 'gone';
    if (schedule?.state === 'live') {
      await closeSchedule(deps, context, schedule, {
        outcome: 'return-skipped',
        at,
        by,
        requestId,
        hasDraft: true,
      });
    }
    const content = contentOf(base);
    const published = await goLive(deps, context, {
      program,
      plan,
      from: { state: 'copy' },
      content,
      by,
      at,
      reason: 'The review of the version before was rejected or withdrawn.',
      appliesToMembers: false,
      origin: 'review-rejected',
      worseForMembers: worseForMembers(versionChanges(contentOf(plan.live), content)),
      scheduleId: null,
      requestId,
    });
    if (published === null) throw new Error('memberships: the version before was not published');
    return 'reverted';
  }
}

/** A program whose turning on was rejected is off again. */
export class ProgramStatusReverter implements SystemChangeReverter {
  constructor(private readonly deps: PublishingDependencies) {}

  /** The program's name. */
  async describe(
    { market }: CallContext,
    subjectRefs: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    const labels = new Map<string, string>();
    await this.deps.unitOfWork.run<null, never>(
      market,
      async () => {
        for (const ref of subjectRefs) {
          const id = refOf<'MembershipProgram'>(ref);
          const program = id === null ? null : await this.deps.planBuilder.program(market, id);
          if (program !== null) labels.set(ref, program.name);
        }
        return ok(null);
      },
      { readOnly: true },
    );
    return labels;
  }

  async revert(context: CallContext, request: RevertRequest): Promise<RevertOutcome> {
    const by = adminOf(context);
    const { planBuilder, audit, clock } = this.deps;
    const { market } = context;
    const programId = refOf<'MembershipProgram'>(request.subjectRef);
    const program = programId === null ? null : await planBuilder.program(market, programId);
    if (programId === null || program === null) return 'gone';
    if (program.status !== 'on' || request.after.status !== 'on') return 'changed-since';
    const next = { ...program, status: 'off' as const, version: program.version + 1 };
    if (!(await planBuilder.setProgramStatus(market, next, by, clock.now(), program.version))) {
      return 'changed-since';
    }
    await audit.record(
      context,
      ProgramStatusChanged.entry(programId, {
        before: { status: program.status },
        after: { status: next.status, version: next.version, requestId: request.requestId },
      }),
    );
    return 'reverted';
  }
}
