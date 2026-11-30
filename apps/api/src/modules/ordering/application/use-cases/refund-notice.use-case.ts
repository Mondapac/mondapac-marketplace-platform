import { err, money, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { adminCancelledAt } from '../../domain/order';
import { formatOrderReference } from '../../domain/order-reference';
import type { RefundNotice, RefundNoticeFailure } from '../../contracts';
import type { OrderingDependencies } from '../checkout-flow';

interface RefundNoticeInput {
  readonly orderId: string;
  readonly refundId: string;
}

/**
 * `refund-notice`: the succeeded refund behind `ordering.refund-succeeded.v1`, for the customer's
 * refund email (order detail decision 6: the customer is told when units were unavailable). Rule
 * `system`; `notifications` calls it through the ordering facade. It answers ids, the reason code,
 * the amount and the unit count; no name, address, email or Stripe id. Only a refund of that
 * order that Stripe confirmed answers.
 */
export class RefundNoticeQuery extends UseCase<
  RefundNoticeInput,
  RefundNotice,
  RefundNoticeFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.refund-notice',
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
    input: RefundNoticeInput,
  ): Promise<Result<RefundNotice, RefundNoticeFailure>> {
    const orderId = typeof input?.orderId === 'string' ? parseId<'Order'>(input.orderId) : null;
    const refundId = typeof input?.refundId === 'string' ? parseId<'Refund'>(input.refundId) : null;
    if (orderId === null || !orderId.ok || refundId === null || !refundId.ok) {
      return err({ code: 'validation.failed' });
    }
    return this.deps.unitOfWork.run<RefundNotice, RefundNoticeFailure>(
      context.market,
      async () => {
        const refund = await this.deps.refunds.findById(context.market, refundId.value);
        const order = await this.deps.orders.findById(context.market, orderId.value);
        if (
          refund === null ||
          order === null ||
          refund.orderId !== order.id ||
          refund.state !== 'succeeded'
        ) {
          return err({ code: 'ordering.refund-not-found' } as const);
        }
        // Units the order holds and units Stripe has given back (this refund included).
        const total = order.lines.reduce((sum, line) => sum + line.quantity, 0);
        const all = await this.deps.refunds.listForOrder(context.market, order.id);
        const succeeded = all.filter((entry) => entry.refund.state === 'succeeded');
        const refundedUnits = succeeded.reduce(
          (sum, entry) => sum + entry.refund.lines.reduce((n, line) => n + line.quantity, 0),
          0,
        );
        const settledKey = (r: { settledAt: Temporal.Instant | null; id: string }) =>
          `${r.settledAt === null ? '' : r.settledAt.toString()}|${r.id}`;
        const lastKey = succeeded
          .map((e) => settledKey(e.refund))
          .sort()
          .at(-1);
        const refundedGross = succeeded.reduce((sum, entry) => sum + entry.refund.gross, 0n);
        return ok({
          orderId: order.id,
          reference: formatOrderReference(order.reference),
          accountId: order.accountId,
          refundId: refund.id,
          reason: refund.reason,
          requestedBy: refund.actor.population,
          amount: money(refund.gross, refund.currency),
          units: refund.lines.reduce((sum, line) => sum + line.quantity, 0),
          orderFullyRefunded: total > 0 && refundedUnits >= total,
          isLastSettled: lastKey === settledKey(refund),
          cancelledByAdmin: adminCancelledAt(order) !== null,
          refundedTotal: money(refundedGross, refund.currency),
        });
      },
      { readOnly: true },
    );
  }
}
