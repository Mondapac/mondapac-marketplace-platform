import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { DELIVERY_CHECK_REASONS, DeliveryFlagChecked } from '../domain/audit';
import { markDeliveryChecked } from '../domain/order';
import { isActingAsSession } from './acting-as';
import type { OrderingDependencies } from './checkout-flow';

// Mark as checked (Fulfilment phase 6): an admin looked at a part whose carrier state or cancel the
// system could not confirm (`carrier-unknown`, `cancel-unknown`) and clears the flag, with a
// reason from a fixed list. It books and cancels nothing. Needs `ordering.order.delivery-check`;
// audited with the flag it cleared and the reason. Never in an acting-as session.

export type DeliveryCheckDependencies = Pick<
  OrderingDependencies,
  'unitOfWork' | 'orders' | 'audit'
>;

export type DeliveryCheckReason = (typeof DELIVERY_CHECK_REASONS)[number];

export type DeliveryCheckFailure =
  | { readonly code: 'access.denied' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    }
  | { readonly code: 'ordering.order-not-found' }
  | { readonly code: 'ordering.seller-order-not-found' }
  /** The part has no flag an admin can check (none, another reason, or cleared meanwhile). */
  | { readonly code: 'ordering.fulfilment-conflict' };

export interface DeliveryCheckView {
  readonly sellerOrderId: string;
  readonly reason: DeliveryCheckReason;
}

export async function markDeliveryFlagChecked(
  deps: DeliveryCheckDependencies,
  context: CallContext,
  input: { readonly orderId: unknown; readonly sellerOrderId: unknown; readonly reason: unknown },
): Promise<Result<DeliveryCheckView, DeliveryCheckFailure>> {
  const actor = context.actor;
  if (actor.kind !== 'authenticated' || actor.population !== 'admin' || isActingAsSession(actor)) {
    return err({ code: 'access.denied' });
  }
  const orderId = typeof input?.orderId === 'string' ? parseId<'Order'>(input.orderId) : null;
  const sellerOrderId =
    typeof input?.sellerOrderId === 'string' ? parseId<'SellerOrder'>(input.sellerOrderId) : null;
  const reason = DELIVERY_CHECK_REASONS.find((candidate) => candidate === input?.reason) ?? null;
  const fields: { path: string; code: string }[] = [];
  if (orderId === null || !orderId.ok) fields.push({ path: 'orderId', code: 'format' });
  if (sellerOrderId === null || !sellerOrderId.ok) {
    fields.push({ path: 'sellerOrderId', code: 'format' });
  }
  if (reason === null) fields.push({ path: 'reason', code: 'enum' });
  if (
    fields.length > 0 ||
    orderId === null ||
    !orderId.ok ||
    sellerOrderId === null ||
    !sellerOrderId.ok ||
    reason === null
  ) {
    return err({ code: 'validation.failed', fields });
  }
  const { market } = context;

  return deps.unitOfWork.run<DeliveryCheckView, DeliveryCheckFailure>(market, async () => {
    const order = await deps.orders.findById(market, orderId.value);
    if (order === null) return err({ code: 'ordering.order-not-found' } as const);
    const part = order.sellerOrders.find((seller) => seller.id === sellerOrderId.value);
    if (part === undefined) return err({ code: 'ordering.seller-order-not-found' } as const);
    const cleared = markDeliveryChecked(part);
    if (cleared === null || part.deliveryAttention === null) {
      return err({ code: 'ordering.fulfilment-conflict' } as const);
    }
    const saved = await deps.orders.clearAttention(market, part.id, part.deliveryAttention);
    if (saved === 'stale') return err({ code: 'ordering.fulfilment-conflict' } as const);
    await deps.audit.record(
      context,
      DeliveryFlagChecked.entry(part.id, {
        before: { attention: part.deliveryAttention as 'carrier-unknown' | 'cancel-unknown' },
        after: { orderId: orderId.value, reason },
      }),
    );
    return ok({ sellerOrderId: part.id, reason });
  });
}
