// Answers of GET certification/admin/seller-certificates/:id and the bodies of its writes
// (apps/api certification own-certificate.dto.ts, seller-certificate-review-read.use-case.ts).

export const REVIEW_PERMISSION = 'certification.seller-certificate.review';
export const APPROVE_PERMISSION = 'certification.seller-certificate.approve';
export const REVOKE_PERMISSION = 'certification.seller-certificate.revoke';
export const HISTORY_PERMISSION = 'certification.document.view';
/** The longest issuer reference the API keeps (the domain's own limit). */
export const CONFIRMATION_REFERENCE_MAX = 500;
export const API_CERTIFICATES = 'certification/admin/seller-certificates';
export const REASON_TEXT_MAX = 1000;

export type CheckResultCode = 'done' | 'problem' | 'not-applicable';

export interface ReviewCheck {
  readonly code: string;
  readonly required: boolean;
  /** The admin's words of an extra check of the type; null for a check of the Market. */
  readonly text?: string | null;
  readonly result: CheckResultCode | null;
  readonly recordedAt: string | null;
}

export interface ReviewReason {
  readonly code: string;
  readonly check: string | null;
  readonly nextStep: string;
}

/** One thing the submission's own type revision asked, with the seller's answer. */
export interface ReviewRequirement {
  readonly key: string;
  readonly kind: string;
  readonly required: boolean;
  readonly locales: Readonly<Record<string, { readonly title: string }>>;
  readonly choices: readonly {
    readonly key: string;
    readonly labels: Readonly<Record<string, string>>;
  }[];
  readonly answered: boolean;
  /** Null without an answer, for a file, and for a text that can no longer be opened. */
  readonly answer: string | boolean | null;
}

export interface ReviewDocument {
  readonly documentId?: string;
  readonly position?: number;
  readonly mediaType?: string;
  readonly byteSize?: number;
  readonly pageCount?: number | null;
  /** The file requirement it answers; null for a file of the certificate itself. */
  readonly requirementKey?: string | null;
}

export interface ReviewPage {
  readonly certificate: {
    readonly certificateId: string;
    readonly sellerId: string;
    readonly typeCode: string;
    readonly status: string;
    /** The version a decision must name. */
    readonly version: number;
    readonly createdAt: string;
  };
  readonly submission: {
    readonly submissionId: string;
    readonly submissionNo: number;
    readonly kind: string;
    readonly pending: boolean;
    readonly verificationMode: string;
    readonly requiresDocument: boolean;
    readonly requiresExpiry: boolean;
    readonly issuer: {
      readonly issuerId: string;
      readonly displayName: string;
      readonly state: string;
      /** The issuer's registered contact channels still in use; the confirmation names one. */
      readonly channels?: readonly {
        readonly channelId: string;
        readonly kind: string;
        readonly value: string;
      }[];
    } | null;
    readonly certificateNumber: string | null;
    readonly issueDate: string | null;
    readonly expiryDate: string | null;
    readonly selfDeclared: boolean | null;
    readonly selfDeclarationNote: string | null;
    readonly submittedZone: string;
    readonly submittedAt: string;
    /** Absent from an API node older than the answers. */
    readonly requirements?: readonly ReviewRequirement[];
  };
  readonly documents: readonly ReviewDocument[];
  readonly checks: readonly ReviewCheck[];
  readonly scope: {
    readonly location: string | null;
    readonly scope: string | null;
    readonly recordedAt: string;
  } | null;
  readonly confirmation: {
    readonly confirmedOn: string;
    readonly recordedAt: string;
  } | null;
  readonly reasons: {
    readonly 'changes-requested'?: readonly ReviewReason[];
    readonly declined?: readonly ReviewReason[];
    readonly revoked?: readonly ReviewReason[];
  };
  readonly duplicateHints: readonly {
    readonly kind: 'number' | 'file';
    readonly certificateId: string;
    readonly storeName: string | null;
  }[];
  readonly business: {
    readonly status: 'ok' | 'not-found' | 'denied' | 'unavailable';
    readonly businessName?: string;
    readonly storeName?: string;
  };
  readonly history: readonly {
    readonly fromStatus: string | null;
    readonly toStatus: string;
    readonly occurredAt: string;
    readonly actorKind: string;
    readonly reasonCode: string | null;
  }[];
  readonly decision: {
    readonly outcome: string;
    readonly reasonCode: string | null;
    readonly decidedAt: string;
  } | null;
}

/** One change of the full history (GET .../history), newest first. */
export interface HistoryEntry {
  readonly id: string;
  readonly fromStatus: string | null;
  readonly toStatus: string;
  readonly actorKind: string;
  readonly reasonCode: string | null;
  readonly reasonLabel: string | null;
  readonly note: string | null;
  readonly occurredAt: string;
}

export interface HistoryPage {
  readonly entries: readonly HistoryEntry[];
  readonly nextBeforeId: string | null;
}
