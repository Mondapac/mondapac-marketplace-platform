import type { Decision } from '../commission-settings/change-parts.tsx';
import type { NumberRange, PayoutSettingCode } from '../commission-settings/payout-numbers.tsx';

// Answers of the admin payout terms and holds routes of one seller (package 6b).

export const TERMS_VIEW_PERMISSION = 'commission-payouts.payout-terms.view';
export const TERMS_EDIT_PERMISSION = 'commission-payouts.payout-terms.edit';
export const HOLD_VIEW_PERMISSION = 'commission-payouts.settlement.view';
export const HOLD_PLACE_PERMISSION = 'commission-payouts.payout-hold.place';
export const HOLD_RELEASE_PERMISSION = 'commission-payouts.payout-hold.release';

/** Null: the seller has no value of its own, so the general one holds. */
type OwnNumber = number | null;

export interface NextSellerTerm {
  readonly id: string;
  readonly number: OwnNumber;
  readonly startsAt: string;
  readonly cancellable: boolean;
  readonly sellerTold: boolean;
}

export interface SellerTerm extends NumberRange {
  readonly setting: PayoutSettingCode;
  readonly own: OwnNumber;
  /** The general value in force. */
  readonly market: number;
  readonly since: string | null;
  /** What a change follows: sent back with one. */
  readonly versionId: string | null;
  readonly next: NextSellerTerm | null;
  /** The waiting change of the general value. */
  readonly marketNext: { readonly number: number; readonly startsAt: string } | null;
}

export interface SellerTermVersion extends Omit<Decision, 'name' | 'value'> {
  readonly setting: PayoutSettingCode;
  readonly number: OwnNumber;
}

export interface PayoutTerms {
  readonly sellerId: string;
  readonly now: string;
  readonly currency: string;
  readonly timeZone: string;
  readonly settings: readonly SellerTerm[];
  readonly versions: readonly SellerTermVersion[];
}

export interface SellerTermPreview {
  readonly setting: PayoutSettingCode;
  readonly before: OwnNumber;
  readonly after: OwnNumber;
  /** What the seller really has, at the start and at each planned change of the general value. */
  readonly steps: readonly {
    readonly startsAt: string;
    readonly before: number;
    readonly after: number;
  }[];
  readonly direction: 'worse' | 'better' | 'neutral' | 'same';
  readonly noticeHours: number;
  readonly startsAt: string;
  readonly earliestDay: string;
  readonly tooEarly: boolean;
  /** What the two-step code is asked for. */
  readonly subject: string;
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

/** The general value of a term at an instant to come: the one now, or the change planned before it. */
export const marketAt = ({ market, marketNext }: SellerTerm, at: string): number =>
  marketNext !== null && new Date(marketNext.startsAt) <= new Date(at) ? marketNext.number : market;
