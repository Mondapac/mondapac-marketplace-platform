import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { isPlatformAdminActor } from '../../../platform/authz';
import type {
  DisputedOrderBuyer,
  DisputedOrderFacts,
  DisputedOrderFailure,
  DisputedOrderPart,
  DisputedOrderReceipt,
} from '../contracts/ordering-dispute-evidence.facade';
import type { LabelledAdminOrderView, LabelledSellerOrderView } from '../domain/order-views';
import type { OrderingDependencies } from './checkout-flow';
import { openShipTo, viewAnyOrder } from './read-flow';
import { refundsOfOrder } from './refund-flow';

// One disputed order for the dispute page and its evidence pack (accounting PR 3.1). Every answer
// names its fields one by one: a field added to the order later does not reach the pack by itself.

type Input = { readonly orderId: unknown };

const partOf = (part: LabelledSellerOrderView): DisputedOrderPart => ({
  sellerOrderId: part.sellerOrderId,
  reference: part.reference,
  sellerId: part.sellerId,
  storeName: part.storeName,
  deliveryMethod: part.deliveryMethod,
  carrier: part.carrier,
  trackingRef: part.trackingRef,
  shippedAt: part.shippedAt,
  deliveredAt: part.deliveredAt,
  cancelledAt: part.cancelledAt,
});

async function read(
  deps: OrderingDependencies,
  context: CallContext,
  input: Input,
): Promise<Result<LabelledAdminOrderView, DisputedOrderFailure>> {
  if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
  const order = await viewAnyOrder(deps, context, input);
  if (order.ok) return order;
  return err({
    code:
      order.error.code === 'ordering.order-not-found'
        ? 'ordering.order-not-found'
        : 'validation.failed',
  });
}

export async function disputedOrderFacts(
  deps: OrderingDependencies,
  context: CallContext,
  input: Input,
): Promise<Result<DisputedOrderFacts, DisputedOrderFailure>> {
  const order = await read(deps, context, input);
  if (!order.ok) return order;
  const { orderId, reference, accountId, confirmedAt, sellerOrders } = order.value;
  return ok({
    orderId,
    reference,
    accountId,
    paidAt: confirmedAt,
    parts: sellerOrders.map(partOf),
  });
}

export async function disputedOrderReceipt(
  deps: OrderingDependencies,
  context: CallContext,
  input: Input,
): Promise<Result<DisputedOrderReceipt, DisputedOrderFailure>> {
  const order = await read(deps, context, input);
  if (!order.ok) return order;
  const o = order.value;
  const refunds = await refundsOfOrder(deps, context, o.orderId);
  return ok({
    orderId: o.orderId,
    reference: o.reference,
    placedAt: o.createdAt,
    paidAt: o.confirmedAt,
    total: o.total,
    tax: o.tax,
    storeCredit: o.storeCredit,
    cardAmount: o.cardAmount,
    parts: o.sellerOrders.map((part) => ({
      ...partOf(part),
      lines: part.lines.map((line) => ({
        productName: line.productName,
        variantLabel: line.variantLabel,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        discount: line.discount,
        amount: line.lineAmount,
        tax: line.tax,
      })),
      shipping: part.shipping,
      shippingDiscount: part.shippingDiscount,
      tax: part.tax,
      total: part.total,
    })),
    // Only money that went back is evidence; a refund under way or failed is not.
    refunds: refunds
      .filter((refund) => refund.state === 'succeeded')
      .map(({ sellerOrderId, amount, storeCredit, settledAt }) => ({
        sellerOrderId,
        amount,
        storeCredit,
        settledAt,
      })),
  });
}

export async function disputedOrderBuyer(
  deps: OrderingDependencies,
  context: CallContext,
  input: Input,
): Promise<Result<DisputedOrderBuyer, DisputedOrderFailure>> {
  const order = await read(deps, context, input);
  if (!order.ok) return order;
  const { orderId, accountId, customer } = order.value;
  const sealed = await deps.unitOfWork.run<string | null, DisputedOrderFailure>(
    context.market,
    async () => ok((await deps.orders.findById(context.market, orderId))?.shipToSealed ?? null),
    { readOnly: true },
  );
  if (!sealed.ok) return sealed;
  const shipTo = await openShipTo(deps, context, accountId, sealed.value);
  return ok({
    accountId,
    displayName: customer?.displayName ?? null,
    email: customer?.email ?? null,
    address:
      shipTo === null
        ? null
        : {
            recipient: `${shipTo.recipientFirstName} ${shipTo.recipientLastName}`.trim(),
            line1: shipTo.line1,
            line2: shipTo.line2,
            suburb: shipTo.suburb,
            region: shipTo.region,
            postcode: shipTo.postcode,
            countryCode: shipTo.countryCode,
          },
  });
}
