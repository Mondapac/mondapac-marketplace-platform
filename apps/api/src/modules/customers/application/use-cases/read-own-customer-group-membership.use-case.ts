import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CustomerManagementDependencies } from '../customer-management-dependencies';
import type {
  GroupMembership,
  GroupMembershipFailure,
} from './read-customer-group-membership.use-case';

/**
 * `customers.read-own-customer-group-membership`: whether the signed-in customer is in one of the
 * Market's groups (rule `own-resources`; a customer session only). The same answer as
 * {@link ReadCustomerGroupMembership} for the customer's own account: reviews asks it with the
 * buyer's context to learn whether the buyer is a team account (reviews v2 phase 0, PR 1b: the
 * group named in `reviews-team-group`). No other customer can be asked about; ids and a boolean.
 */
export class ReadOwnCustomerGroupMembership extends UseCase<
  { readonly groupId: string },
  GroupMembership,
  GroupMembershipFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'customers.read-own-customer-group-membership',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: Pick<CustomerManagementDependencies, 'unitOfWork' | 'groups' | 'clock'>,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly groupId: string },
  ): Promise<Result<GroupMembership, GroupMembershipFailure>> {
    const actor = context.actor;
    if (actor.kind !== 'authenticated' || actor.population !== 'customer') {
      return Promise.resolve(err({ code: 'validation.failed' }));
    }
    const accountId = actor.accountId;
    const groupId =
      typeof input?.groupId === 'string' ? parseId<'CustomerGroup'>(input.groupId) : null;
    if (groupId === null || !groupId.ok) {
      return Promise.resolve(err({ code: 'validation.failed' }));
    }
    return this.deps.unitOfWork.run<GroupMembership, GroupMembershipFailure>(
      context.market,
      async () => {
        const answer = await this.deps.groups.isMember(
          context.market,
          groupId.value,
          accountId,
          this.deps.clock.now(),
        );
        if (answer === null) return err({ code: 'customers.group-not-found' } as const);
        return ok({ member: answer.member && !answer.archived, kind: answer.kind });
      },
      { readOnly: true },
    );
  }
}
