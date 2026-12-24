import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MEMBERSHIPS_PLAN_VIEW } from '../../contracts/permissions';
import type { MembershipsDependencies } from '../memberships-dependencies';
import type { MembershipsFailure } from '../memberships-failure';
import { viewSellerMembership, type SellerMembershipView } from '../memberships-flow';

/** `memberships.view-seller-membership`: one seller's plan, what it has now (the facade's answer) and its open overrides, for an admin. Rule `permissions [memberships.plan.view]`. */
export class ViewSellerMembership extends UseCase<
  { readonly sellerId?: unknown },
  SellerMembershipView,
  MembershipsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.view-seller-membership',
    rule: { kind: 'permissions', allOf: [MEMBERSHIPS_PLAN_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MembershipsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly sellerId?: unknown },
  ): Promise<Result<SellerMembershipView, MembershipsFailure>> {
    return viewSellerMembership(this.deps, context, input ?? {});
  }
}
