import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  changeLimit,
  type ChangeLimitInput,
  type LimitFailure,
  type LimitVersion,
} from '../../../../platform/dated-limits';
import { LOYALTY_PROGRAM_PUBLISH } from '../../contracts/permissions';
import type { PointsLimit } from '../../domain/points-limits';
import type { PointsLimitDependencies } from '../ports/points-limit-admin';

/** `loyalty.change-points-limit`: an admin changes one of the points limits: protected key, reason and two-step code. */
export class ChangePointsLimit extends UseCase<
  ChangeLimitInput,
  LimitVersion<PointsLimit>,
  LimitFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.change-points-limit',
    rule: { kind: 'permissions', allOf: [LOYALTY_PROGRAM_PUBLISH.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PointsLimitDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: ChangeLimitInput) {
    return changeLimit(this.deps, context, input);
  }
}
