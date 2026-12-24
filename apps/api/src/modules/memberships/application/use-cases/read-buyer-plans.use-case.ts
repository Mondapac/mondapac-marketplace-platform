import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { BuyerPlans } from '../../contracts/memberships.facade';
import { MEMBERSHIPS_MEMBER_VIEW } from '../../contracts/permissions';
import { buyerPlans } from '../buyer-plans-flow';
import type { MembersDependencies } from '../members-dependencies';
import type { MembershipsFailure } from '../memberships-failure';

type Input = { readonly accountIds: readonly Id<'Account'>[] };

/**
 * `memberships.read-buyer-plans`: the buyer programs and the plan these customers are on in each, for the
 * admin Customers list and its export. No name and no address.
 */
export class ReadBuyerPlans extends UseCase<Input, BuyerPlans, MembershipsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.read-buyer-plans',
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
  ): Promise<Result<BuyerPlans, MembershipsFailure>> {
    return buyerPlans(this.deps, context, input.accountIds);
  }
}
