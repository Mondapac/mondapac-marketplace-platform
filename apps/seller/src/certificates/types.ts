// The seller's own certificates as the certification API answers them (certification design 7.2;
// own-certificate.dto.ts). Every type name, issuer, form setting and status comes from the API:
// the panel never names a certification type, a Market or a file limit itself.

export const CERTIFICATE_VIEW_PERMISSION = 'certification.own-certificate.view';
export const CERTIFICATE_MANAGE_PERMISSION = 'certification.own-certificate.manage';

/** The list page (Settings › Store › Certificates). */
export const CERTIFICATES_PATH = '/settings/certificates';

export const certificatePath = (certificateId: string): string =>
  `${CERTIFICATES_PATH}/${certificateId}`;

/** A draft's form with "My issuer isn't listed" already open ("Suggest an issuer"). */
export const certificateSuggestIssuerPath = (certificateId: string): string =>
  `${certificatePath(certificateId)}?suggest-issuer=1`;

/** The type needs an issuer and none is approved: a certificate of it cannot be submitted yet. */
export const lacksIssuer = (type: CertificateTypeOption): boolean =>
  type.requiresIssuerRegistry && type.issuers.length === 0;

/**
 * The form of a certificate that is no longer a draft (design 7.2): a correction, a renewal, a
 * replacement or an edit while it is under review. A draft's form is the certificate's own page.
 */
export const certificateEditPath = (certificateId: string): string =>
  `${certificatePath(certificateId)}/edit`;

/** The review page before submitting (design section 8, CS4). */
export const certificateReviewPath = (certificateId: string): string =>
  `${certificatePath(certificateId)}/review`;

/** One file of a certificate, as the relay serves it: always an attachment, never shown inline. */
export const certificateDocumentPath = (certificateId: string, documentId: string): string =>
  `/api/certification/seller/certificates/${certificateId}/documents/${documentId}`;

/** The seller-visible statuses (certification design 3.3; ux.md 3.2). */
export const CERTIFICATE_STATUSES = [
  'draft',
  'draft-issuer-not-listed',
  'awaiting-review',
  'changes-needed',
  'declined',
  'approved',
  'approved-expiring',
  'approved-renewal-pending',
  'approved-renewal-changes-needed',
  'expired',
  'expired-renewal-pending',
  'revoked',
  'issuer-not-recognised',
] as const;
export type CertificateStatus = (typeof CERTIFICATE_STATUSES)[number];

export interface CertificateSummary {
  readonly certificateId: string;
  readonly typeCode: string;
  /** A seller-visible status; a code this panel does not know is shown as "unknown". */
  readonly status: string;
  readonly recordStatus: string;
  readonly submitBy: string | null;
  readonly editable: boolean;
  readonly deletable: boolean;
  readonly withdrawable: boolean;
  readonly createdAt: string;
  readonly lastChangedAt: string;
  /** Sent once the server adds them (seller certificates PR 1); "—" until then. */
  readonly issuerName?: string | null;
  readonly validUntil?: string | null;
  /** The day to submit a renewal by (a local date); null without an approved expiry. */
  readonly renewalSubmitBy?: string | null;
  /** Whole local days to `validUntil`: 0 on the last day, negative once expired. */
  readonly daysLeft?: number | null;
  /** The expiry banner's tone (`info`, `attention`, `critical`), set by the API; null for none. */
  readonly bannerTone?: string | null;
}

export interface CertificateList {
  readonly certificates: readonly CertificateSummary[];
  readonly nextAfterId: string | null;
}

export interface CertificateDraft {
  readonly issuerId: string | null;
  readonly certificateNumber: string | null;
  readonly issueDate: string | null;
  readonly expiryDate: string | null;
  readonly selfDeclared: boolean | null;
  readonly selfDeclarationNote: string | null;
}

export interface CertificateDocument {
  readonly documentId: string;
  readonly position: number;
  readonly mediaType: string;
  readonly byteSize: number;
  readonly pageCount: number | null;
  readonly createdAt: string;
}

/** The latest decision the seller has to act on (changes needed, declined, revoked). */
export interface CertificateDecision {
  /** `changes-requested`, `declined` or `revoked`. */
  readonly outcome: string;
  readonly reasonCode: string | null;
  /** The Market's plain words for the reason; null once the code left the Market's list. */
  readonly reasonLabel: string | null;
  /** A key of the seller's next step (the panel's words); null when there is none. */
  readonly nextStep: string | null;
  /** The reviewer's text to the seller: plain text, always rendered inert. */
  readonly reasonText: string | null;
  readonly decidedAt: string;
}

/** One line of the seller's short history: never who, never a note. */
export interface CertificateHistoryEntry {
  /** `submitted`, `submitted-again`, `renewal-submitted`, `approved`, `changes-requested`, ... */
  readonly event: string;
  readonly reasonLabel: string | null;
  readonly at: string;
}

/** The approved submission's values: beside a renewal, the certificate in force. */
export interface CertificateInForce {
  readonly issuerId: string | null;
  readonly issuerName: string | null;
  readonly certificateNumber: string | null;
  readonly issueDate: string | null;
  readonly expiryDate: string | null;
  readonly approvedAt: string | null;
}

export interface CertificateDetail {
  readonly certificate: CertificateSummary;
  readonly draft: CertificateDraft;
  readonly documents: readonly CertificateDocument[];
  /** Sent by the server since seller certificates PR 1; absent from an older API. */
  readonly decision?: CertificateDecision | null;
  readonly history?: readonly CertificateHistoryEntry[];
  readonly inForce?: CertificateInForce | null;
}

export interface CertificateDraftSaved {
  readonly certificate: CertificateSummary;
  readonly draft: CertificateDraft;
  readonly withdrawnSubmissionId: string | null;
}

export interface CertificateIssuerOption {
  readonly issuerId: string;
  readonly displayName: string;
}

export interface CertificateTypeOption {
  readonly code: string;
  /** The type's name by locale code, as the Market set it. */
  readonly names: Readonly<Record<string, string>>;
  /** `THIRD_PARTY_DOCUMENT` or `SELF_DECLARATION`; a mode this panel does not know reads as a document. */
  readonly verificationMode: string;
  readonly requiresIssuerRegistry: boolean;
  readonly requiresDocument: boolean;
  readonly requiresExpiry: boolean;
  readonly issuers: readonly CertificateIssuerOption[];
}

/** The file limits of the Market's certificate intake (seller certificates PR 1). */
export interface CertificateDocumentLimits {
  readonly mediaTypes: readonly string[];
  /** Bytes of one file. */
  readonly maxBytes: number;
  /** Files on one certificate. */
  readonly maxFiles: number;
  /** Pages of one PDF. */
  readonly maxPdfPages: number;
  readonly draftQuotaBytes: number;
}

export interface CertificateOptions {
  readonly types: readonly CertificateTypeOption[];
  /** Absent only from an API older than seller certificates PR 1; the panel then checks nothing itself. */
  readonly documentLimits?: CertificateDocumentLimits;
}

/** The answer to a file upload: the stored file. */
export interface CertificateDocumentUploaded extends CertificateDocument {
  readonly withdrawnSubmissionId: string | null;
}

/** The answer to a submit. */
export interface CertificateSubmitted {
  readonly certificateId: string;
  readonly submissionId: string;
  readonly kind: string;
  readonly submittedAt: string;
}

/** The longest issuer name an issuer request takes. */
export const ISSUER_REQUEST_NAME_MAX = 200;

/** The longest certificate number the API takes. */
export const CERTIFICATE_NUMBER_MAX = 64;
/** The longest self-declaration note the API takes. */
export const DECLARATION_NOTE_MAX = 1000;

/**
 * The type's name in the panel's language: the exact locale, then its language, then English,
 * then any name the Market gave, then the code itself.
 */
export function typeName(
  names: Readonly<Record<string, string>> | undefined,
  code: string,
  locale: string,
): string {
  if (names === undefined) return code;
  const language = locale.split('-')[0] ?? locale;
  const pick =
    names[locale] ??
    names[language] ??
    Object.entries(names).find(([key]) => key.split('-')[0] === language)?.[1] ??
    names['en'] ??
    Object.values(names)[0];
  return typeof pick === 'string' && pick.trim() !== '' ? pick : code;
}

/**
 * The seller account's state beside the certificates (CERT-12: the account and a certificate are
 * two states, never one). Before approval the account setup's own status says where it stands.
 */
export type SellerAccountState =
  | 'approved'
  | 'details-incomplete'
  | 'ready'
  | 'outside-area'
  | 'awaiting-review'
  | 'changes-needed'
  | 'not-approved';
