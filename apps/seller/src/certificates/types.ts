// The seller's own certificates as the certification API answers them (certification design 7.2;
// own-certificate.dto.ts). Every type name, issuer, form setting and status comes from the API:
// the panel never names a certification type, a Market or a file limit itself.

export const CERTIFICATE_VIEW_PERMISSION = 'certification.own-certificate.view';
export const CERTIFICATE_MANAGE_PERMISSION = 'certification.own-certificate.manage';

/** The list page (Settings › Store › Certificates). */
export const CERTIFICATES_PATH = '/settings/certificates';

export const certificatePath = (certificateId: string): string =>
  `${CERTIFICATES_PATH}/${certificateId}`;

/** What a type asks for, before the start ("See requirements"). */
export const certificateRequirementsPath = (typeCode: string): string =>
  `${CERTIFICATES_PATH}/requirements/${encodeURIComponent(typeCode)}`;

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
  /** The `file` requirement it answers; null, or absent from an older API, for the certificate itself. */
  readonly requirementKey?: string | null;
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
  /** What the type asks besides the certificate, with the answers; absent from an older API. */
  readonly requirements?: CertificateRequirementsState;
}

/** An answer as the API carries it: `true` (confirmation), a text, a local date or a choice key. */
export type CertificateAnswer = boolean | string;

/** The requirements of the published type revision and what the draft answers (PR 1.3). */
export interface CertificateRequirementsState {
  readonly publishedRevisionId: string;
  /** The revision the draft was last saved with; null for a draft older than the requirements. */
  readonly seenRevisionId: string | null;
  /** A submit is refused until the draft is saved with the published revision. */
  readonly changed: boolean;
  /** `added`, `changed` or `removed` per key; empty when only the type's other conditions changed. */
  readonly changes: readonly { readonly key: string; readonly change: string }[];
  /** In the order shown. */
  readonly items: readonly CertificateRequirement[];
  /** By requirement key, only those that still fit; a `file` requirement has documents instead. */
  readonly answers: Readonly<Record<string, CertificateAnswer>>;
}

export interface CertificateDraftSaved {
  readonly certificate: CertificateSummary;
  readonly draft: CertificateDraft;
  /** The answers as stored; absent from an older API. */
  readonly answers?: Readonly<Record<string, CertificateAnswer>>;
  readonly withdrawnSubmissionId: string | null;
}

export interface CertificateIssuerOption {
  readonly issuerId: string;
  readonly displayName: string;
}

/** One thing a type asks for besides the certificate itself (certificate structure PR 1.1a). */
export interface CertificateRequirement {
  readonly key: string;
  /** `confirmation`, `short-text`, `date`, `choice` or `file`. */
  readonly kind: string;
  readonly required: boolean;
  readonly locales: Readonly<
    Record<string, { readonly title: string; readonly help: string | null }>
  >;
  /** Empty unless the kind is `choice`. */
  readonly choices: readonly {
    readonly key: string;
    readonly labels: Readonly<Record<string, string>>;
  }[];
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
  // The conditions of the type (certificate structure PRs 1.1a and 1.1b). An API older than those
  // sends none of them: the type then has no conditions.
  /** What to know before applying, by locale; plain text with line breaks. */
  readonly guides?: Readonly<Record<string, string>>;
  /** In the order shown. */
  readonly requirements?: readonly CertificateRequirement[];
  /** The longest a certificate may run, in months; null is no limit. */
  readonly maxValidityMonths?: number | null;
  /** The fewest days it must have left when it is submitted; null is no limit. */
  readonly minDaysLeft?: number | null;
  /** The business activities that can apply; empty is every seller. */
  readonly eligibleActivityIds?: readonly string[];
  /**
   * Whether this seller can apply for a first certificate of the type: `eligible`, `not-eligible`,
   * or `unknown` when the seller's activities could not be read (the submit then checks them).
   */
  readonly eligibility?: string;
}

/** The business activities in words, for the types that only some activities can apply for. */
export interface CertificateActivities {
  /** The names of the activities the seller has; empty when they could not be read. */
  readonly held: readonly string[];
  /** Activity id to its name; an activity that is no longer offered is absent. */
  readonly names: Readonly<Record<string, string>>;
  /** The member may ask Mondapac for other activities (the Store profile page). */
  readonly canAskForChange: boolean;
}

/** The file limits of the Market's certificate intake (seller certificates PR 1). */
export interface CertificateDocumentLimits {
  readonly mediaTypes: readonly string[];
  /** Bytes of one file. */
  readonly maxBytes: number;
  /** Files on one certificate. */
  readonly maxFiles: number;
  /** Files on one `file` requirement, within `maxFiles`; absent from an older API. */
  readonly maxFilesPerRequirement?: number;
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
/** The longest text answer to a requirement the API takes. */
export const ANSWER_TEXT_MAX = 300;

/**
 * A text the Market wrote per locale, in the panel's language: the exact locale, then its language,
 * then English, then any other. The locale it is in goes on the element (`lang`).
 */
export function marketText<T>(
  texts: Readonly<Record<string, T>> | undefined,
  locale: string,
): { readonly locale: string; readonly text: T } | null {
  const entries = Object.entries(texts ?? {});
  const language = locale.split('-')[0] ?? locale;
  const found =
    entries.find(([key]) => key === locale) ??
    entries.find(([key]) => key === language) ??
    entries.find(([key]) => key.split('-')[0] === language) ??
    entries.find(([key]) => key === 'en') ??
    entries[0];
  return found === undefined ? null : { locale: found[0], text: found[1] };
}

/** The type's name in the panel's language ({@link marketText}), then the code itself. */
export function typeName(
  names: Readonly<Record<string, string>> | undefined,
  code: string,
  locale: string,
): string {
  const pick = marketText(names, locale)?.text;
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
