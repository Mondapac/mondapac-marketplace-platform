import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PaymentWindow } from '../../domain/payment-window';

/**
 * The changes of a Market's payment time limit (`ordering.payment_window_versions`, insert-only).
 * Every method runs inside the caller's open unit of `market`.
 */
export interface PaymentWindowRepository {
  /** The change in force; null when no admin ever changed it. */
  latest(market: MarketContext): Promise<PaymentWindow | null>;
  /** Adds the next change; false when another admin wrote that version first. */
  append(market: MarketContext, next: PaymentWindow, changedBy: Id<'Account'>): Promise<boolean>;
}

export const PAYMENT_WINDOW_REPOSITORY = Symbol('PAYMENT_WINDOW_REPOSITORY');
