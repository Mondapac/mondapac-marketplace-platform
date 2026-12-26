import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { viewMyPoints, type MyPoints } from '../redeem-flow';
import type { RedeemDependencies, RedeemFailure } from '../redemption-dependencies';

export type { MyPoints };

/** `loyalty.view-my-points`: a buyer's points and the rewards they buy. Rule `own-resources` (customers only). */
export class ViewMyPoints extends UseCase<Record<string, never>, MyPoints, RedeemFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.view-my-points',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: RedeemDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<MyPoints, RedeemFailure>> {
    return viewMyPoints(this.deps, context);
  }
}
