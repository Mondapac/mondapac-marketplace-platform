import type { CallContext, Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import { PlanScheduleClosed, PlanVersionPublished, type PublishOrigin } from '../../domain/audit';
import type { CandidatePlan } from '../../domain/evaluation/plan-conflicts';
import type { ScheduleOutcome } from '../../domain/plan-schedule';
import { SELLER_PROGRAM_KEY } from '../../domain/programs';
import { rowsOfBenefits, sameBenefits } from '../../domain/seller-plan-benefits';
import type { DraftContent } from '../../domain/version-content';
import { sellerPlan } from '../../domain/plans';
import type {
  LiveVersion,
  PlanDetail,
  ProgramRecord,
  PublishFacts,
  StoredVersion,
} from '../ports/plan-builder.repository';
import type { ScheduleRecord } from '../ports/plan-schedules.repository';
import type { PublishingDependencies } from './publishing-dependencies';

// The writes that every way of going live shares: an admin's publish, a schedule's start and return,
// and a rejected review. They run in the caller's serializable unit, after `lockPlan`.

export const contentOf = (
  version: Pick<StoredVersion | LiveVersion, 'content' | 'offers'>,
): DraftContent => ({ ...version.content, offers: version.offers });

/** Every plan of the program with what would be live, `planId` with `content`. */
export const candidatesWith = (
  plans: readonly PlanDetail[],
  planId: string | null,
  content: DraftContent | null,
): readonly CandidatePlan[] =>
  plans.map((plan) => ({
    id: plan.id,
    rank: plan.rank,
    isDefault: plan.isDefault,
    retired: plan.retiredAt !== null,
    content: plan.id === planId ? content : plan.live === null ? null : contentOf(plan.live),
  }));

/**
 * While `plan_entitlements` is still read by an older release, it says the same as the live version
 * (ADR-0063 decision 6), written with the time of the publish, so the seed job finds nothing newer.
 */
async function writeSellerRows(
  deps: PublishingDependencies,
  market: MarketContext,
  plan: { readonly key: string; readonly content: DraftContent },
  at: Temporal.Instant,
  by: Id<'Account'>,
): Promise<void> {
  const code = sellerPlan(plan.key)?.code;
  if (code === undefined) return;
  for (const { key, value } of rowsOfBenefits(plan.content.benefits)) {
    const row = await deps.memberships.planEntitlement(market, code, key);
    if (row !== null && sameBenefits([{ key, value: row.value }], [{ key, value }])) continue;
    const next = {
      id: row?.id ?? deps.ids.next<'PlanEntitlement'>(),
      planCode: code,
      entitlementKey: key,
      value,
      version: (row?.version ?? 0) + 1,
      updatedAt: at,
      updatedBy: by,
    };
    const written =
      row === null
        ? await deps.memberships.addPlanEntitlement(market, next)
        : await deps.memberships.changePlanEntitlement(market, next, row.version);
    if (!written) throw new Error('memberships: a plan entitlement changed under the plan lock');
  }
}

export interface GoLive {
  readonly program: ProgramRecord;
  /** Read after the lock. */
  readonly plan: PlanDetail;
  /** A frozen version or a draft to publish, or the content of an older version to publish again. */
  readonly from:
    | {
        readonly id: Id<'MembershipPlanVersion'>;
        readonly state: 'draft';
        readonly revision: number;
      }
    | { readonly id: Id<'MembershipPlanVersion'>; readonly state: 'scheduled' }
    | { readonly state: 'copy' };
  readonly content: DraftContent;
  readonly by: Id<'Account'>;
  readonly at: Temporal.Instant;
  readonly reason: string;
  readonly appliesToMembers: boolean;
  readonly origin: PublishOrigin;
  readonly worseForMembers: boolean;
  readonly scheduleId: Id<'MembershipPlanSchedule'> | null;
  readonly requestId?: Id<'SystemRequest'>;
}

/** Publishes the next version of a locked plan and audits it; null when the draft moved on. */
export async function goLive(
  deps: PublishingDependencies,
  context: CallContext,
  input: GoLive,
): Promise<number | null> {
  const { market } = context;
  const { plan, from, content } = input;
  const facts: PublishFacts = {
    number: (plan.live?.number ?? 0) + 1,
    publishedAt: input.at,
    publishedBy: input.by,
    reason: input.reason,
    appliesToMembers: input.appliesToMembers,
  };
  const { offers, ...parts } = content;
  const written =
    from.state === 'copy'
      ? await deps.planBuilder.addPublishedVersion(market, {
          id: deps.ids.next<'MembershipPlanVersion'>(),
          planId: plan.id,
          content: parts,
          offers,
          ...facts,
        })
      : await deps.planBuilder.publishVersion(
          market,
          {
            id: from.id,
            state: from.state,
            revision: from.state === 'draft' ? from.revision : null,
          },
          facts,
        );
  if (!written) return null;
  if (input.program.key === SELLER_PROGRAM_KEY) {
    await writeSellerRows(deps, market, { key: plan.key, content }, input.at, input.by);
  }
  await deps.audit.record(
    context,
    PlanVersionPublished.entry(plan.id, {
      before: { number: plan.live?.number ?? null },
      after: {
        number: facts.number,
        origin: input.origin,
        worseForMembers: input.worseForMembers,
        appliesToMembers: input.appliesToMembers,
        scheduleId: input.scheduleId,
        requestId: input.requestId ?? null,
      },
    }),
  );
  return facts.number;
}

/** Closes an open schedule and audits it; its version goes back to the admin when it never started. */
export async function closeSchedule(
  deps: PublishingDependencies,
  context: CallContext,
  schedule: ScheduleRecord,
  close: {
    readonly outcome: ScheduleOutcome;
    readonly publishedNumber?: number;
    readonly at: Temporal.Instant;
    readonly by: Id<'Account'> | null;
    readonly requestId?: Id<'SystemRequest'>;
    /** The plan has a newer draft: the frozen version is set aside, not made the draft. */
    readonly hasDraft: boolean;
  },
): Promise<void> {
  const { market } = context;
  const publishedNumber = close.publishedNumber ?? schedule.publishedNumber;
  const moved = await deps.schedules.move(
    market,
    {
      ...schedule,
      state: 'closed',
      outcome: close.outcome,
      publishedNumber,
      version: schedule.version + 1,
      updatedAt: close.at,
      updatedBy: close.by,
    },
    schedule.version,
  );
  if (!moved) throw new Error('memberships: a schedule changed under the plan lock');
  if (publishedNumber === null) {
    await deps.planBuilder.releaseVersion(
      market,
      schedule.planVersionId,
      close.hasDraft ? 'discarded' : 'draft',
    );
  }
  await deps.audit.record(
    context,
    PlanScheduleClosed.entry(schedule.planId, {
      after: {
        scheduleId: schedule.id,
        outcome: close.outcome,
        requestId: close.requestId ?? null,
      },
    }),
  );
}
