import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MEMBERSHIPS_PLAN_VIEW } from '../../contracts/permissions';
import type { MembershipsFailure } from '../memberships-failure';
import { compareVersions, type CompareView } from '../publishing/versions-flow';
import type { PublishingDependencies } from '../publishing/publishing-dependencies';

export type { CompareView };

/** `memberships.compare-plan-versions`: what changes from one version of a plan to another. Rule `permissions [memberships.plan.view]` (protected). */
export class ComparePlanVersions extends UseCase<
  { readonly a?: unknown; readonly b?: unknown },
  CompareView,
  MembershipsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.compare-plan-versions',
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
    input: { readonly a?: unknown; readonly b?: unknown },
  ): Promise<Result<CompareView, MembershipsFailure>> {
    return compareVersions(this.deps, context, input);
  }
}
