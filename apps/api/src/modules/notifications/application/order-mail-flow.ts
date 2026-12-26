import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { EventDelivery } from '../../../platform/events/event-delivery';
import type { MailTransport } from '../../../platform/mail/mail-transport';
import type { MailTextsReader } from '../../../platform/mail/texts/mail-texts-in-force';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { CatalogFacade } from '../../catalog';
import type { IdentityFacade } from '../../identity';
import type { LanguagesFacade } from '../../languages';
import { SELLER_UNAVAILABLE_REASON } from '../../ordering';
import type { OrderingFacade, OrderNotice } from '../../ordering';
import { sellerNewOrderMail, sellerOrderDisputedMail, type MailLine } from '../domain/order-mail';
import { buyerLanguage } from './buyer-texts';
import {
  itemUnavailableRefundMail,
  orderAcceptedMail,
  orderCancelledMail,
  orderConfirmationMail,
  orderReadyMail,
  orderReadyPickupMail,
  orderRefundedMail,
  orderShippedMail,
} from './customer-order-mail';
import type { NotificationsPolicy } from './ports/notifications-policy';
import { messageOf } from './typed-mail';

export interface OrderMailDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly ordering: OrderingFacade;
  readonly catalog: CatalogFacade;
  readonly identity: IdentityFacade;
  readonly languages: LanguagesFacade;
  readonly transport: MailTransport;
  readonly mailTexts: MailTextsReader;
  readonly policy: NotificationsPolicy;
}

/** One delivery of `ordering.order-paid.v1`: the order id only; everything else is read now. */
export interface OrderMailInput {
  readonly delivery: EventDelivery;
  readonly orderId: string;
}

/** One delivery of `ordering.order-shipped.v1`: ids only; carrier and tracking are read now. */
export interface ShippedMailInput extends OrderMailInput {
  readonly sellerOrderId: string;
}

/** One delivery of `ordering.refund-succeeded.v1`: ids only; the refund is read now. */
export interface RefundMailInput extends OrderMailInput {
  readonly refundId: string;
}

/** One delivery of `ordering.seller-order-ready.v1`: ids only; the method is read now. */
export interface ReadyMailInput extends OrderMailInput {
  readonly sellerOrderId: string;
}

/** One delivery of `ordering.seller-order-accepted.v1`: ids only; the order is read now. */
export interface AcceptedMailInput extends OrderMailInput {
  readonly sellerOrderId: string;
}

export type OrderMailSkipped =
  | 'order.gone'
  | 'recipient.none'
  | 'link.unconfigured'
  /** The order was accepted at payment: its confirmation already said so. */
  | 'accepted.at-payment'
  /** An admin cancelled the order: one mail goes out, for the last refund to settle. */
  | 'cancel.waiting-other-refunds';

export type OrderMailOutput =
  | { readonly code: 'order-mail.sent'; readonly sent: number }
  | { readonly code: 'order-mail.skipped'; readonly reason: OrderMailSkipped }
  | { readonly code: 'order-mail.already-handled' };

export type OrderMailFailure = { readonly code: 'access.denied' };

const logger = new Logger('OrderMail');

/** Reads the paid order. `null` when it is gone; throws on a fault so the delivery is retried. */
async function readOrder(
  deps: OrderMailDependencies,
  context: CallContext,
  orderId: string,
): Promise<Result<OrderNotice | null, OrderMailFailure>> {
  const notice = await deps.ordering.orderNotice(context, orderId);
  if (notice.ok) return ok(notice.value);
  if (notice.error.code === 'access.denied') return err({ code: 'access.denied' });
  if (notice.error.code === 'ordering.order-not-found') return ok(null);
  throw new Error(`order-mail: the order could not be read: ${notice.error.code}`);
}

/** The product names of the Offers, by id; a name that is missing is simply absent. */
async function readNames(
  deps: OrderMailDependencies,
  context: CallContext,
  offerIds: readonly Id<'Offer'>[],
): Promise<ReadonlyMap<Id<'Offer'>, string>> {
  const names = await deps.catalog.offerNames(
    context,
    [...new Set(offerIds)],
    deps.policy.defaultLocale(context.market),
  );
  // Names are a nicety: a refusal degrades to the fallback name, never to a lost email.
  return names.ok ? names.value : new Map();
}

async function recipientOf(
  deps: OrderMailDependencies,
  context: CallContext,
  target: Parameters<IdentityFacade['contactEmailOf']>[1],
): Promise<string | null> {
  const found = await deps.identity.contactEmailOf(context, target);
  if (!found.ok) throw new Error('order-mail: the address could not be read');
  return found.value;
}

async function finish(
  deps: OrderMailDependencies,
  context: CallContext,
  input: OrderMailInput,
  name: string,
  outcome: { readonly sent: number } | { readonly skipped: OrderMailSkipped },
): Promise<Result<OrderMailOutput, OrderMailFailure>> {
  const marked = await deps.unitOfWork.runOnce(context.market, input.delivery, () =>
    Promise.resolve(ok(undefined)),
  );
  if (!marked.ok) throw new Error(`${name}: the inbox unit failed`);
  const output: OrderMailOutput = !marked.value.handled
    ? { code: 'order-mail.already-handled' }
    : 'skipped' in outcome
      ? { code: 'order-mail.skipped', reason: outcome.skipped }
      : { code: 'order-mail.sent', sent: outcome.sent };
  // Ids and codes only: never an address, a name or a body.
  logger.log({
    msg: `notifications.${output.code}`,
    handler: name,
    ...('reason' in output ? { reason: output.reason } : {}),
    ...('sent' in output ? { sent: output.sent } : {}),
    orderId: input.orderId,
    eventId: input.delivery.eventId,
    attempt: input.delivery.attempt,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  return ok(output);
}

/** The customer's "Order confirmation", once the order is paid. */
export async function sendOrderConfirmation(
  deps: OrderMailDependencies,
  context: CallContext,
  input: OrderMailInput,
): Promise<Result<OrderMailOutput, OrderMailFailure>> {
  const name = 'notifications.order-confirmation-mail';
  const order = await readOrder(deps, context, input.orderId);
  if (!order.ok) return order;
  if (order.value === null) return finish(deps, context, input, name, { skipped: 'order.gone' });
  const url = deps.policy.customerOrderUrl(context.market, order.value.orderId);
  if (url === null) return finish(deps, context, input, name, { skipped: 'link.unconfigured' });
  const to = await recipientOf(deps, context, {
    kind: 'customer',
    accountId: order.value.accountId,
  });
  if (to === null) return finish(deps, context, input, name, { skipped: 'recipient.none' });

  const sellerOrders = order.value.sellerOrders;
  const names = await readNames(
    deps,
    context,
    sellerOrders.flatMap((sellerOrder) => sellerOrder.lines.map((line) => line.offerId)),
  );
  const lines: MailLine[] = sellerOrders.flatMap((sellerOrder) =>
    sellerOrder.lines.map((line) => ({
      name: names.get(line.offerId) ?? null,
      quantity: line.quantity,
    })),
  );
  // Every part accepted at payment: this one mail also says the sellers have the order. Every part
  // waiting for its seller: it says what happens next. A mix (not expected) is the plain mail.
  const atPayment = sellerOrders.filter((sellerOrder) => sellerOrder.acceptedAtPayment).length;
  const acceptance =
    sellerOrders.length > 0 && atPayment === sellerOrders.length
      ? ('accepted' as const)
      : atPayment === 0
        ? ('awaiting' as const)
        : undefined;
  const chosen = await buyerLanguage(deps, context, order.value.accountId);
  const edited = await deps.mailTexts.inForce(context.market);
  const composed = orderConfirmationMail({
    reference: order.value.reference,
    translated: chosen?.messages,
    edited,
    lines,
    orderUrl: url,
    ...(acceptance === undefined ? {} : { acceptance }),
  });
  // A send failure throws: the delivery is retried by the outbox, the order is already paid.
  await deps.transport.send({
    to,
    from: deps.policy.mailSender(context.market),
    ...messageOf(composed, chosen),
    marketId: context.market.marketId,
  });
  return finish(deps, context, input, name, { sent: 1 });
}

/** The "New order" mail to each seller of the order, one per seller order. */
export async function sendSellerNewOrders(
  deps: OrderMailDependencies,
  context: CallContext,
  input: OrderMailInput,
): Promise<Result<OrderMailOutput, OrderMailFailure>> {
  const name = 'notifications.seller-new-order-mail';
  const order = await readOrder(deps, context, input.orderId);
  if (!order.ok) return order;
  if (order.value === null) return finish(deps, context, input, name, { skipped: 'order.gone' });

  const names = await readNames(
    deps,
    context,
    order.value.sellerOrders.flatMap((sellerOrder) =>
      sellerOrder.lines.map((line) => line.offerId),
    ),
  );
  let sent = 0;
  let failed = false;
  for (const sellerOrder of order.value.sellerOrders) {
    // One seller's fault must not stop the others; the delivery is retried afterwards.
    try {
      const to = await recipientOf(deps, context, {
        kind: 'seller-owner',
        sellerId: sellerOrder.sellerId,
      });
      if (to === null) continue;
      const composed = sellerNewOrderMail({
        reference: sellerOrder.reference,
        lines: sellerOrder.lines.map((line) => ({
          name: names.get(line.offerId) ?? null,
          quantity: line.quantity,
        })),
        locale: deps.policy.formatLocale(context.market),
      });
      await deps.transport.send({
        mail: 'notifications.seller-new-order',
        to,
        from: deps.policy.mailSender(context.market),
        subject: composed.subject,
        text: composed.text,
        family: composed.family,
        marketId: context.market.marketId,
      });
      sent += 1;
    } catch {
      failed = true;
    }
  }
  if (failed) throw new Error('notifications.seller-new-order-mail: a send failed');
  return finish(deps, context, input, name, sent === 0 ? { skipped: 'recipient.none' } : { sent });
}

/** One delivery of `commission-payouts.seller-order-disputed.v1`: ids only. */
export interface DisputedMailInput extends OrderMailInput {
  readonly sellerId: string;
}

/**
 * The seller's "Payment dispute" mail (package 8b, D8): to the Owner of the seller whose seller
 * order the dispute holds, with the order reference and no reason, amount, buyer or card data.
 */
export async function sendSellerOrderDisputed(
  deps: OrderMailDependencies,
  context: CallContext,
  input: DisputedMailInput,
): Promise<Result<OrderMailOutput, OrderMailFailure>> {
  const name = 'notifications.seller-order-disputed-mail';
  const to = await recipientOf(deps, context, {
    kind: 'seller-owner',
    sellerId: input.sellerId as Id<'Seller'>,
  });
  if (to === null) return finish(deps, context, input, name, { skipped: 'recipient.none' });
  // The order's reference, as the seller panel shows it. A disputed order is a paid one, so it is
  // always readable; a fault throws and the delivery is retried.
  const order = await readOrder(deps, context, input.orderId);
  if (!order.ok) return order;
  if (order.value === null) return finish(deps, context, input, name, { skipped: 'order.gone' });
  const part = order.value.sellerOrders.find(
    (sellerOrder) => sellerOrder.sellerId === input.sellerId,
  );
  const composed = sellerOrderDisputedMail({
    reference: part?.reference ?? order.value.reference,
    locale: deps.policy.formatLocale(context.market),
  });
  // A send failure throws: the outbox retries the delivery; the hold is already placed.
  await deps.transport.send({
    mail: 'notifications.seller-order-disputed',
    to,
    from: deps.policy.mailSender(context.market),
    subject: composed.subject,
    text: composed.text,
    family: composed.family,
    marketId: context.market.marketId,
  });
  return finish(deps, context, input, name, { sent: 1 });
}

/** The customer's "Shipped" mail, once a seller records the shipment of its part of the order. */
export async function sendOrderShipped(
  deps: OrderMailDependencies,
  context: CallContext,
  input: ShippedMailInput,
): Promise<Result<OrderMailOutput, OrderMailFailure>> {
  const name = 'notifications.order-shipped-mail';
  const notice = await deps.ordering.shipmentNotice(context, {
    orderId: input.orderId,
    sellerOrderId: input.sellerOrderId,
  });
  if (!notice.ok) {
    if (notice.error.code === 'access.denied') return err({ code: 'access.denied' });
    if (notice.error.code === 'ordering.order-not-found') {
      return finish(deps, context, input, name, { skipped: 'order.gone' });
    }
    throw new Error(`${name}: the shipment could not be read: ${notice.error.code}`);
  }
  const url = deps.policy.customerOrderUrl(context.market, notice.value.orderId);
  if (url === null) return finish(deps, context, input, name, { skipped: 'link.unconfigured' });
  const to = await recipientOf(deps, context, {
    kind: 'customer',
    accountId: notice.value.accountId,
  });
  if (to === null) return finish(deps, context, input, name, { skipped: 'recipient.none' });
  const chosen = await buyerLanguage(deps, context, notice.value.accountId);
  const edited = await deps.mailTexts.inForce(context.market);
  const composed = orderShippedMail({
    reference: notice.value.reference,
    translated: chosen?.messages,
    edited,
    carrier: notice.value.carrier,
    trackingRef: notice.value.trackingRef,
    trackingUrl: notice.value.trackingUrl,
    orderUrl: url,
  });
  // A send failure throws: the outbox retries the delivery; the shipment is already recorded.
  await deps.transport.send({
    to,
    from: deps.policy.mailSender(context.market),
    ...messageOf(composed, chosen),
    marketId: context.market.marketId,
  });
  return finish(deps, context, input, name, { sent: 1 });
}

/**
 * The customer's mail once Stripe confirmed a refund: "Part of your order is unavailable" for
 * units a seller marked unavailable (order detail decision 6); for an admin's refund, "Your order
 * was cancelled" (once, with the total refunded) when an admin cancelled it, else "Your refund".
 */
export async function sendItemUnavailableRefund(
  deps: OrderMailDependencies,
  context: CallContext,
  input: RefundMailInput,
): Promise<Result<OrderMailOutput, OrderMailFailure>> {
  const name = 'notifications.item-unavailable-refund-mail';
  const notice = await deps.ordering.refundNotice(context, {
    orderId: input.orderId,
    refundId: input.refundId,
  });
  if (!notice.ok) {
    if (notice.error.code === 'access.denied') return err({ code: 'access.denied' });
    if (notice.error.code === 'ordering.refund-not-found') {
      return finish(deps, context, input, name, { skipped: 'order.gone' });
    }
    throw new Error(`${name}: the refund could not be read: ${notice.error.code}`);
  }
  const cancelled =
    notice.value.reason !== SELLER_UNAVAILABLE_REASON && notice.value.cancelledByAdmin;
  // A cancelled order has one refund per seller order: tell the customer once, when the last settles.
  if (cancelled && !(notice.value.orderFullyRefunded && notice.value.isLastSettled)) {
    return finish(deps, context, input, name, { skipped: 'cancel.waiting-other-refunds' });
  }
  const url = deps.policy.customerOrderUrl(context.market, notice.value.orderId);
  if (url === null) return finish(deps, context, input, name, { skipped: 'link.unconfigured' });
  const to = await recipientOf(deps, context, {
    kind: 'customer',
    accountId: notice.value.accountId,
  });
  if (to === null) return finish(deps, context, input, name, { skipped: 'recipient.none' });
  const locale = deps.policy.formatLocale(context.market);
  const chosen = await buyerLanguage(deps, context, notice.value.accountId);
  const edited = await deps.mailTexts.inForce(context.market);
  const composed =
    notice.value.reason === SELLER_UNAVAILABLE_REASON
      ? itemUnavailableRefundMail({
          reference: notice.value.reference,
          units: notice.value.units,
          amount: notice.value.amount,
          orderUrl: url,
          locale,
          translated: chosen?.messages,
          edited,
        })
      : cancelled
        ? orderCancelledMail({
            reference: notice.value.reference,
            amount: notice.value.refundedTotal,
            orderUrl: url,
            locale,
            translated: chosen?.messages,
            edited,
          })
        : orderRefundedMail({
            reference: notice.value.reference,
            reason: notice.value.reason,
            amount: notice.value.amount,
            orderUrl: url,
            locale,
            translated: chosen?.messages,
            edited,
          });
  // A send failure throws: the outbox retries the delivery; the refund is already made.
  await deps.transport.send({
    to,
    from: deps.policy.mailSender(context.market),
    ...messageOf(composed, chosen),
    marketId: context.market.marketId,
  });
  return finish(deps, context, input, name, { sent: 1 });
}

/**
 * The customer's "A seller accepted your order", once a seller accepts its part. Not sent when
 * the part was accepted at payment: the order confirmation already said so.
 */
export async function sendOrderAccepted(
  deps: OrderMailDependencies,
  context: CallContext,
  input: AcceptedMailInput,
): Promise<Result<OrderMailOutput, OrderMailFailure>> {
  const name = 'notifications.order-accepted-mail';
  const order = await readOrder(deps, context, input.orderId);
  if (!order.ok) return order;
  if (order.value === null) return finish(deps, context, input, name, { skipped: 'order.gone' });
  const sellerOrder = order.value.sellerOrders.find((s) => s.sellerOrderId === input.sellerOrderId);
  if (sellerOrder === undefined)
    return finish(deps, context, input, name, { skipped: 'order.gone' });
  if (sellerOrder.acceptedAtPayment) {
    return finish(deps, context, input, name, { skipped: 'accepted.at-payment' });
  }
  const url = deps.policy.customerOrderUrl(context.market, order.value.orderId);
  if (url === null) return finish(deps, context, input, name, { skipped: 'link.unconfigured' });
  const to = await recipientOf(deps, context, {
    kind: 'customer',
    accountId: order.value.accountId,
  });
  if (to === null) return finish(deps, context, input, name, { skipped: 'recipient.none' });
  const chosen = await buyerLanguage(deps, context, order.value.accountId);
  const edited = await deps.mailTexts.inForce(context.market);
  const composed = orderAcceptedMail({
    reference: order.value.reference,
    translated: chosen?.messages,
    edited,
    orderUrl: url,
  });
  // A send failure throws: the outbox retries the delivery; the acceptance is already recorded.
  await deps.transport.send({
    to,
    from: deps.policy.mailSender(context.market),
    ...messageOf(composed, chosen),
    marketId: context.market.marketId,
  });
  return finish(deps, context, input, name, { sent: 1 });
}

/**
 * The customer's "Ready" mail, once a seller says its part of the order is ready: for every
 * delivery method. A pickup order is told to collect it (the link only: the pickup code is shown
 * only on the signed-in order page); the others are told it goes out with the delivery partner.
 */
export async function sendOrderReadyForPickup(
  deps: OrderMailDependencies,
  context: CallContext,
  input: ReadyMailInput,
): Promise<Result<OrderMailOutput, OrderMailFailure>> {
  const name = 'notifications.order-ready-mail';
  const order = await readOrder(deps, context, input.orderId);
  if (!order.ok) return order;
  if (order.value === null) return finish(deps, context, input, name, { skipped: 'order.gone' });
  const sellerOrder = order.value.sellerOrders.find((s) => s.sellerOrderId === input.sellerOrderId);
  if (sellerOrder === undefined)
    return finish(deps, context, input, name, { skipped: 'order.gone' });
  const url = deps.policy.customerOrderUrl(context.market, order.value.orderId);
  if (url === null) return finish(deps, context, input, name, { skipped: 'link.unconfigured' });
  const to = await recipientOf(deps, context, {
    kind: 'customer',
    accountId: order.value.accountId,
  });
  if (to === null) return finish(deps, context, input, name, { skipped: 'recipient.none' });
  const mail = sellerOrder.deliveryMethod === 'pickup' ? orderReadyPickupMail : orderReadyMail;
  const chosen = await buyerLanguage(deps, context, order.value.accountId);
  const edited = await deps.mailTexts.inForce(context.market);
  const composed = mail({
    reference: order.value.reference,
    translated: chosen?.messages,
    edited,
    orderUrl: url,
  });
  // A send failure throws: the outbox retries the delivery; the order is already ready.
  await deps.transport.send({
    to,
    from: deps.policy.mailSender(context.market),
    ...messageOf(composed, chosen),
    marketId: context.market.marketId,
  });
  return finish(deps, context, input, name, { sent: 1 });
}
