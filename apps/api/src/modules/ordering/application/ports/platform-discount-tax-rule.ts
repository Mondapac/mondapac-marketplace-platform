import type { CallContext } from '@mondapac/shared-kernel';
import type { PlatformDiscountTax } from '../../domain/discounts';

/**
 * Whether a discount on goods that the platform pays lowers the seller's taxable amount, as in force
 * now in the caller's Market (ADR-0073, addendum of 26 Dec 2026). It is a tax adviser's answer, so it
 * is a setting of the Market, never a constant of checkout. Checkout asks it only for an order that
 * holds such a discount, and freezes the answer on the order.
 */
export interface PlatformDiscountTaxRule {
  /** Throws when there is no rule in force or it cannot be read: no answer, no order. */
  inForce(context: CallContext): Promise<PlatformDiscountTax>;
}

export const PLATFORM_DISCOUNT_TAX_RULE = Symbol('PLATFORM_DISCOUNT_TAX_RULE');
