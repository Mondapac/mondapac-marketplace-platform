import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MEMBERSHIPS_MEMBER_GRANT, MEMBERSHIPS_MEMBER_VIEW } from '../../contracts/permissions';
import { moveMembers, type MoveInput, type GrantOutcome } from '../member-grants-flow';
import type { MembersDependencies } from '../members-dependencies';
import type { MembershipsFailure } from '../memberships-failure';

export type { GrantOutcome };

/**
 * `memberships.move-members`: puts up to 100 buyers on a plan at once. Spends a two-step code;
 * each buyer counts against the admin's daily limit, and over it the whole move becomes a request
 * for a second admin.
 */
export class MoveMembers extends UseCase<MoveInput, GrantOutcome, MembershipsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.move-members',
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
    input: MoveInput,
  ): Promise<Result<GrantOutcome, MembershipsFailure>> {
    return moveMembers(this.deps, context, input);
  }
}
