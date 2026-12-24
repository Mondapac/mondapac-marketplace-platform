import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { WALLET_CREDIT_VIEW } from '../../contracts/permissions';
import type { AdminCustomersWithCredit, WalletFailure } from '../../contracts/wallet.facade';
import { customersWithCredit } from '../customer-credits-flow';
import type { WalletDependencies } from '../wallet-dependencies';

type Input = { readonly limit: number };

/**
 * `wallet.admin-customers-with-credit-of`: the customers with credit to spend, for the credit filter of the
 * admin Customers list.
 */
export class AdminCustomersWithCreditOf extends UseCase<
  Input,
  AdminCustomersWithCredit,
  WalletFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.admin-customers-with-credit-of',
    rule: { kind: 'permissions', allOf: [WALLET_CREDIT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: WalletDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<AdminCustomersWithCredit, WalletFailure>> {
    return customersWithCredit(this.deps, context, input.limit);
  }
}
