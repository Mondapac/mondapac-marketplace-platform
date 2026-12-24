import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MEMBERSHIPS_MEMBER_VIEW } from '../../contracts/permissions';
import { listMembers, type MemberListInput, type MemberListPage } from '../member-list-flow';
import type { MembersDependencies } from '../members-dependencies';
import type { MembershipsFailure } from '../memberships-failure';

export type { MemberListPage };

/**
 * `memberships.list-members`: one page of the Members list, buyers and sellers, with the count of
 * each tab and the programs and plans to filter by and to give.
 */
export class ListMembers extends UseCase<MemberListInput, MemberListPage, MembershipsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.list-members',
    rule: { kind: 'permissions', allOf: [MEMBERSHIPS_MEMBER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MembersDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: MemberListInput,
  ): Promise<Result<MemberListPage, MembershipsFailure>> {
    return listMembers(this.deps, context, input);
  }
}
