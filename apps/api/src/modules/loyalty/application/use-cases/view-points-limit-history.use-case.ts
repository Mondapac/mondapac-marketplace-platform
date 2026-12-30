import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  viewLimitHistory,
  type LimitFailure,
  type LimitHistoryRow,
} from '../../../../platform/dated-limits';
import { LOYALTY_PROGRAM_VIEW } from '../../contracts/permissions';
import type { PointsLimit } from '../../domain/points-limits';
import type { PointsLimitDependencies } from '../ports/points-limit-admin';

/** `loyalty.view-points-limit-history`: an admin reads the latest changes of the points limits. */
export class ViewPointsLimitHistory extends UseCase<
  void,
  readonly LimitHistoryRow<PointsLimit>[],
  LimitFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.view-points-limit-history',
    rule: { kind: 'permissions', allOf: [LOYALTY_PROGRAM_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PointsLimitDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewLimitHistory(this.deps, context);
  }
}
