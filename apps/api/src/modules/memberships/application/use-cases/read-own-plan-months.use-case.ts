import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { MembershipsDependencies } from '../memberships-dependencies';
import type { MembershipsFailure } from '../memberships-failure';
import { planMonthsOffered } from '../plan-months';

/**
 * `memberships.read-own-plan-months`: for each plan, whether months of it would give the signed-in
 * buyer anything now. The account comes from the session. Rule `own-resources`.
 */
export class ReadOwnPlanMonths extends UseCase<
  { readonly planIds: readonly Id<'MembershipPlan'>[] },
  readonly boolean[],
  MembershipsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.read-own-plan-months',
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
  ): Promise<Result<readonly boolean[], MembershipsFailure>> {
    const { actor } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'customer') {
      return err({ code: 'access.denied' });
    }
    return ok(await planMonthsOffered(this.deps, context, actor.accountId, planIds));
  }
}
