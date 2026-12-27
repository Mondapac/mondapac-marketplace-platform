import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  Purchase,
  PurchaseFailure,
  PurchasePart,
} from '../../contracts/ordering-purchases.facade';
import { paidGoodsOf, paidGoodsRefundsOf } from '../../domain/paid-goods';
import type { OrderingDependencies } from '../checkout-flow';

/**
 * `ordering.purchase`: what the buyer paid in one paid order and what came back, by seller, for the
 * points of a purchase (marketing PR 6.1). Rule `system`. An order that is not paid is
 * `ordering.facts-unavailable`.
 */
export class PurchaseQuery extends UseCase<
  { readonly orderId: string },
  Purchase,
  PurchaseFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.purchase',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderingDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    { market }: CallContext,
    input: { readonly orderId: string },
  ): Promise<Result<Purchase, PurchaseFailure>> {
    const orderId = typeof input?.orderId === 'string' ? parseId<'Order'>(input.orderId) : null;
    if (orderId === null || !orderId.ok) return err({ code: 'validation.failed' });
    return this.deps.unitOfWork.run<Purchase, PurchaseFailure>(
      market,
      async () => {
        const order = await this.deps.orders.findById(market, orderId.value);
        if (order === null) return err({ code: 'ordering.order-not-found' });
        if (order.status !== 'confirmed') return err({ code: 'ordering.facts-unavailable' });
        const parts: PurchasePart[] = [];
        for (const { id, sellerId, total, credit } of order.sellerOrders) {
          const refunds = await this.deps.refunds.listOfSellerOrder(market, id, sellerId);
          const lines = order.lines.filter((line) => line.sellerOrderId === id);
          const refundedLines = refunds
            .filter((refund) => refund.state === 'succeeded')
            .flatMap((refund) => refund.lines);
          parts.push({
            sellerOrderId: id,
            sellerId,
            goods: paidGoodsOf(lines),
            total,
            credit: credit ?? 0n,
            refundedGoods: paidGoodsRefundsOf(refunds).reduce(
              (sum, { amount }) => sum + amount,
              0n,
            ),
            refundPending: refunds.some((refund) => refund.state === 'pending'),
            lines: lines.map((line) => ({
              offerId: line.offerId,
              goods: paidGoodsOf([line]),
              refundedGoods: refundedLines
                .filter(({ orderLineId }) => orderLineId === line.id)
                .reduce((sum, { gross }) => sum + gross, 0n),
            })),
          });
        }
        return ok({
          orderId: order.id,
          accountId: order.accountId,
          currency: order.total.currency,
          placedAt: order.createdAt,
          parts,
        });
      },
      { readOnly: true },
    );
  }
}
