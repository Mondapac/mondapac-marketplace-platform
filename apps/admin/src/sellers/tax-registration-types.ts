// Answer of GET sellers/admin/:sellerId/tax-registration (apps/api tax-registration.dto.ts): the
// seller's GST answer, its periods, the register's results and the changes admins made. Never the
// business number, so the page may read it without showing the business details.

export const TAX_VIEW_PERMISSION = 'sellers.tax-registration.view';
export const TAX_MANAGE_PERMISSION = 'sellers.tax-registration.manage';

export const taxRegistrationPath = (sellerId: string) =>
  `sellers/admin/${sellerId}/tax-registration`;

export const TAX_STATES = ['settled', 'differs', 'not-checked'] as const;
export type TaxState = (typeof TAX_STATES)[number];

export const TAX_CHANGE_KINDS = ['first', 'change', 'correct', 'confirm'] as const;
export type TaxChangeKind = (typeof TAX_CHANGE_KINDS)[number];

export interface TaxAnswer {
  readonly periodId: string;
  readonly registered: boolean;
  /** `YYYY-MM-DD`; null for an application that says no. */
  readonly from: string | null;
  readonly state: TaxState;
  readonly settledBy: 'register' | 'admin' | null;
  readonly settledAt: string | null;
  readonly differsSince: string | null;
  readonly deadline: string | null;
  readonly lastCheck: {
    readonly result: 'matches' | 'differs' | 'not-checked';
    readonly at: string;
  } | null;
  /** An application whose approval waits until the difference is settled. */
  readonly holdsApproval: boolean;
}

export interface TaxPeriod {
  readonly id: string;
  readonly registered: boolean;
  /** `YYYY-MM-DD` in `zone`. */
  readonly from: string;
  readonly zone: string;
  readonly validFrom: string;
  /** The first instant after the period; null while it is in force. */
  readonly validTo: string | null;
  readonly recordedBy: 'seller' | 'admin';
  readonly recordedAt: string;
  /** Set on a period an admin has corrected: it no longer counts. */
  readonly replacedAt: string | null;
}

export interface TaxCheck {
  readonly outcome: 'active' | 'not-found' | 'cancelled' | 'unavailable';
  /** Null: the register did not say, which is never a match. */
  readonly registered: boolean | null;
  readonly registeredFrom: string | null;
  readonly at: string;
}

export interface TaxEvidence {
  readonly id: string;
  readonly mediaType: string;
  readonly byteSize: number;
}

export interface TaxChange {
  readonly id: string;
  readonly kind: TaxChangeKind;
  readonly periodId: string;
  readonly replacedPeriodId: string | null;
  readonly registered: boolean;
  readonly ordersAffected: number;
  /** Null once the seller's data was erased. */
  readonly reason: string | null;
  readonly changedBy: string | null;
  readonly at: string;
  readonly evidence: readonly (TaxEvidence & {
    /** Its retention period ended: the content is gone. */
    readonly removed: boolean;
  })[];
}

export const BUYING_REASONS = [
  'no-answer',
  'not-settled',
  'difference-overdue',
  'not-registered',
] as const;

/** Whether the answer keeps buyers from buying (ADR-0073 decision 3). */
export interface TaxBuying {
  /** False: the Market has the rule off, and `reason` is what would close the shop. */
  readonly enforced: boolean;
  readonly reason: (typeof BUYING_REASONS)[number] | null;
  /** A difference closes the shop at its date; an older API leaves it out. */
  readonly differenceCloses?: boolean;
}

export const TAX_REPORT_REFUSALS = ['no-document', 'document-unclear', 'other-status'] as const;
export type TaxReportRefusal = (typeof TAX_REPORT_REFUSALS)[number];

/** What the seller itself reported and nobody has settled; it has no effect by itself. */
export interface TaxOpenReport {
  readonly id: string;
  readonly version: number;
  readonly registered: boolean;
  /** `YYYY-MM-DD`; null when the seller says that the answer in force is right. */
  readonly effectiveFrom: string | null;
  readonly createdAt: string;
  /**
   * `matched`: the register agreed and the status runs from then; `effectiveFrom` is an earlier day
   * nobody has decided about.
   */
  readonly status: 'open' | 'matched';
}

export interface TaxRegistration {
  readonly sellerId: string;
  readonly stage: 'approved' | 'application' | 'none';
  /** The seller's zone, in which the days are read. */
  readonly zone: string | null;
  readonly answer: TaxAnswer | null;
  /** Null for a seller that is not approved; an older API does not send it. */
  readonly buying?: TaxBuying | null;
  /** An older API leaves it out. */
  readonly report?: TaxOpenReport | null;
  /** Newest first, corrected ones included. */
  readonly periods: readonly TaxPeriod[];
  readonly lookup: 'configured' | 'none';
  readonly checks: readonly TaxCheck[];
  readonly changes: readonly TaxChange[];
}

export interface TaxDraft {
  readonly draftId: string;
  /** What the two-step code is asked for: this draft and no other. */
  readonly subject: string;
  readonly expiresAt: string;
  readonly ordersAffected: number;
  /** The register is known to say otherwise than the answer that will be in force. */
  readonly registerDiffers: boolean;
}

/** An answer that is not the shape of the API's is treated as a failed read, never rendered. */
export function taxRegistrationOf(body: unknown): TaxRegistration | null {
  if (typeof body !== 'object' || body === null) return null;
  const view = body as TaxRegistration;
  return Array.isArray(view.periods) &&
    Array.isArray(view.checks) &&
    Array.isArray(view.changes) &&
    ['approved', 'application', 'none'].includes(view.stage)
    ? view
    : null;
}
