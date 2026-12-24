import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MEMBERSHIPS_PLAN_MANAGE } from '../../contracts/permissions';
import type { MembershipsDependencies } from '../memberships-dependencies';
import type { MembershipsFailure } from '../memberships-failure';
import {
  changeSellerPlan,
  type ChangeSellerPlanInput,
  type SellerMembershipView,
} from '../memberships-flow';

/** `memberships.change-seller-plan`: a senior admin puts a seller on a plan with a reason; a fresh two-step code (`memberships.plan.change`) is spent in the unit after the version check. Refused in acting-as. Rule `permissions [memberships.plan.manage]` (protected). */
export class ChangeSellerPlan extends UseCase<
  ChangeSellerPlanInput,
  SellerMembershipView,
  MembershipsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.change-seller-plan',
    rule: { kind: 'permissions', allOf: [MEMBERSHIPS_PLAN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MembershipsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: ChangeSellerPlanInput,
  ): Promise<Result<SellerMembershipView, MembershipsFailure>> {
    return changeSellerPlan(this.deps, context, input ?? {});
  }
}
