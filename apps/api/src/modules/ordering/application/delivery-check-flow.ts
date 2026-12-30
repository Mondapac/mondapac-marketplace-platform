import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { UnansweredCourierTry } from '../../shipping';
import { DELIVERY_CHECK_REASONS, DeliveryFlagChecked } from '../domain/audit';
import { attentionWhenNotBooked, markDeliveryChecked } from '../domain/order';
import type { SellerOrder } from '../domain/order';
import { refundedInFull } from '../domain/refund';
import { isActingAsSession } from './acting-as';
import type { OrderingDependencies } from './checkout-flow';

// Mark as checked (Fulfilment phase 6): an admin looked at a part whose carrier state or cancel the
// system could not confirm (`carrier-unknown`, `cancel-unknown`) and clears the flag, with a
// reason from a fixed list. With `not-booked` (the courier was asked and holds nothing) shipping also
// forgets that courier's unanswered try and the part becomes `no-carrier`, so another courier can be booked. It
// books and cancels nothing. Needs `ordering.order.delivery-check`;
// audited with the flag it cleared and the reason. Never in an acting-as session.

export type DeliveryCheckDependencies = Pick<
  OrderingDependencies,
  'unitOfWork' | 'orders' | 'refunds' | 'shipping' | 'audit'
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
  | { readonly code: 'ordering.fulfilment-conflict' }
  /** A courier has the part and the delivery still moves: nothing changed. */
  | { readonly code: 'ordering.carrier-delivery-active' }
  /** The courier to ask about is this one, not the one named (or none was): nothing changed. */
  | { readonly code: 'ordering.carrier-try-open'; readonly openTry: UnansweredCourierTry }
  /** Shipping is out of reach: nothing changed. */
  | { readonly code: 'ordering.carrier-unavailable' };

export interface DeliveryCheckView {
  readonly sellerOrderId: string;
  readonly reason: DeliveryCheckReason;
}

export async function markDeliveryFlagChecked(
  deps: DeliveryCheckDependencies,
  context: CallContext,
  input: {
    readonly orderId: unknown;
    readonly sellerOrderId: unknown;
    readonly reason: unknown;
    /** With `not-booked`: the courier the admin asked and when it was tried. */
    readonly attempt?: unknown;
  },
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
  const notBooked = reason === 'not-booked';
  if (notBooked) {
    const forgotten = await forgetUnansweredTry(
      deps,
      context,
      orderId.value,
      sellerOrderId.value,
      input.attempt,
    );
    if (!forgotten.ok) return forgotten;
  }

  return deps.unitOfWork.run<DeliveryCheckView, DeliveryCheckFailure>(market, async () => {
    const found = await flaggedPart(deps, context, orderId.value, sellerOrderId.value);
    if (!found.ok) return found;
    const part = found.value;
    const target = notBooked ? await deps.refunds.findTarget(market, part.id, orderId.value) : null;
    const next = notBooked
      ? attentionWhenNotBooked(part, target !== null && refundedInFull(target, 'not-failed'))
      : null;
    if (next === undefined) return err({ code: 'ordering.fulfilment-conflict' } as const);
    const saved =
      next === null
        ? await deps.orders.clearAttention(market, part.id, part.deliveryAttention)
        : await deps.orders.replaceAttention(market, part.id, part.deliveryAttention, next);
    if (saved === 'stale') return err({ code: 'ordering.fulfilment-conflict' } as const);
    await deps.audit.record(
      context,
      DeliveryFlagChecked.entry(part.id, {
        before: { attention: part.deliveryAttention },
        after: { orderId: orderId.value, reason },
      }),
    );
    return ok({ sellerOrderId: part.id, reason });
  });
}

type FlaggedPart = SellerOrder & {
  readonly deliveryAttention: 'carrier-unknown' | 'cancel-unknown';
};

/** The part with a flag an admin can check. Call it inside a unit. */
async function flaggedPart(
  deps: DeliveryCheckDependencies,
  context: CallContext,
  orderId: Id<'Order'>,
  sellerOrderId: Id<'SellerOrder'>,
): Promise<Result<FlaggedPart, DeliveryCheckFailure>> {
  const order = await deps.orders.findById(context.market, orderId);
  if (order === null) return err({ code: 'ordering.order-not-found' });
  const part = order.sellerOrders.find((seller) => seller.id === sellerOrderId);
  if (part === undefined) return err({ code: 'ordering.seller-order-not-found' });
  if (markDeliveryChecked(part) === null) return err({ code: 'ordering.fulfilment-conflict' });
  return ok(part as FlaggedPart);
}

/**
 * Shipping forgets the try before the flag changes: when the flag cannot be written afterwards it
 * still says `carrier-unknown`, and the admin does the same again.
 */
async function forgetUnansweredTry(
  deps: DeliveryCheckDependencies,
  context: CallContext,
  orderId: Id<'Order'>,
  sellerOrderId: Id<'SellerOrder'>,
  attempt: unknown,
): Promise<Result<void, DeliveryCheckFailure>> {
  const found = await deps.unitOfWork.run(
    context.market,
    () => flaggedPart(deps, context, orderId, sellerOrderId),
    { readOnly: true },
  );
  if (!found.ok) return found;
  if (found.value.deliveryAttention !== 'carrier-unknown') {
    return err({ code: 'validation.failed', fields: [{ path: 'reason', code: 'enum' }] });
  }
  const cleared = await deps.shipping.clearCarrierAttempt(context, sellerOrderId, attempt);
  if (cleared.ok) return ok(undefined);
  switch (cleared.error.code) {
    case 'access.denied':
      return err({ code: 'access.denied' });
    case 'shipping.rebook-not-allowed':
      return err({ code: 'ordering.carrier-delivery-active' });
    case 'shipping.carrier-attempt-open':
      return err({ code: 'ordering.carrier-try-open', openTry: cleared.error.openTry });
    case 'validation.failed':
      return err({ code: 'validation.failed', fields: [{ path: 'attempt', code: 'format' }] });
    default:
      return err({ code: 'ordering.carrier-unavailable' });
  }
}
