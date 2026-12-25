import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { SellerCustomerDependencies } from '../seller-customers-flow';
import {
  askedSellers,
  readSellerLastOrders,
  type SellerLastOrders,
  type SellerLastOrdersFailure,
} from '../seller-last-orders-flow';

interface Input {
  readonly sellerIds: readonly string[];
}

/**
 * `customers.read-own-seller-last-orders`: the signed-in customer's own last confirmed order with
 * each of the given sellers (rule `own-resources`; a customer session only). The same answer as
 * `customers.read-customer-seller-last-orders`: promotions asks it at the buyer's checkout.
 */
export class ReadOwnSellerLastOrders extends UseCase<
  Input,
  SellerLastOrders,
  SellerLastOrdersFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'customers.read-own-seller-last-orders',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerCustomerDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<SellerLastOrders, SellerLastOrdersFailure>> {
    const { actor } = context;
    const sellerIds = askedSellers(input?.sellerIds);
    if (actor.kind !== 'authenticated' || actor.population !== 'customer' || sellerIds === null) {
      return Promise.resolve(err({ code: 'validation.failed' }));
    }
    return readSellerLastOrders(this.deps, context.market, actor.accountId, sellerIds);
  }
}
