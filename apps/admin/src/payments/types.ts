// Answers of GET payments/admin/connected-accounts (read-only; no Stripe id or bank detail).

export const VIEW_PERMISSION = 'payments.connected-account.view';
/** Check now and Remind seller; the API asks for it beside the view key. */
export const FOLLOW_UP_PERMISSION = 'payments.connected-account.follow-up';

/** What an admin may do and open from a seller account. */
export interface AccountsAccess {
  /** Check now and Remind seller. */
  readonly followUp: boolean;
  readonly sellers: boolean;
  readonly payouts: boolean;
  readonly heldMoney: boolean;
}
export const accountsAccess = (permissionKeys: readonly string[]): AccountsAccess => ({
  followUp: permissionKeys.includes(FOLLOW_UP_PERMISSION),
  sellers: permissionKeys.includes('sellers.seller.view'),
  payouts: permissionKeys.includes('commission-payouts.payout.view'),
  heldMoney: permissionKeys.includes('commission-payouts.settlement.view'),
});

/** The statuses of accounts that exist (an admin row is never "not connected"). */
export const STATUSES = ['not-started', 'pending', 'enabled', 'restricted', 'rejected'] as const;
export type AccountStatus = (typeof STATUSES)[number];

export const CHANGE_KINDS = ['initial', 'added', 'updated', 'removed'] as const;

export interface ConnectedAccountRow {
  readonly sellerId: string;
  readonly sellerName: string | null;
  readonly status: string;
  readonly ready: boolean;
  readonly requirementsDue: number;
  readonly requirementsPastDue: boolean;
  readonly coolingOffUntil: string | null;
  readonly payoutsPaused: boolean;
  readonly lastReadAt: string | null;
  readonly createdAt: string;
}

export interface ConnectedAccountChange {
  readonly detectedAt: string;
  readonly kind: string;
}

export interface ConnectedAccountDetail extends ConnectedAccountRow {
  readonly changes: readonly ConnectedAccountChange[];
}

export interface ConnectedAccountPage {
  readonly items: readonly ConnectedAccountRow[];
  readonly nextCursor: string | null;
}
