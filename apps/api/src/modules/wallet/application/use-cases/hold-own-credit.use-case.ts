import { err } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  HoldOwnCreditRequest,
  HoldResult,
  WalletFailure,
} from '../../contracts/wallet.facade';
import { spendingCustomer } from '../customer-spender';
import type { WalletDependencies } from '../wallet-dependencies';
import { placeHold } from '../wallet-flow';

/**
 * `wallet.hold-own-credit`: sets the calling customer's own credit aside for the order they are
 * placing (marketing 3.1). Rule `own-resources`, customers only: the account is the session's,
 * never an input, and an admin acting as the customer cannot spend the customer's credit.
 */
export class HoldOwnCredit extends UseCase<HoldOwnCreditRequest, HoldResult, WalletFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.hold-own-credit',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: WalletDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: HoldOwnCreditRequest) {
    const customer = spendingCustomer(context);
    if (customer === null) return err({ code: 'access.denied' } as const);
    return placeHold(this.deps, context, {
      orderId: input?.orderId,
      amount: input?.amount,
      expiresAt: input?.expiresAt,
      withoutPromo: input?.withoutPromo,
      idempotencyKey: input?.idempotencyKey,
      customerAccountId: customer,
    });
  }
}
