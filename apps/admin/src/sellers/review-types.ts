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
  /** By when the seller was promised an answer; null when none was. Absent from an older API. */
  readonly reviewDueAt?: string | null;
  /** The promised day is over in the zone of the store. */
  readonly answerLate?: boolean;
  readonly serviceAreaCode: string;
  /** The English display name of the area; null when the code names no area. */
  readonly serviceAreaName: string | null;
  /**
   * The postcode now falls in no area (ADR-0060 phase 4: an area was archived or dropped it since
   * the submission): approve is refused. The area named is then the one at submission.
   */
  readonly serviceAreaOutside?: boolean;
  /** The area takes no new sellers now. A warning: approve does not refuse it. */
  readonly serviceAreaClosed?: boolean;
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
  /** The seller confirmed the register's name instead of typing one. Absent from an older API. */
  readonly businessNameFromRegister?: boolean;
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

/** One accepted document: which version, and when. */
export interface ReviewAcceptance {
  readonly versionNo: number;
  readonly acceptedAt: string;
}

/** What the seller agreed to with the application (VER-11). */
export interface ReviewAgreement {
  readonly state: 'none' | 'hidden' | 'unavailable' | 'missing' | 'recorded';
  readonly sellerTerms: ReviewAcceptance | null;
  readonly licenceStatement: ReviewAcceptance | null;
  readonly detailsStatementVersionNo: number | null;
}

/** The parts and reasons of the API (sellers `domain/changes-request.ts`), in the form's order. */
export const CHANGE_PARTS = [
  'store-name',
  'business-name',
  'phone',
  'contact-email',
  'tax-registration',
  'activity',
  'address',
  'registered-address',
  'timezone',
  'identifier',
  'slug',
] as const;
export type ChangePart = (typeof CHANGE_PARTS)[number];
export const CHANGE_REASONS = [
  'incomplete',
  'incorrect',
  'unclear',
  'not-confirmed',
  'not-allowed',
  'other',
] as const;
/** What a reviewer asked the seller to change, on this submission or on an earlier one. */
export interface RequestedChanges {
  readonly requestedAt: string;
  readonly changes: readonly {
    readonly part: string;
    readonly reason: string;
    /** Null when there is none, and in a masked answer. */
    readonly note: string | null;
  }[];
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
  /** Absent from an older API, as is `changesRequested`. */
  readonly agreement?: ReviewAgreement;
  readonly changesRequested?: RequestedChanges | null;
}

/** Starting a reset of the Seller Owner's two-step sign-in (identity slice 12). */
/** Login as Seller: open the panel of an approved seller, view only (SEL-08). */
export const OPEN_PANEL_PERMISSION = 'identity.seller-panel.open';
export const OWNER_RESET_PERMISSION = 'identity.seller-account.reset-second-factor';
/** Suspend an approved seller and lift a suspension (identity SEL-07). */
export const SUSPEND_PERMISSION = 'identity.seller-access.suspend';
