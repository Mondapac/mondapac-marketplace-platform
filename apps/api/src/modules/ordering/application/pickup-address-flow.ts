import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { OrderState, SellerOrder } from '../domain/order';
import type { OwnPickupAddressView } from '../domain/order-views';
import type { OrderRepository } from './ports/order.repository';
import type { PickupAddresses } from './ports/pickup-addresses';
import { parseOrderId, type ReadFailure } from './read-flow';

// Where the buyer collects each pickup part (seller panel upgrade 0.2, owner decision
// 2026-12-24): the shop's street address, from payment until the part is collected.

export interface PickupAddressDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly orders: Pick<OrderRepository, 'findOwn' | 'partFactsOf'>;
  readonly pickupAddresses: PickupAddresses;
}

/**
 * Whether the buyer still has this part to collect: a pickup of a paid order that is not
 * collected, not cancelled and not refunded in full. Only then is the shop's address shown.
 */
export const stillToCollect = (
  order: Pick<OrderState, 'status' | 'paymentState'>,
  part: Pick<SellerOrder, 'deliveryMethod' | 'fulfilment' | 'cancelledAt'>,
  refundedInFull: boolean,
): boolean =>
  order.status === 'confirmed' &&
  order.paymentState === 'captured' &&
  part.deliveryMethod === 'pickup' &&
  part.fulfilment === 'to-ship' &&
  part.cancelledAt === null &&
  !refundedInFull;

/**
 * The pickup addresses of the customer's own order: one entry per part still to collect, `lines`
 * null when its address cannot be read now; no entry for any other part. Unknown and foreign
 * orders are one answer, and no address is asked for before the order is found to be the
 * customer's.
 */
export async function viewOwnPickupAddresses(
  deps: PickupAddressDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
  input: { readonly orderId: unknown },
): Promise<Result<readonly OwnPickupAddressView[], ReadFailure>> {
  const orderId = parseOrderId(input?.orderId);
  if (!orderId.ok) return orderId;
  const read = await deps.unitOfWork.run<readonly SellerOrder[], ReadFailure>(
    context.market,
    async () => {
      const order = await deps.orders.findOwn(context.market, orderId.value, accountId);
      if (order === null) return err({ code: 'ordering.order-not-found' } as const);
      const facts = await deps.orders.partFactsOf(context.market, [order.id]);
      return ok(
        // A part without its facts is treated as refunded (fail closed).
        order.sellerOrders.filter((part) =>
          stillToCollect(order, part, facts.get(part.id)?.refundedInFull ?? true),
        ),
      );
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  // After the unit: each read opens units of its own and writes its audit row.
  return ok(
    await Promise.all(
      read.value.map(async ({ id, sellerId }) => ({
        sellerId,
        lines: await deps.pickupAddresses.linesOf(context, { sellerId, sellerOrderId: id }),
      })),
    ),
  );
}
