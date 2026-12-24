import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MEMBERSHIPS_PLAN_VIEW } from '../../contracts/permissions';
import type { MembershipsDependencies } from '../memberships-dependencies';
import type { MembershipsFailure } from '../memberships-failure';
import { listOpenOverrides, type OverrideView } from '../memberships-flow';

/** `memberships.list-open-overrides`: the Market's open overrides (not ended, end date ahead), ending soonest first, with each seller's store name. Rule `permissions [memberships.plan.view]`. */
export class ListOpenOverrides extends UseCase<
  Record<string, never>,
  readonly OverrideView[],
  MembershipsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.list-open-overrides',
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
  ): Promise<Result<readonly OverrideView[], MembershipsFailure>> {
    return listOpenOverrides(this.deps, context);
  }
}
