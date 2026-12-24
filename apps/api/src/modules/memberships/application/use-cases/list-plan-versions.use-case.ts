import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MEMBERSHIPS_PLAN_VIEW } from '../../contracts/permissions';
import type { MembershipsFailure } from '../memberships-failure';
import { listVersions, type PlanVersionsView } from '../publishing/versions-flow';
import type { PublishingDependencies } from '../publishing/publishing-dependencies';

export type { PlanVersionsView };

/** `memberships.list-plan-versions`: the newest published versions of a plan and its open schedule. Rule `permissions [memberships.plan.view]` (protected). */
export class ListPlanVersions extends UseCase<
  { readonly planId?: unknown },
  PlanVersionsView,
  MembershipsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.list-plan-versions',
    rule: { kind: 'permissions', allOf: [MEMBERSHIPS_PLAN_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PublishingDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly planId?: unknown },
  ): Promise<Result<PlanVersionsView, MembershipsFailure>> {
    return listVersions(this.deps, context, input.planId);
  }
}
