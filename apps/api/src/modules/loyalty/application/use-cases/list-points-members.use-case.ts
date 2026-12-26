import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LOYALTY_MEMBER_VIEW } from '../../contracts/permissions';
import type { MembersDependencies, MembersFailure } from '../members-dependencies';
import { listMembers, type MemberListInput, type MemberListPage } from '../member-list-flow';
export type { MemberListPage, MembersFailure };

type Input = MemberListInput;

/** `loyalty.list-points-members`: one page of the members list, with the count of each tab. */
export class ListPointsMembers extends UseCase<Input, MemberListPage, MembersFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.list-points-members',
    rule: { kind: 'permissions', allOf: [LOYALTY_MEMBER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MembersDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<MemberListPage, MembersFailure>> {
    return listMembers(this.deps, context, input);
  }
}
