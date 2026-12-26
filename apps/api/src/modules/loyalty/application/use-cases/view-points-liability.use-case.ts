import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LOYALTY_PROGRAM_VIEW } from '../../contracts/permissions';
import type { MembersDependencies, MembersFailure } from '../members-dependencies';
import { viewLiability, type LiabilityReport } from '../liability-flow';
export type { LiabilityReport };

type Input = void;

/** `loyalty.view-points-liability`: what the platform owes buyers as points, and what moved. */
export class ViewPointsLiability extends UseCase<Input, LiabilityReport, MembersFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.view-points-liability',
    rule: { kind: 'permissions', allOf: [LOYALTY_PROGRAM_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MembersDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<LiabilityReport, MembersFailure>> {
    return viewLiability(this.deps, context);
  }
}
