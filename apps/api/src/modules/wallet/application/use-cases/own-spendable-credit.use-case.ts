import { err } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { SpendableCredit, WalletFailure } from '../../contracts/wallet.facade';
import { spendingCustomer } from '../customer-spender';
import { spendableCreditOf } from '../customer-flow';
import type { WalletDependencies } from '../wallet-dependencies';

/**
 * `wallet.own-spendable-credit`: what the calling customer could hold for an order now (marketing
 * 3.1). Rule `own-resources`, customers only and never an acting-as session.
 */
export class OwnSpendableCredit extends UseCase<
  Record<string, never>,
  SpendableCredit | null,
  WalletFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.own-spendable-credit',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: WalletDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext) {
    const customer = spendingCustomer(context);
    if (customer === null) return err({ code: 'access.denied' } as const);
    return spendableCreditOf(this.deps, context, customer);
  }
}
