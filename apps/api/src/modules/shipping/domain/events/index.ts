import { defineEvent, eventField } from '@mondapac/shared-kernel';
import type { EventDefinition } from '@mondapac/shared-kernel';

/**
 * A carrier delivery moved on (SHP-03): booked, picked up, delivered, an exception or cancelled,
 * once per change of the booking, in the unit that stores the change. Ids only: no address,
 * name, phone, status text or carrier reference reaches the event. `ordering` reads the booking
 * through the shipping facade when it handles the event, so a late or repeated delivery always
 * acts on the current state.
 */
export const CarrierDeliveryProgressed = defineEvent({
  type: 'shipping.carrier-delivery-progressed.v1',
  aggregateType: 'carrier-booking',
  payload: {
    orderId: eventField.id(),
    sellerOrderId: eventField.id(),
    sellerId: eventField.id(),
  },
});

/**
 * A booking went to another fleet than the one the buyer was charged for, and the platform's extra
 * cost passed the Market's cap or could not be worked out (delivery models, package 5). An admin
 * looks: `notifications` shows it as an admin notice. Ids only, no amount: the figures are in
 * `shipping.delivery_fallbacks`.
 */
export const DeliveryFallbackOverCap = defineEvent({
  type: 'shipping.delivery-fallback-over-cap.v1',
  aggregateType: 'seller-order',
  payload: {
    orderId: eventField.id(),
    sellerOrderId: eventField.id(),
    sellerId: eventField.id(),
  },
});

/**
 * What a fleet says it charged for a delivery passed the quote the buyer was charged for by more than
 * the Market's cap. Once per booking; an admin looks, as for a fallback over the cap, and the buyer is
 * never charged more. Ids only, no amount: the lines are in `shipping.carrier_charges`.
 */
export const DeliveryChargedOverCap = defineEvent({
  type: 'shipping.delivery-charged-over-cap.v1',
  aggregateType: 'carrier-charge',
  payload: {
    orderId: eventField.id(),
    sellerOrderId: eventField.id(),
    sellerId: eventField.id(),
  },
});

/**
 * An admin confirmed a courier's invoice: its matched and accepted charges are the confirmed cost of
 * their deliveries (delivery cost report, phase 3). The id only; a reader asks shipping for the rest,
 * so a late or repeated delivery always acts on the current state.
 */
export const CourierInvoiceConfirmed = defineEvent({
  type: 'shipping.courier-invoice-confirmed.v1',
  aggregateType: 'courier-invoice',
  payload: { invoiceId: eventField.id() },
});

/** A confirmed courier invoice was voided: its deliveries go back to the estimate. */
export const CourierInvoiceVoided = defineEvent({
  type: 'shipping.courier-invoice-voided.v1',
  aggregateType: 'courier-invoice',
  payload: { invoiceId: eventField.id() },
});

/**
 * Disputed charges of a confirmed courier invoice were accepted (they count from now on) or closed
 * without being paid: its confirmed cost or its open disputes changed.
 */
export const CourierInvoiceDisputeSettled = defineEvent({
  type: 'shipping.courier-invoice-dispute-settled.v1',
  aggregateType: 'courier-invoice',
  payload: { invoiceId: eventField.id() },
});

/** Every event type shipping publishes, registered with the event catalogue at boot. */
export const SHIPPING_EVENTS: readonly EventDefinition[] = [
  CarrierDeliveryProgressed,
  DeliveryFallbackOverCap,
  DeliveryChargedOverCap,
  CourierInvoiceConfirmed,
  CourierInvoiceVoided,
  CourierInvoiceDisputeSettled,
];
