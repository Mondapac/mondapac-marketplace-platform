import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MEMBERSHIPS_PLAN_DRAFT } from '../../contracts/permissions';
import type { MembershipsFailure } from '../memberships-failure';
import type { PlanDetail } from '../ports/plan-builder.repository';
import { restoreVersion, type RestoreVersionInput } from '../publishing/versions-flow';
import type { PublishingDependencies } from '../publishing/publishing-dependencies';

/** `memberships.restore-plan-version`: an admin makes a published version the draft of its plan. Nothing goes live, so no two-step code. Audited; refused in acting-as. Rule `permissions [memberships.plan.draft]` (protected). */
export class RestorePlanVersion extends UseCase<
  RestoreVersionInput,
  PlanDetail,
  MembershipsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.restore-plan-version',
    rule: { kind: 'permissions', allOf: [MEMBERSHIPS_PLAN_DRAFT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PublishingDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: RestoreVersionInput,
  ): Promise<Result<PlanDetail, MembershipsFailure>> {
    return restoreVersion(this.deps, context, input);
  }
}
