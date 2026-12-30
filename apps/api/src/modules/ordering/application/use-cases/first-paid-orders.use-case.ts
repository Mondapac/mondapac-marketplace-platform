import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { OrderingDependencies } from '../checkout-flow';

/** The most sellers one call answers. */
export const FIRST_PAID_MAX_SELLERS = 100;

export type FirstPaidOrdersFailure = AccessDenied | { readonly code: 'validation.failed' };

/**
 * `ordering.first-paid-orders` (lawyer's answer 8): when the first paid order of each seller that was not
 * cancelled was paid, for the job of `sellers` that counts the days without a payout account. Rule
 * `system`. One instant a seller: no order, customer or amount; a seller without one is absent.
 */
export class FirstPaidOrders extends UseCase<
  { readonly sellerIds: readonly Id<'Seller'>[] },
  ReadonlyMap<string, Temporal.Instant>,
  FirstPaidOrdersFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.first-paid-orders',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderingDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { sellerIds }: { readonly sellerIds: readonly Id<'Seller'>[] },
  ): Promise<Result<ReadonlyMap<string, Temporal.Instant>, FirstPaidOrdersFailure>> {
    if (sellerIds.length > FIRST_PAID_MAX_SELLERS || sellerIds.some((id) => !parseId(id).ok)) {
      return err({ code: 'validation.failed' });
    }
    return this.deps.unitOfWork.run<ReadonlyMap<string, Temporal.Instant>, FirstPaidOrdersFailure>(
      context.market,
      async () => ok(await this.deps.orders.firstPaidAt(context.market, sellerIds)),
      { readOnly: true },
    );
  }
}
