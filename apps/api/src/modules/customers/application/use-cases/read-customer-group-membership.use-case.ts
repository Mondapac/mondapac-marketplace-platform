import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CustomerGroupKind } from '../../domain/customer-groups';
import type { CustomerManagementDependencies } from '../customer-management-dependencies';

export type GroupMembershipFailure =
  | { readonly code: 'validation.failed' }
  /** No such group in the caller's Market: the caller treats it as "not a member". */
  | { readonly code: 'customers.group-not-found' };

export interface GroupMembership {
  readonly member: boolean;
  /** A caller that trusts only members added by hand refuses `rule`. */
  readonly kind: CustomerGroupKind;
}

export interface GroupMembershipInput {
  readonly groupId: string;
  readonly accountId: string;
}

/**
 * `customers.read-customer-group-membership`: whether a customer is in one of the Market's groups:
 * a manual one by its members, one with a rule by whether the customer meets it now. Rule `system` (promotions asks with the Market's system actor to evaluate a group
 * condition). An archived group has no members for this answer; an unknown group is
 * `customers.group-not-found`, so the caller fails closed. Ids and a boolean only.
 */
export class ReadCustomerGroupMembership extends UseCase<
  GroupMembershipInput,
  GroupMembership,
  GroupMembershipFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'customers.read-customer-group-membership',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: Pick<CustomerManagementDependencies, 'unitOfWork' | 'groups' | 'clock'>,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: GroupMembershipInput,
  ): Promise<Result<GroupMembership, GroupMembershipFailure>> {
    const groupId =
      typeof input?.groupId === 'string' ? parseId<'CustomerGroup'>(input.groupId) : null;
    const accountId =
      typeof input?.accountId === 'string' ? parseId<'Account'>(input.accountId) : null;
    if (groupId === null || !groupId.ok || accountId === null || !accountId.ok) {
      return Promise.resolve(err({ code: 'validation.failed' }));
    }
    return this.deps.unitOfWork.run<GroupMembership, GroupMembershipFailure>(
      context.market,
      async () => {
        const answer = await this.deps.groups.isMember(
          context.market,
          groupId.value,
          accountId.value,
          this.deps.clock.now(),
        );
        if (answer === null) return err({ code: 'customers.group-not-found' } as const);
        return ok({ member: answer.member && !answer.archived, kind: answer.kind });
      },
      { readOnly: true },
    );
  }
}
