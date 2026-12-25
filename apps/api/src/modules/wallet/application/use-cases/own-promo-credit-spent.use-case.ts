import type { CallContext, Money, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { WalletFailure } from '../../contracts/wallet.facade';
import { ownPromoCreditSpent, type OwnCreditDependencies } from '../own-credit-flow';

type Input = { readonly from: Temporal.Instant; readonly to: Temporal.Instant };

/**
 * `wallet.own-promo-credit-spent`: the promo credit the calling customer's orders took in a window,
 * for what they saved. Rule `own-resources`, customers only and never an acting-as session.
 */
export class OwnPromoCreditSpent extends UseCase<Input, Money, WalletFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.own-promo-credit-spent',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OwnCreditDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, window: Input) {
    return ownPromoCreditSpent(this.deps, context, window);
  }
}
