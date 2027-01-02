import { Logger } from '@nestjs/common';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { DeliveryDelayView } from '../domain/delivery-delay';
import type { SellerOrder } from '../domain/order';
import type { OrderingDependencies } from './checkout-flow';

const logger = new Logger('OrderingDeliveryDelays');

/** Whether a courier may still bring this part: accepted, not collected by the buyer, not over. */
const onItsWay = (part: SellerOrder): boolean =>
  part.deliveryMethod !== 'pickup' &&
  part.acceptedAt !== null &&
  part.cancelledAt === null &&
  part.fulfilment !== 'delivered';

/**
 * The parts of one order that their courier will bring late, asked of shipping under the caller's
 * own context (the buyer, or the seller of the parts), after the read unit. A failure is no delay
 * shown, never an error: the page works without it.
 */
export async function deliveryDelaysOf(
  deps: Pick<OrderingDependencies, 'shipping'>,
  context: CallContext,
  orderId: Id<'Order'>,
  parts: readonly SellerOrder[],
): Promise<ReadonlyMap<string, DeliveryDelayView>> {
  const asked = parts.filter(onItsWay);
  if (asked.length === 0) return new Map();
  let code: string;
  try {
    const found = await deps.shipping.deliveryDelays(
      context,
      orderId,
      asked.map((part) => part.id),
    );
    if (found.ok) return found.value;
    code = found.error.code;
  } catch (error) {
    code = error instanceof Error ? error.name : 'unknown';
  }
  logger.warn({
    msg: 'ordering.delivery-delays-unavailable',
    code,
    orderId,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  return new Map();
}
