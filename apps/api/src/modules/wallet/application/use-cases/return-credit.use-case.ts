import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  ReturnCreditRequest,
  ReturnCreditResult,
  WalletFailure,
} from '../../contracts/wallet.facade';
import { returnCredit } from '../return-flow';
import type { WalletDependencies } from '../wallet-dependencies';

/** `wallet.return-credit`: Gives back credit an order spent, into the same lots. Rule `system`. */
export class ReturnCredit extends UseCase<ReturnCreditRequest, ReturnCreditResult, WalletFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.return-credit',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: WalletDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: ReturnCreditRequest) {
    return returnCredit(this.deps, context, input);
  }
}
