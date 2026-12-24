import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MEMBERSHIPS_MEMBER_VIEW } from '../../contracts/permissions';
import { recentMoves, type MoveView } from '../member-grants-flow';
import type { MembersDependencies } from '../members-dependencies';
import type { MembershipsFailure } from '../memberships-failure';

export type { MoveView };

/**
 * `memberships.list-member-moves`: the newest bulk moves of the Market.
 */
export class ListMemberMoves extends UseCase<
  Record<string, never>,
  readonly MoveView[],
  MembershipsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.list-member-moves',
    rule: { kind: 'permissions', allOf: [MEMBERSHIPS_MEMBER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MembersDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<readonly MoveView[], MembershipsFailure>> {
    return recentMoves(this.deps, context);
  }
}
