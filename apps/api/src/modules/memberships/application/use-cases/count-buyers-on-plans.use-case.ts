import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { BuyerPlanCount } from '../../contracts/memberships.facade';
import { MEMBERSHIPS_MEMBER_VIEW } from '../../contracts/permissions';
import { buyerCounts } from '../buyer-plans-flow';
import type { MembersDependencies } from '../members-dependencies';
import type { MembershipsFailure } from '../memberships-failure';

type Input = { readonly accountIds: readonly Id<'Account'>[] };

/**
 * `memberships.count-buyers-on-plans`: how many of these customers are on each plan, for the figures of
 * the points program. Numbers only.
 */
export class CountBuyersOnPlans extends UseCase<
  Input,
  readonly BuyerPlanCount[],
  MembershipsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.count-buyers-on-plans',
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
  ): Promise<Result<readonly BuyerPlanCount[], MembershipsFailure>> {
    return buyerCounts(this.deps, context, input.accountIds);
  }
}
