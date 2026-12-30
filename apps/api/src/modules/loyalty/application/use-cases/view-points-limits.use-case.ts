import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { viewLimits, type LimitFailure, type LimitsView } from '../../../../platform/dated-limits';
import { LOYALTY_PROGRAM_VIEW } from '../../contracts/permissions';
import type { PointsLimit } from '../../domain/points-limits';
import type { PointsLimitDependencies } from '../ports/points-limit-admin';

/** `loyalty.view-points-limits`: an admin reads the points limits, what is in force and what waits. */
export class ViewPointsLimits extends UseCase<void, LimitsView<PointsLimit>, LimitFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.view-points-limits',
    rule: { kind: 'permissions', allOf: [LOYALTY_PROGRAM_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PointsLimitDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewLimits(this.deps, context);
  }
}
