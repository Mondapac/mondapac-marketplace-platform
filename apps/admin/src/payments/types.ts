// Answers of GET payments/admin/connected-accounts (read-only; no Stripe id or bank detail).

export const VIEW_PERMISSION = 'payments.connected-account.view';
/** Check now and Remind seller; the API asks for it beside the view key. */
export const FOLLOW_UP_PERMISSION = 'payments.connected-account.follow-up';
/** Close an account at Stripe, for good. */
export const CLOSE_PERMISSION = 'payments.connected-account.close';
/** Report a change for a seller's owner, and settle such a report ("this wasn't me"). */
export const REPORT_PERMISSION = 'payments.payout-account-report.manage';

/** What an admin may do and open from a seller account. */
export interface AccountsAccess {
  /** Check now and Remind seller. */
  readonly followUp: boolean;
  /** Report a change for the owner, and settle a report. */
  readonly reports: boolean;
  /** Close the account at Stripe. */
  readonly close: boolean;
  readonly sellers: boolean;
  readonly payouts: boolean;
  readonly heldMoney: boolean;
}
export const accountsAccess = (permissionKeys: readonly string[]): AccountsAccess => ({
  followUp: permissionKeys.includes(FOLLOW_UP_PERMISSION),
  reports: permissionKeys.includes(REPORT_PERMISSION),
  close: permissionKeys.includes(CLOSE_PERMISSION),
  sellers: permissionKeys.includes('sellers.seller.view'),
  payouts: permissionKeys.includes('commission-payouts.payout.view'),
  heldMoney: permissionKeys.includes('commission-payouts.settlement.view'),
});

/** The statuses of accounts that exist (an admin row is never "not connected"). */
export const STATUSES = ['not-started', 'pending', 'enabled', 'restricted', 'rejected'] as const;
export type AccountStatus = (typeof STATUSES)[number];

export const CHANGE_KINDS = [
  'initial',
  'added',
  'updated',
  'removed',
  'closed',
  'replaced',
] as const;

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

/** "This wasn't me" about one change. */
export interface PayoutChangeReport {
  /** `withdrawn`: the owner took it back; an admin still has to settle it. */
  readonly state: string;
  /** `seller-panel` or `support`. */
  readonly channel: string;
  readonly reportedAt: string;
  readonly withdrawnAt: string | null;
  /** Stripe's payouts went on again (after 14 days) with the report still open. */
  readonly pauseEndedAt: string | null;
  readonly resolution: string | null;
  readonly resolvedAt: string | null;
}

export interface ConnectedAccountChange {
  readonly id: string;
  readonly detectedAt: string;
  readonly kind: string;
  readonly report: PayoutChangeReport | null;
}

export interface ConnectedAccountDetail extends ConnectedAccountRow {
  /** 1, and one more for each account that replaced a closed one. */
  readonly accountNumber: number;
  /** When the account was closed at Stripe. */
  readonly closedAt: string | null;
  /** There is an account at Stripe that can be closed. */
  readonly closable: boolean;
  readonly changes: readonly ConnectedAccountChange[];
}

export interface ConnectedAccountPage {
  readonly items: readonly ConnectedAccountRow[];
  readonly nextCursor: string | null;
}
