import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MEMBERSHIPS_PLAN_MANAGE } from '../../contracts/permissions';
import type { MembershipsDependencies } from '../memberships-dependencies';
import type { MembershipsFailure } from '../memberships-failure';
import {
  changePlanEntitlement,
  type ChangePlanEntitlementInput,
  type PlanEntitlementView,
} from '../memberships-flow';

/** `memberships.change-plan-entitlement`: a senior admin sets what a plan gives for one entitlement key (seller assistant design section 13). The version the admin saw is checked in the unit, then a fresh two-step code is spent (`memberships.plan.change`); the row and an audit row in the same unit. Refused in acting-as. Rule `permissions [memberships.plan.manage]` (protected). */
export class ChangePlanEntitlement extends UseCase<
  ChangePlanEntitlementInput,
  PlanEntitlementView,
  MembershipsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.change-plan-entitlement',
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
    input: ChangePlanEntitlementInput,
  ): Promise<Result<PlanEntitlementView, MembershipsFailure>> {
    return changePlanEntitlement(this.deps, context, input ?? {});
  }
}
