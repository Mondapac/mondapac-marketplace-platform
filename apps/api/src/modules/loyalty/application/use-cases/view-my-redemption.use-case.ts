import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { Redemption } from '../../domain/redemption';
import { viewMyRedemption } from '../redeem-flow';
import type { RedeemDependencies, RedeemFailure } from '../redemption-dependencies';

type Input = { readonly redemptionId?: unknown };

/** `loyalty.view-my-redemption`: how a buyer's own redemption went. Rule `own-resources` (customers only). */
export class ViewMyRedemption extends UseCase<Input, Redemption, RedeemFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.view-my-redemption',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: RedeemDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input): Promise<Result<Redemption, RedeemFailure>> {
    return viewMyRedemption(this.deps, context, input);
  }
}
