import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MEMBERSHIPS_PLAN_VIEW } from '../../contracts/permissions';
import type { MembershipsDependencies } from '../memberships-dependencies';
import type { MembershipsFailure } from '../memberships-failure';
import type { PlanDetail } from '../ports/plan-builder.repository';
import { viewProgram, type ProgramView } from '../plan-builder-flow';

export type { MembershipsFailure, PlanDetail, ProgramView };

/** `memberships.view-program`: one program with its plans, their live versions and drafts. Rule `permissions [memberships.plan.view]` (protected). */
export class ViewProgram extends UseCase<
  { readonly programId?: unknown },
  ProgramView,
  MembershipsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.view-program',
    rule: { kind: 'permissions', allOf: [MEMBERSHIPS_PLAN_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MembershipsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly programId?: unknown },
  ): Promise<Result<ProgramView, MembershipsFailure>> {
    return viewProgram(this.deps, context, input.programId);
  }
}
