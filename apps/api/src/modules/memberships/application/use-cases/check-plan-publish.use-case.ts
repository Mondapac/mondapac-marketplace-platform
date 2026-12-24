import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MEMBERSHIPS_PLAN_VIEW } from '../../contracts/permissions';
import type { MembershipsFailure } from '../memberships-failure';
import { checkPublish, type PublishCheckView } from '../publishing/publish-flow';
import type { PublishingDependencies } from '../publishing/publishing-dependencies';

export type { PublishCheckView };

/** `memberships.check-plan-publish`: what publishing the draft of a plan would change, for whom, and what stands in its way. Reads only. Rule `permissions [memberships.plan.view]` (protected). */
export class CheckPlanPublish extends UseCase<
  { readonly planId?: unknown },
  PublishCheckView,
  MembershipsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.check-plan-publish',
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
  ): Promise<Result<PublishCheckView, MembershipsFailure>> {
    return checkPublish(this.deps, context, input.planId);
  }
}
