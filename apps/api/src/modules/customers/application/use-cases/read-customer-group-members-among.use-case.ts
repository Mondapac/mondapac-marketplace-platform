import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CustomerManagementDependencies } from '../customer-management-dependencies';
import type { GroupMembershipFailure } from './read-customer-group-membership.use-case';

/** The most accounts one call looks at. */
export const MAX_GROUP_AMONG = 500;

export interface GroupMembersAmongInput {
  readonly groupId: string;
  readonly accountIds: readonly Id<'Account'>[];
}

export interface GroupMembersAmong {
  /** The given customers that are in the group now; none when it is archived. */
  readonly accountIds: readonly Id<'Account'>[];
  readonly archived: boolean;
  /** Raised by every change of the group's name, text or conditions. */
  readonly version: number;
}

/**
 * `customers.read-customer-group-members-among`: which of these customers are in a group now, a
 * manual one or one with conditions. Rule `system`: marketing's campaign email pages the customers
 * who agreed to it and narrows each page by the group, so nobody needs a list of the group's
 * members. Ids only.
 */
export class ReadCustomerGroupMembersAmong extends UseCase<
  GroupMembersAmongInput,
  GroupMembersAmong,
  GroupMembershipFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'customers.read-customer-group-members-among',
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
    input: GroupMembersAmongInput,
  ): Promise<Result<GroupMembersAmong, GroupMembershipFailure>> {
    const groupId = parseId<'CustomerGroup'>(input.groupId);
    if (!groupId.ok || input.accountIds.length > MAX_GROUP_AMONG) {
      return Promise.resolve(err({ code: 'validation.failed' }));
    }
    return this.deps.unitOfWork.run<GroupMembersAmong, GroupMembershipFailure>(
      context.market,
      async () => {
        const found = await this.deps.groups.membersAmong(
          context.market,
          groupId.value,
          input.accountIds,
          this.deps.clock.now(),
        );
        if (found === null) return err({ code: 'customers.group-not-found' } as const);
        return ok({ ...found, accountIds: found.archived ? [] : found.accountIds });
      },
      { readOnly: true },
    );
  }
}
