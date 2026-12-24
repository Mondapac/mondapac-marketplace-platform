import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MEMBERSHIPS_MEMBER_GRANT, MEMBERSHIPS_MEMBER_VIEW } from '../../contracts/permissions';
import { grantMember, type GrantMemberInput, type GrantOutcome } from '../member-grants-flow';
import type { MembersDependencies } from '../members-dependencies';
import type { MembershipsFailure } from '../memberships-failure';

export type { GrantOutcome };

/**
 * `memberships.grant-member`: gives a buyer a plan until a day. Spends a two-step code; over the
 * admin's daily limit it becomes a request for a second admin.
 */
export class GrantMember extends UseCase<GrantMemberInput, GrantOutcome, MembershipsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.grant-member',
    rule: {
      kind: 'permissions',
      allOf: [MEMBERSHIPS_MEMBER_VIEW.key, MEMBERSHIPS_MEMBER_GRANT.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MembersDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: GrantMemberInput,
  ): Promise<Result<GrantOutcome, MembershipsFailure>> {
    return grantMember(this.deps, context, input);
  }
}
