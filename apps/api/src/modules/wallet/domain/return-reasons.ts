/**
 * Why the credit an order spent goes back to the customer: the order was refunded (in part or in
 * full), or it was cancelled before it was confirmed. A closed list: it is kept in the audit log.
 */
export const RETURN_REASONS = ['order-refund', 'order-cancelled'] as const;
export type ReturnReason = (typeof RETURN_REASONS)[number];

export const isReturnReason = (value: unknown): value is ReturnReason =>
  typeof value === 'string' && (RETURN_REASONS as readonly string[]).includes(value);
