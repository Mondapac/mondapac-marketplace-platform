import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MEMBERSHIPS_PLAN_VIEW } from '../../contracts/permissions';
import type { MembershipsFailure } from '../memberships-failure';
import { estimateVersions, type EstimateView } from '../publishing/versions-flow';
import type { PublishingDependencies } from '../publishing/publishing-dependencies';

export type { EstimateView };

/** `memberships.estimate-plan`: the monthly result of a draft and of the live version with numbers the admin assumes. Reads only. Rule `permissions [memberships.plan.view]` (protected). */
export class EstimatePlan extends UseCase<
  { readonly planId?: unknown; readonly assumptions?: unknown },
  EstimateView,
  MembershipsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.estimate-plan',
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
    input: { readonly planId?: unknown; readonly assumptions?: unknown },
  ): Promise<Result<EstimateView, MembershipsFailure>> {
    return estimateVersions(this.deps, context, input);
  }
}
