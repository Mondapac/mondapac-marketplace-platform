import { ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { BuyerLevel } from '../../contracts/memberships.facade';
import { readBuyerLevel } from '../member-reads';
import type { MembershipsDependencies } from '../memberships-dependencies';
import type { MembershipsFailure } from '../memberships-failure';

/**
 * `memberships.read-buyer-level`: the plan a buyer is on, for the system actor (a job or a consumed
 * event; the account from the owning aggregate). A malformed id answers `unknown`. Rule `system`.
 */
export class ReadBuyerLevel extends UseCase<
  { readonly accountId: Id<'Account'> },
  BuyerLevel,
  MembershipsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.read-buyer-level',
    rule: { kind: 'system' },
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
    if (!parseId(input?.accountId).ok) return ok({ state: 'unknown' });
    return ok(await readBuyerLevel(this.deps, context, input.accountId));
  }
}
