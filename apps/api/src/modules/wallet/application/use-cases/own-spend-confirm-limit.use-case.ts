import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Money, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { WalletFailure } from '../../contracts/wallet.facade';
import { spendingCustomer } from '../customer-spender';
import type { WalletDependencies } from '../wallet-dependencies';

/**
 * `wallet.own-spend-confirm-limit`: above how much credit within 24 hours a spend needs a recent
 * confirmation of the buyer (marketing 3.1e). Rule `own-resources`, customers only and never an
 * acting-as session.
 */
export class OwnSpendConfirmLimit extends UseCase<Record<string, never>, Money, WalletFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.own-spend-confirm-limit',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: WalletDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<Money, WalletFailure>> {
    if (spendingCustomer(context) === null) return err({ code: 'access.denied' });
    const { market } = context;
    const policy = this.deps.policy.settings(market);
    if (policy === null) return err({ code: 'wallet.unavailable' });
    return this.deps.unitOfWork.run<Money, WalletFailure>(
      market,
      async () => {
        const limits = await this.deps.limits.inForceAt(market, this.deps.clock.now());
        return ok({ amount: limits.spendConfirmAboveMinor, currency: policy.currency });
      },
      { readOnly: true },
    );
  }
}
