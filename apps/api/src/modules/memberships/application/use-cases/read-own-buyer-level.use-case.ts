import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { BuyerLevel } from '../../contracts/memberships.facade';
import { readBuyerLevel } from '../member-reads';
import type { MembershipsDependencies } from '../memberships-dependencies';
import type { MembershipsFailure } from '../memberships-failure';

/**
 * `memberships.read-own-buyer-level`: the plan the signed-in buyer is on. Asking about another
 * account, or as anyone but a buyer, is `access.denied`. Rule `own-resources`.
 */
export class ReadOwnBuyerLevel extends UseCase<
  { readonly accountId: Id<'Account'> },
  BuyerLevel,
  MembershipsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.read-own-buyer-level',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MembershipsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly accountId: Id<'Account'> },
  ): Promise<Result<BuyerLevel, MembershipsFailure>> {
    const actor = context.actor;
    if (
      actor.kind !== 'authenticated' ||
      actor.population !== 'customer' ||
      actor.accountId !== input?.accountId
    ) {
      return err({ code: 'access.denied' });
    }
    return ok(await readBuyerLevel(this.deps, context, actor.accountId));
  }
}
