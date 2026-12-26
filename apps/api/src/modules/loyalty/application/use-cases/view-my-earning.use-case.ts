import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { viewMyEarning, type MyEarning } from '../redeem-flow';
import type { RedeemDependencies, RedeemFailure } from '../redemption-dependencies';

export type { MyEarning };

/** `loyalty.view-my-earning`: the points a purchase would give the buyer. Rule `own-resources` (customers only). */
export class ViewMyEarning extends UseCase<Record<string, never>, MyEarning, RedeemFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.view-my-earning',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: RedeemDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<MyEarning, RedeemFailure>> {
    return viewMyEarning(this.deps, context);
  }
}
