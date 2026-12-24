import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MEMBERSHIPS_PLAN_DRAFT } from '../../contracts/permissions';
import type { MembershipsDependencies } from '../memberships-dependencies';
import type { MembershipsFailure } from '../memberships-failure';
import { createProgram, type CreateProgramInput, type ProgramView } from '../plan-builder-flow';

/** `memberships.create-program`: an admin adds a program, off. Audited; no two-step code, because it reaches no member. Refused in acting-as. Rule `permissions [memberships.plan.draft]` (protected). */
export class CreateProgram extends UseCase<CreateProgramInput, ProgramView, MembershipsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.create-program',
    rule: { kind: 'permissions', allOf: [MEMBERSHIPS_PLAN_DRAFT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MembershipsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: CreateProgramInput,
  ): Promise<Result<ProgramView, MembershipsFailure>> {
    return createProgram(this.deps, context, input);
  }
}
