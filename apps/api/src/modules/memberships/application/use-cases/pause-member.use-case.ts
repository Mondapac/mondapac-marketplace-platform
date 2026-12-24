import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MEMBERSHIPS_MEMBER_GRANT, MEMBERSHIPS_MEMBER_VIEW } from '../../contracts/permissions';
import { pauseMember, type PauseInput } from '../member-grants-flow';
import type { MembersDependencies } from '../members-dependencies';
import type { MembershipsFailure } from '../memberships-failure';

/**
 * `memberships.pause-member`: stops a program for one buyer, or lets it go on. Only a resume
 * spends a two-step code.
 */
export class PauseMember extends UseCase<
  PauseInput,
  { readonly paused: boolean },
  MembershipsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.pause-member',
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
    input: PauseInput,
  ): Promise<Result<{ readonly paused: boolean }, MembershipsFailure>> {
    return pauseMember(this.deps, context, input);
  }
}
