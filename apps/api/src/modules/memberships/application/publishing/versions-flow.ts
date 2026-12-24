import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { PlanDraftRestored } from '../../domain/audit';
import { versionChanges, type VersionChange } from '../../domain/evaluation/version-changes';
import {
  estimatePlan,
  parseAssumptions,
  type EstimateAssumptions,
  type PlanEstimate,
} from '../../domain/plan-estimate';
import type { MembershipsFailure } from '../memberships-failure';
import { adminAccountId } from '../memberships-flow';
import { idOf, invalid, logOutcome } from '../plan-builder-flow';
import type {
  DraftRecord,
  PlanDetail,
  StoredVersion,
  VersionSummary,
} from '../ports/plan-builder.repository';
import type { ScheduleRecord } from '../ports/plan-schedules.repository';
import { contentOf } from './go-live';
import { planOfProgram } from './publish-flow';
import type { PublishingDependencies } from './publishing-dependencies';

// The versions of a plan: the list, what differs between two, going back to one (as a draft) and
// what one would cost with numbers the admin assumes. Nothing here goes live.

/** The newest versions the list shows; a plan is published a few times a year. */
export const VERSIONS_LIMIT = 50;

export interface PlanVersionsView {
  readonly plan: PlanDetail;
  readonly versions: readonly VersionSummary[];
  readonly schedule: ScheduleRecord | null;
}

export async function listVersions(
  deps: PublishingDependencies,
  { market }: CallContext,
  rawPlanId: unknown,
): Promise<Result<PlanVersionsView, MembershipsFailure>> {
  const planId = idOf<'MembershipPlan'>(rawPlanId);
  if (planId === null) return invalid({ path: 'planId', code: 'type' });
  return deps.unitOfWork.run<PlanVersionsView, MembershipsFailure>(
    market,
    async () => {
      const plan = await deps.planBuilder.plan(market, planId);
      if (plan === null) return err({ code: 'memberships.not-found' });
      const [schedule = null] = await deps.schedules.openOf(market, [planId]);
      return ok({
        plan,
        versions: await deps.planBuilder.versionsOf(market, planId, VERSIONS_LIMIT),
        schedule,
      });
    },
    { readOnly: true },
  );
}

export interface CompareView {
  readonly a: StoredVersion;
  readonly b: StoredVersion;
  /** From `a` to `b`. */
  readonly changes: readonly VersionChange[];
}

/** What changes from version `a` to version `b` of the same plan; either may be its draft. */
export async function compareVersions(
  deps: PublishingDependencies,
  { market }: CallContext,
  input: { readonly a?: unknown; readonly b?: unknown },
): Promise<Result<CompareView, MembershipsFailure>> {
  const a = idOf<'MembershipPlanVersion'>(input.a);
  const b = idOf<'MembershipPlanVersion'>(input.b);
  if (a === null || b === null) {
    return invalid(
      ...(a === null ? [{ path: 'a', code: 'type' }] : []),
      ...(b === null ? [{ path: 'b', code: 'type' }] : []),
    );
  }
  return deps.unitOfWork.run<CompareView, MembershipsFailure>(
    market,
    async () => {
      const left = await deps.planBuilder.version(market, a);
      const right = await deps.planBuilder.version(market, b);
      if (left === null || right === null) return err({ code: 'memberships.not-found' });
      if (left.planId !== right.planId) return invalid({ path: 'b', code: 'other-plan' });
      return ok({
        a: left,
        b: right,
        changes: versionChanges(contentOf(left), contentOf(right)),
      });
    },
    { readOnly: true },
  );
}

export interface RestoreVersionInput {
  readonly versionId?: unknown;
  /** The revision of the draft it replaces, which the admin saw; 0 when the plan had none. */
  readonly draftVersion?: unknown;
}

/** Makes a published version the plan's draft; going live again is a normal publish. */
export async function restoreVersion(
  deps: PublishingDependencies,
  context: CallContext,
  input: RestoreVersionInput,
): Promise<Result<PlanDetail, MembershipsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const versionId = idOf<'MembershipPlanVersion'>(input.versionId);
  const seen =
    Number.isSafeInteger(input.draftVersion) && (input.draftVersion as number) >= 0
      ? (input.draftVersion as number)
      : null;
  if (versionId === null || seen === null) {
    return invalid(
      ...(versionId === null ? [{ path: 'versionId', code: 'type' }] : []),
      ...(seen === null ? [{ path: 'draftVersion', code: 'type' }] : []),
    );
  }
  const { market } = context;
  const result = await deps.unitOfWork.run<PlanDetail, MembershipsFailure>(market, async () => {
    const version = await deps.planBuilder.version(market, versionId);
    if (version?.state !== 'published' || version.number === null) {
      return err({ code: 'memberships.not-found' });
    }
    const found = await planOfProgram(deps, market, version.planId);
    if (found === null) return err({ code: 'memberships.not-found' });
    const { plan, program } = found;
    if (
      plan.retiredAt !== null ||
      program.status === 'retired' ||
      (plan.draft?.revision ?? 0) !== seen
    ) {
      return err({ code: 'memberships.conflict' });
    }
    const draft: DraftRecord = {
      id: plan.draft?.id ?? deps.ids.next<'MembershipPlanVersion'>(),
      planId: plan.id,
      revision: seen + 1,
      // The admin goes back on purpose, with the live version in view.
      basedOnNumber: plan.live?.number ?? null,
      content: version.content,
      offers: version.offers,
      updatedAt: deps.clock.now(),
      updatedBy: adminId,
    };
    const written =
      plan.draft === null
        ? await deps.planBuilder.addDraft(market, draft)
        : await deps.planBuilder.saveDraft(market, draft, seen);
    if (!written) return err({ code: 'memberships.conflict' });
    await deps.audit.record(
      context,
      PlanDraftRestored.entry(plan.id, {
        after: { fromNumber: version.number, revision: draft.revision },
      }),
    );
    return ok({ ...plan, draft });
  });
  logOutcome(context, 'restore-plan-version', result);
  return result;
}

export interface EstimateView {
  readonly assumptions: EstimateAssumptions;
  readonly currency: string;
  /** Null when the plan has no draft, or no live version. */
  readonly draft: PlanEstimate | null;
  readonly live: PlanEstimate | null;
}

/** The monthly result of the plan's draft and of its live version, with the admin's own numbers. */
export async function estimateVersions(
  deps: PublishingDependencies,
  { market }: CallContext,
  input: { readonly planId?: unknown; readonly assumptions?: unknown },
): Promise<Result<EstimateView, MembershipsFailure>> {
  const planId = idOf<'MembershipPlan'>(input.planId);
  if (planId === null) return invalid({ path: 'planId', code: 'type' });
  const assumptions = parseAssumptions(input.assumptions);
  if ('length' in assumptions) return invalid(...assumptions);
  return deps.unitOfWork.run<EstimateView, MembershipsFailure>(
    market,
    async () => {
      const found = await planOfProgram(deps, market, planId);
      if (found === null) return err({ code: 'memberships.not-found' });
      const { plan, program } = found;
      const estimate = (version: Parameters<typeof contentOf>[0] | null) =>
        version === null ? null : estimatePlan(contentOf(version), program.audience, assumptions);
      return ok({
        assumptions,
        currency: deps.marketFacts.of(market).currency,
        draft: estimate(plan.draft),
        live: estimate(plan.live),
      });
    },
    { readOnly: true },
  );
}
