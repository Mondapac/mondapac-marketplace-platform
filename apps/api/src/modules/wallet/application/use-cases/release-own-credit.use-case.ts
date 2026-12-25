import { err } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  SettleOwnHoldRequest,
  HoldResult,
  WalletFailure,
} from '../../contracts/wallet.facade';
import { spendingCustomer } from '../customer-spender';
import type { WalletDependencies } from '../wallet-dependencies';
import { releaseHold } from '../wallet-flow';

/**
 * `wallet.release-own-credit`: gives the calling customer the credit back that their own unpaid order
 * holds, when checkout itself gave the order up (marketing 3.1). Rule `own-resources`, as
 * `wallet.hold-own-credit`; ordering calls it only once the order is cancelled.
 */
export class ReleaseOwnCredit extends UseCase<SettleOwnHoldRequest, HoldResult, WalletFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.release-own-credit',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: WalletDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: SettleOwnHoldRequest) {
    const customer = spendingCustomer(context);
    if (customer === null) return err({ code: 'access.denied' } as const);
    return releaseHold(this.deps, context, {
      orderId: input?.orderId,
      idempotencyKey: input?.idempotencyKey,
      customerAccountId: customer,
    });
  }
}
