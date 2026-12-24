import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MEMBERSHIPS_MEMBER_GRANT, MEMBERSHIPS_MEMBER_VIEW } from '../../contracts/permissions';
import { undoMove, type UndoOutcome } from '../member-grants-flow';
import type { MembersDependencies } from '../members-dependencies';
import type { MembershipsFailure } from '../memberships-failure';

export type { UndoOutcome };

/**
 * `memberships.undo-member-move`: takes a bulk move back at once. Spends a two-step code.
 */
export class UndoMemberMove extends UseCase<
  { readonly moveId?: unknown },
  UndoOutcome,
  MembershipsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.undo-member-move',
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
    input: { readonly moveId?: unknown },
  ): Promise<Result<UndoOutcome, MembershipsFailure>> {
    return undoMove(this.deps, context, input);
  }
}
