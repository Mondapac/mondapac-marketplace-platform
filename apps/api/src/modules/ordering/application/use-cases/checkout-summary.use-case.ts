import { err } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  OrderingDependencies,
  StartCheckoutFailure,
  StartCheckoutInput,
} from '../checkout-flow';
import { summariseCheckout, type CheckoutSummary } from '../checkout-summary-flow';
import { customerAccountId } from '../customer-caller';

/** What became of the typed code, for the answer of the route. */
export type { CodeAnswer } from '../checkout-flow';
export type { CheckoutCredit } from '../checkout-credit-flow';

/**
 * What the signed-in customer's cart would cost if they paid now (BUG-054): the same pricing as
 * Pay (delivery, discounts, tax), with nothing reserved, stored or charged.
 */
export class CheckoutSummaryOf extends UseCase<
  StartCheckoutInput,
  CheckoutSummary,
  StartCheckoutFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.checkout-summary',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderingDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: StartCheckoutInput) {
    const accountId = customerAccountId(context);
    if (accountId === null) return err({ code: 'access.denied' } as const);
    return summariseCheckout(this.deps, context, accountId, input);
  }
}
