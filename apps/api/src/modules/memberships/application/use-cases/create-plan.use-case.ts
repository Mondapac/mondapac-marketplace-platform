import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MEMBERSHIPS_PLAN_DRAFT } from '../../contracts/permissions';
import type { MembershipsDependencies } from '../memberships-dependencies';
import type { MembershipsFailure } from '../memberships-failure';
import type { PlanDetail } from '../ports/plan-builder.repository';
import { createPlan, type CreatePlanInput } from '../plan-builder-flow';

/** `memberships.create-plan`: an admin adds a plan with its first draft, empty or a copy. Audited; no two-step code. Refused in acting-as. Rule `permissions [memberships.plan.draft]` (protected). */
export class CreatePlan extends UseCase<CreatePlanInput, PlanDetail, MembershipsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.create-plan',
    rule: { kind: 'permissions', allOf: [MEMBERSHIPS_PLAN_DRAFT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MembershipsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: CreatePlanInput,
  ): Promise<Result<PlanDetail, MembershipsFailure>> {
    return createPlan(this.deps, context, input);
  }
}
