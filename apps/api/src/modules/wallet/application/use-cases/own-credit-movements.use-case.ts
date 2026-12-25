import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  CreditMovement,
  CreditMovementsPage,
  WalletFailure,
} from '../../contracts/wallet.facade';
import { ownCreditMovements, type OwnCreditDependencies } from '../own-credit-flow';

/**
 * `wallet.own-credit-movements`: what came to the calling customer's credit and what left it, for the
 * history of the Rewards page. Rule `own-resources`, customers only and never an acting-as session.
 */
export class OwnCreditMovements extends UseCase<
  CreditMovementsPage,
  readonly CreditMovement[],
  WalletFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.own-credit-movements',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OwnCreditDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, page: CreditMovementsPage) {
    return ownCreditMovements(this.deps, context, page);
  }
}
