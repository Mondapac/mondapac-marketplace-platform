import { ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { BuyerPlanAt } from '../../contracts/memberships.facade';
import { buyerPlanAt } from '../buyer-plan-at';
import type { MembershipsDependencies } from '../memberships-dependencies';
import type { MembershipsFailure } from '../memberships-failure';

type Input = { readonly accountId: Id<'Account'>; readonly at: Temporal.Instant };

/**
 * `memberships.read-buyer-plan-at`: the plan a buyer was on when an order was placed, for the points
 * of that order (marketing PR 6.1). Rule `system`. A malformed id answers `unknown`.
 */
export class ReadBuyerPlanAt extends UseCase<Input, BuyerPlanAt, MembershipsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.read-buyer-plan-at',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MembershipsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    { market }: CallContext,
    { accountId, at }: Input,
  ): Promise<Result<BuyerPlanAt, MembershipsFailure>> {
    if (!parseId(accountId).ok) return ok({ state: 'unknown' });
    return ok(await buyerPlanAt(this.deps, market, accountId, at));
  }
}
