import { err, parseId } from '@mondapac/shared-kernel';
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
  readonly accountId: string;
  readonly sellerIds: readonly string[];
}

/**
 * `customers.read-customer-seller-last-orders`: when a customer last had an order confirmed with
 * each of the given sellers (promotions' discounts for a shop's new and returning customers). Rule
 * `system`. Ids and instants: no personal data.
 */
export class ReadCustomerSellerLastOrders extends UseCase<
  Input,
  SellerLastOrders,
  SellerLastOrdersFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'customers.read-customer-seller-last-orders',
    rule: { kind: 'system' },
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
    const account =
      typeof input?.accountId === 'string' ? parseId<'Account'>(input.accountId) : null;
    const sellerIds = askedSellers(input?.sellerIds);
    if (account === null || !account.ok || sellerIds === null) {
      return Promise.resolve(err({ code: 'validation.failed' }));
    }
    return readSellerLastOrders(this.deps, context.market, account.value, sellerIds);
  }
}
