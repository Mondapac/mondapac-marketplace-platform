import type { NumberRange, PayoutSettingCode } from '../commission-settings/payout-numbers.tsx';
import type { SellerValue, SellerValueVersion } from '../commission-settings/seller-values.ts';

// Answers of the admin payout terms and holds routes of one seller (package 6b).

export const TERMS_VIEW_PERMISSION = 'commission-payouts.payout-terms.view';
export const TERMS_EDIT_PERMISSION = 'commission-payouts.payout-terms.edit';
export const HOLD_VIEW_PERMISSION = 'commission-payouts.settlement.view';
export const HOLD_PLACE_PERMISSION = 'commission-payouts.payout-hold.place';
export const HOLD_RELEASE_PERMISSION = 'commission-payouts.payout-hold.release';

export interface SellerTerm extends SellerValue, NumberRange {
  readonly setting: PayoutSettingCode;
}

export interface SellerTermVersion extends SellerValueVersion {
  readonly setting: PayoutSettingCode;
}

export interface PayoutTerms {
  readonly sellerId: string;
  readonly now: string;
  readonly currency: string;
  readonly timeZone: string;
  readonly settings: readonly SellerTerm[];
  readonly versions: readonly SellerTermVersion[];
}

export const HOLD_REASONS = [
  'seller-suspended',
  'refund-pending',
  'dispute',
  'admin-review',
  'bank-change',
] as const;
export const ADMIN_HOLD_REASONS = ['admin-review', 'bank-change'] as const;
export const RELEASE_REASONS = [
  'resolved',
  'placed-in-error',
  'seller-reinstated',
  'review-complete',
] as const;

export interface PayoutHold {
  readonly holdId: string;
  readonly sellerId: string;
  readonly sellerOrderId: string | null;
  readonly reason: string;
  readonly origin: 'admin' | 'system';
  readonly placedAt: string;
  readonly active: boolean;
  readonly releasedAt: string | null;
  readonly releaseReason: string | null;
}
