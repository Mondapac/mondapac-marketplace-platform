import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MEMBERSHIPS_MEMBER_VIEW } from '../../contracts/permissions';
import { viewMember, type MemberView } from '../member-grants-flow';
import type { MembersDependencies } from '../members-dependencies';
import type { MembershipsFailure } from '../memberships-failure';

export type { MembershipsFailure, MemberView };

/**
 * `memberships.view-member`: one buyer or seller with its plans, what gives them and the last
 * changes (the Club card of the customer page).
 */
export class ViewMember extends UseCase<
  { readonly memberId?: unknown; readonly audience?: unknown },
  MemberView,
  MembershipsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.view-member',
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
    input: { readonly memberId?: unknown; readonly audience?: unknown },
  ): Promise<Result<MemberView, MembershipsFailure>> {
    return viewMember(this.deps, context, input);
  }
}
