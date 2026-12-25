import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { Redemption } from '../../domain/redemption';
import { redeemPoints, type RedeemInput } from '../redeem-flow';
import type { RedeemDependencies, RedeemFailure } from '../redemption-dependencies';

export type { Redemption, RedeemFailure };

/** `loyalty.redeem-points`: a buyer turns points into a reward. Rule `own-resources` (customers only). */
export class RedeemPoints extends UseCase<RedeemInput, Redemption, RedeemFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.redeem-points',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: RedeemDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: RedeemInput,
  ): Promise<Result<Redemption, RedeemFailure>> {
    return redeemPoints(this.deps, context, input);
  }
}
