import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MEMBERSHIPS_PLAN_MANAGE } from '../../contracts/permissions';
import type { MembershipsDependencies } from '../memberships-dependencies';
import type { MembershipsFailure } from '../memberships-failure';
import { grantOverride, type GrantOverrideInput, type OverrideView } from '../memberships-flow';

/** `memberships.grant-override`: a senior admin gives one seller an entitlement until an end date, with a reason (the assistant's pilot sellers; assisted onboarding). One open override per seller and key; a fresh two-step code (`memberships.plan.change`); serializable unit. Refused in acting-as. Rule `permissions [memberships.plan.manage]` (protected). */
export class GrantOverride extends UseCase<GrantOverrideInput, OverrideView, MembershipsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.grant-override',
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
    input: GrantOverrideInput,
  ): Promise<Result<OverrideView, MembershipsFailure>> {
    return grantOverride(this.deps, context, input ?? {});
  }
}
