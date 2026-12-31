// Answers of GET commission-payouts/admin/payouts[/:id] and the approve route (package 6d).

export const VIEW_PERMISSION = 'commission-payouts.payout.view';
export const APPROVE_PERMISSION = 'commission-payouts.payout.approve';
/** GET commission-payouts/admin/payout-funding: needs {@link VIEW_PERMISSION} and this one. */
export const FUNDING_PERMISSION = 'commission-payouts.settlement.view';

export const PAYOUT_STATES = [
  'pending',
  'awaiting-approval',
  'queued',
  'approved',
  'instructing',
  'instructed',
  'paid',
  'failed',
  'not-sent',
  'voided',
  'settled-by-netting',
] as const;
export type PayoutState = (typeof PAYOUT_STATES)[number];

export interface PayoutMoney {
  /** Minor units, as a string. */
  readonly amountMinor: string;
  readonly currency: string;
}

/** A payout's `netted` below zero: money the platform owed the seller, added to the transfer. */
export const isGivenBack = (nettedMinor: string): boolean => nettedMinor.startsWith('-');

/** What such a payout adds, as an amount above zero. */
export const givenBack = ({ amountMinor, currency }: PayoutMoney): PayoutMoney => ({
  amountMinor: amountMinor.replace(/^-/u, ''),
  currency,
});

/** The platform's Stripe balance as the last payout run found it. */
export interface PayoutFunding {
  readonly check: {
    readonly checkedAt: string;
    /** False when no run has checked lately. */
    readonly current: boolean;
    readonly outcome: 'enough' | 'short' | 'unreadable';
    /** Null: could not be read. */
    readonly available: PayoutMoney | null;
    readonly pending: PayoutMoney | null;
    readonly needed: PayoutMoney;
    readonly waiting: PayoutMoney;
    readonly waitingCount: number;
    /** What must be added before all that wait can go; null when it is not known. */
    readonly missing: PayoutMoney | null;
    /** Approved above the limit per transfer and waiting: the first of them, and how many. */
    readonly aboveLimit: {
      readonly payoutId: string;
      readonly amount: PayoutMoney;
      readonly count: number;
    } | null;
  } | null;
}

/** What an admin checked before one transfer goes above the limit, in the order offered. */
export const ABOVE_LIMIT_REASONS = [
  'order-checked',
  'buyer-confirmed',
  'seller-confirmed',
] as const;
export type AboveLimitReason = (typeof ABOVE_LIMIT_REASONS)[number];

export interface PayoutRow {
  readonly payoutId: string;
  readonly sellerId: string;
  readonly storeName: string | null;
  readonly state: string;
  readonly gross: PayoutMoney;
  readonly netted: PayoutMoney;
  readonly transfer: PayoutMoney;
  readonly approvalMode: 'AUTO' | 'MANUAL';
  readonly approvalReason: 'first-payout' | 'terms' | 'above-limit' | null;
  readonly slotAt: string;
  readonly outcomeCode: string | null;
  readonly createdAt: string;
  readonly stateChangedAt: string;
  /** Set when the seller is owed more than one transfer may carry: this payout is one part. */
  readonly split: {
    readonly partNo: number;
    readonly partCount: number;
    /** What all parts transfer: the amount one approval covers. */
    readonly total: PayoutMoney;
  } | null;
}

export interface PayoutPart {
  readonly payoutId: string;
  readonly partNo: number;
  readonly state: string;
  readonly netted: PayoutMoney;
  readonly transfer: PayoutMoney;
  readonly orderCount: number;
  /** One seller order worth more than the limit: approving it needs a reason. */
  readonly aboveLimit: boolean;
  readonly aboveLimitReason: string | null;
}

export interface PayoutPage {
  readonly payouts: readonly PayoutRow[];
  readonly nextCursor: string | null;
}

export interface PayoutLimits {
  readonly perTransfer: PayoutMoney;
  readonly todayTotal: PayoutMoney;
  readonly dailyAlertLevel: PayoutMoney;
  readonly overDailyAlertLevel: boolean;
  readonly transferAboveLimit: boolean;
}

export interface LateTransfer {
  readonly amount: PayoutMoney;
  readonly postedAt: string;
  /** What Stripe took back of it. */
  readonly returned: PayoutMoney;
  /** What the platform owes this seller in total, beside orders not paid yet. */
  readonly sellerCredit: PayoutMoney;
  /** The payout account changed after the transfer was sent for, and the hold for that is active. */
  readonly accountUnderReview: boolean;
}

/** One state the payout entered. */
export interface PayoutStep {
  readonly state: string;
  readonly at: string;
  /** The admin who approved it; null for a step of the system. */
  readonly adminId: string | null;
  readonly adminName: string | null;
  readonly outcomeCode: string | null;
}

export interface PayoutDetail extends PayoutRow {
  /** Mondapac's tax invoice for its commission can be opened (tax 3.5). */
  readonly hasTaxInvoice?: boolean;
  readonly approval: {
    readonly approvedBy: string;
    readonly approvedByName: string | null;
    readonly approvedAt: string;
    readonly approvedTransfer: PayoutMoney;
  } | null;
  readonly accountReadiness: 'ready' | 'not-ready' | 'unknown';
  readonly lastBankChangeAt: string | null;
  /** False when nobody could say, or this admin may not see it: the null above says nothing. */
  readonly bankChangeKnown: boolean;
  /** Every part, in the order they are sent; empty for a payout of one transfer. */
  readonly parts: readonly PayoutPart[];
  /** Every state it went through, the first one first. */
  readonly history: readonly PayoutStep[];
  /** The transfer that reached the seller after this payout was given up as not sent. */
  readonly lateTransfer: LateTransfer | null;
  readonly limits: PayoutLimits | null;
}

export interface Approved {
  readonly payoutId: string;
  readonly state: string;
  readonly transfer: PayoutMoney;
  readonly approvedBy: string;
  readonly approvedAt: string;
}

/** What an approval of this payout covers: every part of a split, else its one transfer. */
export const approvalAmountOf = (payout: PayoutRow): PayoutMoney =>
  payout.split?.total ?? payout.transfer;
