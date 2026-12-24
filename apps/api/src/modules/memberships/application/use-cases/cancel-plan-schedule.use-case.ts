import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MEMBERSHIPS_PLAN_MANAGE } from '../../contracts/permissions';
import type { MembershipsFailure } from '../memberships-failure';
import { cancelSchedule, type CancelScheduleInput } from '../publishing/publish-flow';
import type { PublishingDependencies } from '../publishing/publishing-dependencies';

/** `memberships.cancel-plan-schedule`: an admin takes back a schedule before its start. Nothing went live, so no two-step code. Audited; refused in acting-as. Rule `permissions [memberships.plan.manage]` (protected). */
export class CancelPlanSchedule extends UseCase<CancelScheduleInput, null, MembershipsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.cancel-plan-schedule',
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
    input: CancelScheduleInput,
  ): Promise<Result<null, MembershipsFailure>> {
    return cancelSchedule(this.deps, context, input);
  }
}
