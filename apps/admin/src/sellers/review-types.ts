// Answer of GET sellers/admin/:sellerId/review (apps/api review-read.dto.ts). Business details in
// clear: personal data, so the page is rendered per request and never cached.

export const REVIEW_PERMISSION = 'sellers.business-details.view';
export const DECIDE_PERMISSION = 'identity.seller-access.approve';
/** `sellers.seller-settings.edit`: the seller's settings, such as May propose categories (SEL-26). */
export const SETTINGS_EDIT_PERMISSION = 'sellers.seller-settings.edit';
export const CHECK_PERMISSION = 'sellers.seller-file.review';

export interface ReviewContent {
  readonly storeName: string;
  readonly businessName: string;
  readonly phone: string;
  readonly contactEmail: string | null;
  readonly address: Readonly<Record<string, string>>;
  readonly registeredAddress: Readonly<Record<string, string>> | null;
  readonly identifier: {
    readonly scheme: string;
    readonly value: string;
    readonly display: string;
  } | null;
  readonly registeredForIndirectTax: boolean | null;
}

export interface ReviewRevision {
  readonly id: string;
  readonly kind: string;
  readonly revisionNo: number;
  readonly status: string;
  readonly createdAt: string;
  readonly serviceAreaCode: string;
  /** The English display name of the area; null when the code names no area. */
  readonly serviceAreaName: string | null;
  /**
   * The postcode now falls in no area (ADR-0060 phase 4: an area was archived or dropped it since
   * the submission): approve is refused. The area named is then the one at submission.
   */
  readonly serviceAreaOutside?: boolean;
  readonly operatingTimezone: string;
  /** The GST answer the application carries; null for one older than the question. */
  readonly taxRegistration?: {
    readonly registered: boolean;
    /** `YYYY-MM-DD`; null for a no. */
    readonly effectiveFrom: string | null;
    readonly zone: string;
  } | null;
  readonly registerAtSubmission: {
    readonly outcome: string;
    readonly mismatches: readonly string[];
    readonly checkedAt: string | null;
  };
  /** Claim words found in the store name: a hint for the reviewer, never a refusal. */
  readonly storeNameClaimWords: readonly string[];
  readonly content: ReviewContent;
}

export interface ReviewRegister {
  readonly lookup: 'configured' | 'none';
  readonly state: string;
  readonly mismatches: readonly string[];
  readonly staleReason: string | null;
  readonly checkedAt: string | null;
  readonly blocksApproval: boolean;
  /** The register gives a different GST answer: approve waits until the answer is settled. */
  readonly taxHold?: boolean;
  readonly manualCheck: {
    readonly observedOutcome: string;
    readonly recordedAt: string;
  } | null;
}

export interface ReviewRead {
  readonly sellerId: string;
  readonly access: string;
  /** The details are masked by the API: a few characters of each personal value (phase 4). */
  readonly masked: boolean;
  readonly current: ReviewRevision;
  readonly previous: ReviewRevision | null;
  readonly register: ReviewRegister;
  /** A decision is in flight: approve, reject and the manual check are refused until it settles. */
  readonly decisionInProgress: boolean;
}

/** Starting a reset of the Seller Owner's two-step sign-in (identity slice 12). */
export const OWNER_RESET_PERMISSION = 'identity.seller-account.reset-second-factor';
/** Suspend an approved seller and lift a suspension (identity SEL-07). */
export const SUSPEND_PERMISSION = 'identity.seller-access.suspend';
