import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { BuyersOnPlan } from '../../contracts/memberships.facade';
import { MEMBERSHIPS_MEMBER_VIEW } from '../../contracts/permissions';
import { buyersOnPlan } from '../buyer-plans-flow';
import type { MembersDependencies } from '../members-dependencies';
import type { MembershipsFailure } from '../memberships-failure';

type Input = { readonly planId: Id<'MembershipPlan'>; readonly limit: number };

/**
 * `memberships.read-buyers-on-plan`: the accounts on a plan, for the club filter of the admin Customers
 * list.
 */
export class ReadBuyersOnPlan extends UseCase<Input, BuyersOnPlan, MembershipsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.read-buyers-on-plan',
    rule: { kind: 'permissions', allOf: [MEMBERSHIPS_MEMBER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MembersDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<BuyersOnPlan, MembershipsFailure>> {
    return buyersOnPlan(this.deps, context, input.planId, input.limit);
  }
}
