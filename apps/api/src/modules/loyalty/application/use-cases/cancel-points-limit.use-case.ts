import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  cancelLimit,
  type LimitFailure,
  type LimitVersion,
} from '../../../../platform/dated-limits';
import { LOYALTY_PROGRAM_PUBLISH } from '../../contracts/permissions';
import type { PointsLimit } from '../../domain/points-limits';
import type { PointsLimitDependencies } from '../ports/points-limit-admin';

/** `loyalty.cancel-points-limit`: an admin cancels a change before its start. */
export class CancelPointsLimit extends UseCase<
  { readonly id: unknown; readonly reason: unknown },
  LimitVersion<PointsLimit>,
  LimitFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.cancel-points-limit',
    rule: { kind: 'permissions', allOf: [LOYALTY_PROGRAM_PUBLISH.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PointsLimitDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly id: unknown; readonly reason: unknown },
  ) {
    return cancelLimit(this.deps, context, input);
  }
}
