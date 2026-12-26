import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { NamedPlan } from '../../contracts/memberships-rewards.facade';
import type { MembershipsDependencies } from '../memberships-dependencies';
import type { MembershipsFailure } from '../memberships-failure';
import { planNamesFor } from '../plan-months';

/**
 * `memberships.read-own-plan-names`: how to name plans to the signed-in buyer, for the rewards of the
 * points program. The account comes from the session. Rule `own-resources`.
 */
export class ReadOwnPlanNames extends UseCase<
  { readonly planIds: readonly Id<'MembershipPlan'>[] },
  readonly NamedPlan[],
  MembershipsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.read-own-plan-names',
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
    { planIds }: { readonly planIds: readonly Id<'MembershipPlan'>[] },
  ): Promise<Result<readonly NamedPlan[], MembershipsFailure>> {
    const { actor } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'customer') {
      return err({ code: 'access.denied' });
    }
    return ok(await planNamesFor(this.deps, context, actor.accountId, planIds));
  }
}
