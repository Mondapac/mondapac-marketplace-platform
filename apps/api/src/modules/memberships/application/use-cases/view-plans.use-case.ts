import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MEMBERSHIPS_PLAN_VIEW } from '../../contracts/permissions';
import type { MembershipsDependencies } from '../memberships-dependencies';
import type { MembershipsFailure } from '../memberships-failure';
import { viewPlans, type PlansView } from '../memberships-flow';

export type {
  OverrideView,
  PlanEntitlementView,
  PlansView,
  SellerMembershipView,
} from '../memberships-flow';

/** `memberships.view-plans`: the registry plans (Starter, Pro, Business) with what each gives in the Market per entitlement key, and the limits of the `assistant.seller` form. Rule `permissions [memberships.plan.view]`. */
export class ViewPlans extends UseCase<Record<string, never>, PlansView, MembershipsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.view-plans',
    rule: { kind: 'permissions', allOf: [MEMBERSHIPS_PLAN_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MembershipsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<PlansView, MembershipsFailure>> {
    return viewPlans(this.deps, context);
  }
}
