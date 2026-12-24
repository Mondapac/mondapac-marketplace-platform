import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MEMBERSHIPS_PLAN_MANAGE } from '../../contracts/permissions';
import type { MembershipsFailure } from '../memberships-failure';
import {
  changeProgramStatus,
  type ChangeProgramStatusInput,
  type ProgramStatusResult,
} from '../publishing/program-status-flow';
import type { PublishingDependencies } from '../publishing/publishing-dependencies';

export type { ProgramStatusResult };

/** `memberships.change-program-status`: an admin turns a program on or off with a fresh two-step code. Audited; refused in acting-as. Rule `permissions [memberships.plan.manage]` (protected). */
export class ChangeProgramStatus extends UseCase<
  ChangeProgramStatusInput,
  ProgramStatusResult,
  MembershipsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.change-program-status',
    rule: { kind: 'permissions', allOf: [MEMBERSHIPS_PLAN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PublishingDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: ChangeProgramStatusInput,
  ): Promise<Result<ProgramStatusResult, MembershipsFailure>> {
    return changeProgramStatus(this.deps, context, input);
  }
}
