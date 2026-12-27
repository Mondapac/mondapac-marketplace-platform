import type { LastChangedValue } from '@mondapac/ui';

// Answers of the wallet admin routes (apps/api wallet presentation). Amounts are minor-unit digit
// strings, always with the currency they are in; ids and instants only.

export const SETTINGS_VIEW = 'wallet.settings.view';
export const SETTINGS_MANAGE = 'wallet.settings.manage';
/** Changing the limits and times of the wallet: Platform Administrators only. */
export const LIMITS_MANAGE = 'wallet.limits.manage';
export const WALLET_LIMITS_PATH = 'wallet/admin/limits';
export const WALLET_LIMIT_ACTIONS = {
  change: 'wallet.limit.change',
  approve: 'wallet.limit.approve',
  cancel: 'wallet.limit.cancel',
} as const;
export const CREDIT_VIEW = 'wallet.credit.view';
export const CREDIT_ISSUE = 'wallet.credit.issue';
export const CREDIT_SETTLE = 'wallet.credit.settle';
export const CREDIT_APPROVE = 'wallet.credit.approve';

export const WALLET_STATES = ['off', 'active', 'paused', 'frozen'] as const;
export type WalletState = (typeof WALLET_STATES)[number];
/** States that carry a reason (the API refuses a reason on the others). */
export const REASON_STATES: readonly WalletState[] = ['paused', 'frozen'];
export const STATUS_REASONS = [
  'wind-down',
  'security-incident',
  'fraud-suspected',
  'legal-hold',
  'maintenance',
  'owner-decision',
] as const;

export const CREDIT_REASONS = ['goodwill', 'service-recovery', 'promotion', 'correction'] as const;
export const REJECT_REASONS = [
  'not-justified',
  'amount-too-high',
  'duplicate',
  'wrong-customer',
  'policy',
] as const;
/** What became of credit from refunds when a customer's credit is settled. */
export const REFUND_OUTCOMES = ['paid-back', 'given-up'] as const;
export type RefundOutcome = (typeof REFUND_OUTCOMES)[number];
/** Why a second admin did not approve a settlement. */
export const SETTLEMENT_REJECT_REASONS = [
  'no-agreement',
  'payment-not-found',
  'wrong-details',
  'duplicate',
  'policy',
] as const;
/** The page of the settlements that wait for a second admin. */
export const SETTLEMENTS_HREF = '/store-credit/settlements';
export const NOTE_MAX = 500;

export interface WalletSettings {
  /** The newest change, from the audit log; null while it was never changed. */
  readonly lastChanged?: LastChangedValue | null;
  readonly status: WalletState;
  readonly reason: string | null;
  readonly updatedAt: string | null;
  /** 0 while never switched; sent back as `expectedVersion` on a save. */
  readonly version: number;
}

export interface CustomerWallet {
  readonly customerAccountId: string;
  /** Only for an admin who may see customer accounts; else null. */
  readonly customerName?: string | null;
  readonly customerEmail?: string | null;
  readonly currency: string;
  readonly marketStatus: WalletState;
  readonly accountStatus: 'none' | 'active' | 'frozen' | 'closed';
  readonly available: string;
  /** The two parts of `available`. */
  readonly availablePromo: string;
  readonly availableRefund: string;
  readonly held: string;
  readonly balanceCap: string;
  readonly roomUnderCap: string;
  readonly issueCap: string;
  readonly dailyCap: string;
  readonly usedToday: string;
  /** A settlement of all this credit already waits for a second admin. */
  readonly settlementWaits: boolean;
}

export type CreditStatus = 'granted' | 'pending' | 'approved' | 'rejected' | 'expired';

export interface AdminCredit {
  readonly id: string;
  readonly customerAccountId: string;
  readonly amount: string;
  readonly currency: string;
  readonly reasonCode: string;
  readonly note: string | null;
  readonly status: CreditStatus;
  readonly approvalReason: string | null;
  readonly requestedBy: string;
  readonly requestedAt: string;
  readonly expiresAt: string | null;
  readonly decidedBy: string | null;
  readonly decidedAt: string | null;
  readonly decisionReason: string | null;
  readonly journalId: string | null;
}

/** `settled`: done at once. `pending`: nothing moved, a second admin decides. */
export type SettlementStatus = 'settled' | 'pending' | 'approved' | 'rejected' | 'expired';

export interface CreditSettlement {
  readonly id: string;
  readonly customerAccountId: string;
  readonly currency: string;
  readonly promo: string;
  readonly refund: string;
  readonly refundOutcome: RefundOutcome | null;
  readonly paymentReference: string | null;
  readonly ticketRef: string;
  readonly status: SettlementStatus;
  readonly approvalReason: string | null;
  readonly requestedBy: string;
  readonly requestedAt: string;
  readonly expiresAt: string | null;
  readonly decidedBy: string | null;
  readonly decidedAt: string | null;
  readonly decisionReason: string | null;
}

export interface WaitingSettlement extends CreditSettlement {
  /** Only for an admin who may see customer accounts; else null. */
  readonly customerName: string | null;
  readonly customerEmail: string | null;
  readonly requestedByName: string | null;
  /** The signed-in admin asked for it: another admin decides. */
  readonly own: boolean;
  readonly canDecide: boolean;
}

export interface WaitingSettlements {
  /** The oldest first, at most 50. */
  readonly entries: readonly WaitingSettlement[];
  readonly more: boolean;
  readonly names: 'shown' | 'hidden' | 'unavailable';
}
