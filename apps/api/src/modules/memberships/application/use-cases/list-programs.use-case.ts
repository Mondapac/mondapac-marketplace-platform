import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MEMBERSHIPS_PLAN_VIEW } from '../../contracts/permissions';
import type { MembershipsDependencies } from '../memberships-dependencies';
import type { MembershipsFailure } from '../memberships-failure';
import { listPrograms, type ProgramView } from '../plan-builder-flow';

/** `memberships.list-programs`: the programs of the Market with their plans (ADR-0063). Rule `permissions [memberships.plan.view]` (protected). */
export class ListPrograms extends UseCase<
  Record<string, never>,
  readonly ProgramView[],
  MembershipsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.list-programs',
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
  ): Promise<Result<readonly ProgramView[], MembershipsFailure>> {
    return listPrograms(this.deps, context);
  }
}
