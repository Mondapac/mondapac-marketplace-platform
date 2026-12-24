import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MEMBERSHIPS_MEMBER_GRANT, MEMBERSHIPS_MEMBER_VIEW } from '../../contracts/permissions';
import { previewMove, type MoveInput, type MovePreview } from '../member-grants-flow';
import type { MembersDependencies } from '../members-dependencies';
import type { MembershipsFailure } from '../memberships-failure';

export type { MovePreview };

/**
 * `memberships.preview-member-move`: how many buyers a bulk move would change, and how. Writes
 * nothing.
 */
export class PreviewMemberMove extends UseCase<MoveInput, MovePreview, MembershipsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.preview-member-move',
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
  ): Promise<Result<MovePreview, MembershipsFailure>> {
    return previewMove(this.deps, context, input);
  }
}
