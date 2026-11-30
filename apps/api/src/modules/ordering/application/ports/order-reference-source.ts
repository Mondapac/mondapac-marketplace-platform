import type { OrderReferenceCode } from '../../domain/order-reference';

/** Draws a new order reference, uniform over the codes (a CSPRNG in production; tests use a fake). */
export interface OrderReferenceSource {
  next(): OrderReferenceCode;
}

export const ORDER_REFERENCE_SOURCE = Symbol('ORDER_REFERENCE_SOURCE');
