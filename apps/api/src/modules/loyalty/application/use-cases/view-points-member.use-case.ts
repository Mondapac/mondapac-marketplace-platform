import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LOYALTY_MEMBER_VIEW } from '../../contracts/permissions';
import type { MembersDependencies, MembersFailure } from '../members-dependencies';
import { viewMember, type MemberView } from '../member-list-flow';
export type { MemberView };

type Input = Parameters<typeof viewMember>[2];

/** `loyalty.view-points-member`: one buyer's points, how they came and went, and what may be corrected. */
export class ViewPointsMember extends UseCase<Input, MemberView, MembersFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.view-points-member',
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
  ): Promise<Result<MemberView, MembersFailure>> {
    return viewMember(this.deps, context, input);
  }
}
