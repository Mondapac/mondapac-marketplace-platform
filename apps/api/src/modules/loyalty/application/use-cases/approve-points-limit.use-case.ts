import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  approveLimit,
  type LimitFailure,
  type LimitVersion,
} from '../../../../platform/dated-limits';
import { LOYALTY_PROGRAM_PUBLISH } from '../../contracts/permissions';
import type { PointsLimit } from '../../domain/points-limits';
import type { PointsLimitDependencies } from '../ports/points-limit-admin';

/** `loyalty.approve-points-limit`: a second admin approves a change that needs one; it starts 72 hours later. */
export class ApprovePointsLimit extends UseCase<
  { readonly id: unknown },
  LimitVersion<PointsLimit>,
  LimitFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.approve-points-limit',
    rule: { kind: 'permissions', allOf: [LOYALTY_PROGRAM_PUBLISH.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PointsLimitDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly id: unknown }) {
    return approveLimit(this.deps, context, input);
  }
}
