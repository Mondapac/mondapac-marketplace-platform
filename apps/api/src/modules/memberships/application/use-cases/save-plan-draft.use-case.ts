import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MEMBERSHIPS_PLAN_DRAFT } from '../../contracts/permissions';
import type { MembershipsDependencies } from '../memberships-dependencies';
import type { MembershipsFailure } from '../memberships-failure';
import type { PlanDetail } from '../ports/plan-builder.repository';
import { savePlanDraft, type SavePlanDraftInput } from '../plan-builder-flow';

/** `memberships.save-plan-draft`: an admin saves a plan's draft at the revision they saw. Audited; no two-step code. Refused in acting-as. Rule `permissions [memberships.plan.draft]` (protected). */
export class SavePlanDraft extends UseCase<SavePlanDraftInput, PlanDetail, MembershipsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.save-plan-draft',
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
    input: SavePlanDraftInput,
  ): Promise<Result<PlanDetail, MembershipsFailure>> {
    return savePlanDraft(this.deps, context, input);
  }
}
