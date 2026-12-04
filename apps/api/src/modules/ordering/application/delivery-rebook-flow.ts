import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { StepUpProofConsumer, StepUpRefusal } from '../../../platform/authz';
import { ORDERING_DELIVERY_REBOOK_STEP_UP } from '../contracts/step-up';
import { DeliveryRebooked, type DELIVERY_REBOOK_OUTCOMES } from '../domain/audit';
import type { DeliveryAttention } from '../domain/delivery-method';
import type { OrderState, SellerOrder } from '../domain/order';
import { refundedInFull } from '../domain/refund';
import { isActingAsSession } from './acting-as';
import { carrierRequestOf } from './carrier-flow';
import type { OrderingDependencies } from './checkout-flow';
import { openShipTo } from './read-flow';

// Rebook another courier (Fulfilment phase 6). An admin books another fleet for a part whose delivery
// failed (`carrier-exception`), was cancelled (`carrier-cancelled`) or found no fleet
// (`no-carrier`). Ordering commands, shipping executes: shipping closes the old booking first,
// never offers a fleet that already held one, and the platform absorbs what the new fleet costs
// above what the buyer paid, so the buyer is never charged more. Needs the protected key
// `ordering.order.delivery-rebook` and a fresh two-step code spent in the first unit.

const logger = new Logger('OrderingDeliveryRebook');

export type DeliveryRebookDependencies = Pick<
  OrderingDependencies,
  'unitOfWork' | 'orders' | 'refunds' | 'shipTo' | 'shipping' | 'audit' | 'clock'
> & {
  /** Spends the admin's fresh two-step proof in the unit of the change. */
  readonly stepUp: StepUpProofConsumer;
};

export type DeliveryRebookFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    }
  | { readonly code: 'ordering.order-not-found' }
  | { readonly code: 'ordering.seller-order-not-found' }
  /** No flag an admin can rebook on this part, the part is closed, or its delivery still moves. */
  | { readonly code: 'ordering.fulfilment-conflict' }
  /** Shipping or the fleet is out of reach: nothing changed. */
  | { readonly code: 'ordering.carrier-unavailable' }
  | { readonly code: 'second-factor.required'; readonly actionKey: string }
  | { readonly code: 'second-factor.enrolment-required'; readonly actionKey: string };

export type DeliveryRebookOutcome = (typeof DELIVERY_REBOOK_OUTCOMES)[number];

export interface DeliveryRebookView {
  readonly sellerOrderId: string;
  /** `booked`: another courier has it. `no-carrier`: no other fleet could take it. `unknown`: the fleet did not say; check it. */
  readonly outcome: DeliveryRebookOutcome;
}

/** The flags an admin can rebook from. */
export const REBOOKABLE_ATTENTIONS = [
  'no-carrier',
  'carrier-exception',
  'carrier-cancelled',
] as const;
type Rebookable = (typeof REBOOKABLE_ATTENTIONS)[number];
const rebookable = (attention: DeliveryAttention | null): attention is Rebookable =>
  attention !== null && (REBOOKABLE_ATTENTIONS as readonly string[]).includes(attention);

function stepUpFailure(refusal: StepUpRefusal): DeliveryRebookFailure {
  if (
    refusal.code === 'second-factor.required' ||
    refusal.code === 'second-factor.enrolment-required'
  ) {
    return { code: refusal.code, actionKey: refusal.actionKey };
  }
  return { code: refusal.code === 'access.unavailable' ? 'access.unavailable' : 'access.denied' };
}

const canRebook = (order: OrderState, part: SellerOrder): boolean =>
  order.status === 'confirmed' &&
  part.cancelledAt === null &&
  part.deliveryMethod !== 'pickup' &&
  (part.fulfilment === 'to-ship' || part.fulfilment === 'shipped') &&
  rebookable(part.deliveryAttention);

export async function rebookDelivery(
  deps: DeliveryRebookDependencies,
  context: CallContext,
  input: { readonly orderId: unknown; readonly sellerOrderId: unknown },
): Promise<Result<DeliveryRebookView, DeliveryRebookFailure>> {
  const actor = context.actor;
  if (actor.kind !== 'authenticated' || actor.population !== 'admin' || isActingAsSession(actor)) {
    return err({ code: 'access.denied' });
  }
  const orderId = typeof input?.orderId === 'string' ? parseId<'Order'>(input.orderId) : null;
  const sellerOrderId =
    typeof input?.sellerOrderId === 'string' ? parseId<'SellerOrder'>(input.sellerOrderId) : null;
  const fields: { path: string; code: string }[] = [];
  if (orderId === null || !orderId.ok) fields.push({ path: 'orderId', code: 'format' });
  if (sellerOrderId === null || !sellerOrderId.ok) {
    fields.push({ path: 'sellerOrderId', code: 'format' });
  }
  if (
    fields.length > 0 ||
    orderId === null ||
    !orderId.ok ||
    sellerOrderId === null ||
    !sellerOrderId.ok
  ) {
    return err({ code: 'validation.failed', fields });
  }
  const { market } = context;

  // First unit: look at the part, then spend the admin's proof. A refused proof books nothing; a
  // failure after this point costs the proof (fail closed).
  const first = await deps.unitOfWork.run<
    {
      order: OrderState;
      part: SellerOrder;
      attention: Rebookable;
      proof: { sessionId: Id<'Session'>; verifiedAt: Temporal.Instant };
    },
    DeliveryRebookFailure
  >(market, async () => {
    const order = await deps.orders.findById(market, orderId.value);
    if (order === null) return err({ code: 'ordering.order-not-found' } as const);
    const part = order.sellerOrders.find((seller) => seller.id === sellerOrderId.value);
    if (part === undefined) return err({ code: 'ordering.seller-order-not-found' } as const);
    if (!canRebook(order, part) || !rebookable(part.deliveryAttention)) {
      return err({ code: 'ordering.fulfilment-conflict' } as const);
    }
    // A part refunded in full is never handed to a carrier, whichever came first.
    const target = await deps.refunds.findTarget(market, part.id, order.id);
    if (target !== null && refundedInFull(target, 'not-failed')) {
      return err({ code: 'ordering.fulfilment-conflict' } as const);
    }
    const spent = await deps.stepUp.consume(context, ORDERING_DELIVERY_REBOOK_STEP_UP);
    if (!spent.ok) return err(stepUpFailure(spent.error));
    return ok({
      order,
      part,
      attention: part.deliveryAttention,
      proof: { sessionId: spent.value.sessionId, verifiedAt: spent.value.verifiedAt },
    });
  });
  if (!first.ok) return first;
  const { order, part, attention, proof } = first.value;

  const shipTo = await openShipTo(
    deps as unknown as OrderingDependencies,
    context,
    order.accountId,
    order.shipToSealed,
  );
  // An erased account has no address left to hand to a courier.
  if (shipTo === null || part.deliveryMethod === 'pickup') {
    return err({ code: 'ordering.fulfilment-conflict' });
  }
  const answer = await deps.shipping.rebookCarrierDelivery(
    context,
    carrierRequestOf(order, part, part.deliveryMethod, shipTo),
  );
  if (!answer.ok) {
    logger.warn({
      msg: 'ordering.delivery-rebook-failed',
      code: answer.error.code,
      orderId: order.id,
      sellerOrderId: part.id,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return err(
      answer.error.code === 'shipping.rebook-not-allowed'
        ? { code: 'ordering.fulfilment-conflict' }
        : { code: 'ordering.carrier-unavailable' },
    );
  }
  const outcome: DeliveryRebookOutcome =
    answer.value === 'booked' || answer.value === 'already-booked'
      ? 'booked'
      : answer.value === 'unknown'
        ? 'unknown'
        : 'no-carrier';
  const now = deps.clock.now();

  return deps.unitOfWork.run<DeliveryRebookView, DeliveryRebookFailure>(market, async () => {
    if (outcome === 'booked') {
      // The new courier has it: the problem flag is over. A newer flag is left alone.
      await deps.orders.clearAttention(market, part.id, attention);
      await deps.orders.saveCourierBooked(market, part.id, now);
    } else if (outcome === 'unknown') {
      // The fleet may hold a booking: nobody books again, an admin checks with it.
      if ((await deps.orders.clearAttention(market, part.id, attention)) === 'saved') {
        await deps.orders.saveAttention(market, { ...part, deliveryAttention: 'carrier-unknown' });
      }
    }
    // `no-carrier`: the part keeps the flag it had; the admin sees it again and can try later.
    await deps.audit.record(
      context,
      DeliveryRebooked.entry(part.id, {
        before: { attention },
        after: {
          orderId: order.id,
          outcome,
          stepUpSessionId: proof.sessionId,
          stepUpVerifiedAt: proof.verifiedAt,
        },
      }),
    );
    return ok({ sellerOrderId: part.id, outcome });
  });
}
