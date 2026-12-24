import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MEMBERSHIPS_PLAN_MANAGE } from '../../contracts/permissions';
import type { MembershipsFailure } from '../memberships-failure';
import {
  publishPlan,
  type PublishPlanInput,
  type PublishPlanResult,
} from '../publishing/publish-flow';
import type { PublishingDependencies } from '../publishing/publishing-dependencies';

export type { PublishPlanResult };

/** `memberships.publish-plan`: an admin publishes the draft they reviewed, now or at a set time, with a fresh two-step code. Audited; refused in acting-as. Rule `permissions [memberships.plan.manage]` (protected). */
export class PublishPlan extends UseCase<PublishPlanInput, PublishPlanResult, MembershipsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.publish-plan',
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
    input: PublishPlanInput,
  ): Promise<Result<PublishPlanResult, MembershipsFailure>> {
    return publishPlan(this.deps, context, input);
  }
}
