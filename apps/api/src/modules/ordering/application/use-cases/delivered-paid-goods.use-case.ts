import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  MAX_DELIVERED_PAID_GOODS,
  type DeliveredPaidGoodsFailure,
  type DeliveredPaidGoodsPage,
  type DeliveredPaidGoodsRequest,
} from '../../contracts/ordering.facade';
import type { OrderingDependencies } from '../checkout-flow';

/**
 * `ordering.delivered-paid-goods`: a page of the Market's delivered seller orders by delivery time,
 * with what the buyer paid for the goods and the refunds that gave some of it back, for the nightly
 * compare of the buyer club's counted orders (memberships PR 1.1). Rule `system`. The same amounts
 * as `ordering.delivered-seller-order-facts`. Ids, amounts and instants only.
 */
export class DeliveredPaidGoodsQuery extends UseCase<
  DeliveredPaidGoodsRequest,
  DeliveredPaidGoodsPage,
  DeliveredPaidGoodsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.delivered-paid-goods',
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
    input: DeliveredPaidGoodsRequest,
  ): Promise<Result<DeliveredPaidGoodsPage, DeliveredPaidGoodsFailure>> {
    const { from, to, after, limit } = input;
    if (
      !(from instanceof Temporal.Instant) ||
      !(to instanceof Temporal.Instant) ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > MAX_DELIVERED_PAID_GOODS ||
      (after !== null &&
        (!(after.deliveredAt instanceof Temporal.Instant) || !parseId(after.sellerOrderId).ok))
    ) {
      return err({ code: 'validation.failed' });
    }
    return this.deps.unitOfWork.run<DeliveredPaidGoodsPage, DeliveredPaidGoodsFailure>(
      context.market,
      async () => {
        const items = await this.deps.orders.deliveredPaidGoods(context.market, {
          from,
          to,
          after,
          limit,
        });
        const last = items.at(-1);
        return ok({
          items,
          next:
            last === undefined || items.length < limit
              ? null
              : { deliveredAt: last.deliveredAt, sellerOrderId: last.sellerOrderId },
        });
      },
      { readOnly: true },
    );
  }
}
