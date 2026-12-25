import type { CallContext, Temporal } from '@mondapac/shared-kernel';

/** An open order as the list before a closing shows it: no customer, goods or money. */
export interface StoreOpenOrder {
  readonly reference: string;
  readonly deliveryMethod: 'pickup' | 'instant' | 'same_day' | 'scheduled';
  readonly deliveryWindow: {
    readonly start: Temporal.Instant;
    readonly end: Temporal.Instant;
  } | null;
  readonly accepted: boolean;
  readonly ready: boolean;
}

/**
 * The open orders of the session's own store that may still need it between two instants (ADR-0064
 * decision 9). Bound to ordering by `SellerStoreStatusModule`, because ordering imports sellers.
 * Null when they cannot be read, never an empty list. The caller holds no unit open.
 */
export interface StoreOpenOrders {
  between(
    context: CallContext,
    span: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
  ): Promise<{ readonly orders: readonly StoreOpenOrder[]; readonly more: boolean } | null>;
}

export const STORE_OPEN_ORDERS = Symbol('STORE_OPEN_ORDERS');
