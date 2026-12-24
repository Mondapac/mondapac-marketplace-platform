import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MEMBERSHIPS_PLAN_MANAGE } from '../../contracts/permissions';
import type { MembershipsDependencies } from '../memberships-dependencies';
import type { MembershipsFailure } from '../memberships-failure';
import { endOverride, type OverrideView } from '../memberships-flow';

/** `memberships.end-override`: an admin ends an open override early (no two-step code: it takes access away). Refused in acting-as. Rule `permissions [memberships.plan.manage]` (protected). */
export class EndOverride extends UseCase<
  { readonly overrideId?: unknown; readonly expectedVersion?: unknown },
  OverrideView,
  MembershipsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.end-override',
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
    input: { readonly overrideId?: unknown; readonly expectedVersion?: unknown },
  ): Promise<Result<OverrideView, MembershipsFailure>> {
    return endOverride(this.deps, context, input ?? {});
  }
}
