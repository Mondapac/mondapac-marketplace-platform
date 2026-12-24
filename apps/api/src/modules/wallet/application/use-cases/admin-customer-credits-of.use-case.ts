import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { WALLET_CREDIT_VIEW } from '../../contracts/permissions';
import type { AdminCustomerCredits, WalletFailure } from '../../contracts/wallet.facade';
import { customerCredits } from '../customer-credits-flow';
import type { WalletDependencies } from '../wallet-dependencies';

type Input = { readonly customerAccountIds: readonly Id<'Account'>[] };

/**
 * `wallet.admin-customer-credits-of`: what each of these customers can spend, for the admin Customers list
 * and its export.
 */
export class AdminCustomerCreditsOf extends UseCase<Input, AdminCustomerCredits, WalletFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.admin-customer-credits-of',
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
  ): Promise<Result<AdminCustomerCredits, WalletFailure>> {
    return customerCredits(this.deps, context, input.customerAccountIds);
  }
}
