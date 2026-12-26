import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { PointsFigures } from '../../contracts/loyalty-report.facade';
import { LOYALTY_PROGRAM_VIEW } from '../../contracts/permissions';
import type { MembersDependencies } from '../members-dependencies';
import { pointsFigures, type PointsWindow } from '../points-figures-flow';

/** `loyalty.view-points-figures`: how the points program does, in numbers, for Analytics. */
export class ViewPointsFigures extends UseCase<PointsWindow, PointsFigures | null, AccessDenied> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.view-points-figures',
    rule: { kind: 'permissions', allOf: [LOYALTY_PROGRAM_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MembersDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: PointsWindow,
  ): Promise<Result<PointsFigures | null, AccessDenied>> {
    return pointsFigures(this.deps, context, input);
  }
}
