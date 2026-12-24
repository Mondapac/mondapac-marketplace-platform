import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { RequirementAnswer } from '../../domain/requirement-answer';
import type { SubmissionKind, SubmissionOutcome } from '../../domain/seller-certificate';
import type { IssuerState, SellerCertificationStatus } from '../../domain/validity';

/** An answer to a requirement as it is stored (data design 3.5a); a text is ciphertext. */
export type StoredAnswer =
  | Exclude<RequirementAnswer, { readonly kind: 'short-text' }>
  | { readonly key: string; readonly kind: 'short-text'; readonly textCiphertext: string };

/** The draft columns of the root (data design 3.4); the number and the note are ciphertext. */
export interface StoredDraft {
  readonly issuerId: Id<'Issuer'> | null;
  readonly certificateNumberCiphertext: string | null;
  readonly issueDate: Temporal.PlainDate | null;
  readonly expiryDate: Temporal.PlainDate | null;
  readonly selfDeclared: boolean | null;
  readonly selfDeclarationNoteCiphertext: string | null;
  /** The type revision whose requirements the seller has seen (R8); null for an older draft. */
  readonly typeRevisionId: Id<'CertificationTypeRevision'> | null;
}

/**
 * A draft as a save writes it. `answers` replaces every answer of the draft, which are then of
 * `typeRevisionId`; absent, the stored answers stay (their revision must then stay as well).
 */
export interface DraftWrite extends StoredDraft {
  readonly answers?: readonly StoredAnswer[];
}

/** One seller certificate with what its seller-visible status needs (design 3.3). */
export interface StoredCertificate {
  readonly id: Id<'SellerCertification'>;
  readonly sellerId: Id<'Seller'>;
  readonly typeId: Id<'CertificationType'>;
  readonly typeCode: string;
  readonly status: SellerCertificationStatus;
  readonly pendingSubmissionId: Id<'Submission'> | null;
  readonly pendingKind: SubmissionKind | null;
  readonly approvedSubmissionId: Id<'Submission'> | null;
  /** The boundary stored at approval, for the status display only (never a claim input). */
  readonly approvedBoundaryAt: Temporal.Instant | null;
  /** The seller's zone at approval (the approved decision row), for the status display only. */
  readonly approvedZone: string | null;
  readonly approvedIssuerState: IssuerState | null;
  /** The reminder days of the approved submission's type revision; empty means the Market's. */
  readonly approvedReminderDays: readonly number[];
  /**
   * True while the seller has an open "my issuer is not listed" request of this type (design
   * 3.3 `draft-issuer-not-listed`). A flag only: the request's text never comes with it.
   */
  readonly issuerRequestOpen: boolean;
  /**
   * The decision on the newest submission; null when it is the pending one or there is none
   * (design 3.3 `approved-renewal-changes-needed`).
   */
  readonly latestOutcome: SubmissionOutcome | null;
  /** Submissions ever made: zero means the record can still be deleted. */
  readonly submissionCount: number;
  readonly statusChangedAt: Temporal.Instant;
  readonly lastChangedAt: Temporal.Instant;
  readonly createdAt: Temporal.Instant;
  readonly version: number;
  readonly draft: StoredDraft;
}

/** A decision on a submission, as the seller's own read shows it (design 3.3; ux CS5). */
export interface SubmissionDecisionFacts {
  readonly outcome: SubmissionOutcome;
  readonly reasonCode: string | null;
  /** The reviewer's text for the seller, sealed under the seller's key (`decision-reason-text`). */
  readonly reasonTextCiphertext: string | null;
  readonly withdrawCause: 'edited' | 'cancelled' | 'revoked' | null;
  /** The seller's zone at approval; set exactly on an approval. */
  readonly approvedZone: string | null;
  readonly decidedAt: Temporal.Instant;
}

/** One submission of the seller's own certificate with its decision, for the seller's read. */
export interface SubmissionFacts {
  readonly id: Id<'Submission'>;
  readonly submissionNo: number;
  readonly kind: SubmissionKind;
  readonly issuerId: Id<'Issuer'> | null;
  /** The issuer's public display name; null without an issuer. */
  readonly issuerName: string | null;
  readonly certificateNumberCiphertext: string | null;
  readonly issueDate: Temporal.PlainDate | null;
  readonly expiryDate: Temporal.PlainDate | null;
  readonly submittedAt: Temporal.Instant;
  /** Null while the submission is pending. */
  readonly decision: SubmissionDecisionFacts | null;
}

/** A status change of the record that no submission decision tells (`expired`, `revoked`). */
export interface RecordEventFacts {
  readonly toStatus: 'expired' | 'revoked';
  readonly reasonCode: string | null;
  readonly occurredAt: Temporal.Instant;
}

/**
 * What the seller's own list and read show beyond the record (design 3.3; seller pages design
 * section 13): the issuer's name, the approved submission and the newest one. With `detail`, also
 * the newest submissions and the record's `expired` and `revoked` changes, for the short history.
 * Never an admin's name, account or note.
 */
export interface CertificateViewFacts {
  /** The display name of the draft's issuer; null without one. */
  readonly draftIssuerName: string | null;
  readonly approved: SubmissionFacts | null;
  readonly newest: SubmissionFacts | null;
  /** Detail only (empty otherwise): at most {@link VIEW_RECENT_SUBMISSIONS}, newest first. */
  readonly recent: readonly SubmissionFacts[];
  /** Detail only (empty otherwise): at most {@link VIEW_RECENT_EVENTS}, newest first. */
  readonly events: readonly RecordEventFacts[];
}

/** Submissions the seller's short history reads (design CS5: minimal history). */
export const VIEW_RECENT_SUBMISSIONS = 10;
/** `expired` and `revoked` changes the seller's short history reads. */
export const VIEW_RECENT_EVENTS = 10;

/** One stored file with its place on a draft. The envelope and the key never leave the module. */
export interface StoredDocument {
  readonly id: Id<'UploadedDocument'>;
  readonly position: number;
  readonly mediaType: 'image/jpeg' | 'image/png' | 'application/pdf';
  readonly byteSize: number;
  readonly pageCount: number | null;
  readonly createdAt: Temporal.Instant;
  readonly objectKey: string;
  readonly dataKeyEnvelope: string;
  readonly cleanSha256: Buffer;
  /** True once a submission holds the file (it then stays for the record, never deleted). */
  readonly submitted: boolean;
  /** What the file is for; a seller-certificate submission holds only `seller-certificate` files. */
  readonly purpose: string;
  /** The `file` requirement the file answers; null for a file of the certificate itself. */
  readonly requirementKey: string | null;
}

export interface NewCertificate {
  readonly id: Id<'SellerCertification'>;
  readonly sellerId: Id<'Seller'>;
  readonly typeId: Id<'CertificationType'>;
  /** The revision published when the seller started: the one the form showed; null for none seen. */
  readonly typeRevisionId: Id<'CertificationTypeRevision'> | null;
  readonly now: Temporal.Instant;
}

export interface NewDocument {
  readonly id: Id<'UploadedDocument'>;
  readonly certificateId: Id<'SellerCertification'>;
  readonly expectedVersion: number;
  readonly sellerId: Id<'Seller'>;
  readonly typeId: Id<'CertificationType'>;
  readonly position: number;
  readonly mediaType: StoredDocument['mediaType'];
  readonly byteSize: number;
  readonly pageCount: number | null;
  readonly objectKey: string;
  readonly dataKeyEnvelope: string;
  readonly cleanSha256: Buffer;
  /** The keyed index of the plaintext bytes (design 10.2): 32 bytes, for the reviewer's hint. */
  readonly indexHmac: Uint8Array;
  /** The `file` requirement the file answers and the revision that asks it; null for neither. */
  readonly requirement: {
    readonly typeRevisionId: Id<'CertificationTypeRevision'>;
    readonly key: string;
  } | null;
  readonly now: Temporal.Instant;
}

/** Everything a submit writes in its one unit (design 3.2 row 1; data design 3.5, 3.11, 3.13). */
export interface SubmitWrite {
  readonly certificateId: Id<'SellerCertification'>;
  readonly expectedVersion: number;
  readonly sellerId: Id<'Seller'>;
  readonly typeId: Id<'CertificationType'>;
  readonly typeRevisionId: Id<'CertificationTypeRevision'>;
  readonly submissionId: Id<'Submission'>;
  readonly submissionNo: number;
  readonly kind: SubmissionKind;
  readonly issuerId: Id<'Issuer'> | null;
  readonly certificateNumberCiphertext: string | null;
  readonly issueDate: Temporal.PlainDate | null;
  readonly expiryDate: Temporal.PlainDate | null;
  readonly selfDeclared: boolean | null;
  readonly selfDeclarationNoteCiphertext: string | null;
  readonly contentSchemaVersion: number;
  /** `hmac-sha256:<64 hex>`. */
  readonly contentHash: string;
  /** The keyed index of the normalised certificate number (design 10.2); null without a number. */
  readonly numberIndexHmac: Uint8Array | null;
  readonly submittedZone: string;
  readonly submittedAt: Temporal.Instant;
  readonly submittedByAccountId: Id<'Account'>;
  /** The draft's files in order; each joins the submission at its position (1, 2, ...). */
  readonly documents: readonly {
    readonly id: Id<'UploadedDocument'>;
    /** A `file` requirement of `typeRevisionId`; null for a file of the certificate itself. */
    readonly requirementKey: string | null;
  }[];
  /** The answers to the requirements of `typeRevisionId`, sealed for the submission. */
  readonly answers: readonly StoredAnswer[];
  readonly fromStatus: SellerCertificationStatus;
  readonly toStatus: SellerCertificationStatus;
  readonly historyId: Id<'CertificationHistory'>;
}

/** Everything a withdrawal writes (design 3.2 row 2; data design 3.6, 3.13). */
export interface WithdrawWrite {
  readonly certificateId: Id<'SellerCertification'>;
  readonly expectedVersion: number;
  readonly submissionId: Id<'Submission'>;
  readonly cause: 'edited' | 'cancelled' | 'revoked';
  /**
   * Withdraw by edit (cause `edited`, design 3.2 row 2): the new draft, written in the same
   * statement as the root's pointer, so the edit and the withdrawal are one version step.
   */
  readonly draft?: DraftWrite;
  readonly accountId: Id<'Account'>;
  readonly decidedAt: Temporal.Instant;
  readonly fromStatus: SellerCertificationStatus;
  readonly toStatus: SellerCertificationStatus;
  readonly historyId: Id<'CertificationHistory'>;
}

/**
 * The seller's certificates, their draft, files, submissions and history, on the tables of
 * `certification` (data design 3.4 to 3.13). Every method runs in the open unit of its caller and
 * takes the seller id from the caller's actor, never from a request: a certificate of another
 * seller is the same `null` as an unknown id. A write that finds the root's version moved throws
 * `StaleAggregateError`.
 */
export interface SellerCertificateRepository {
  /** Inserts a draft record; `certificate.exists` when the seller has an open one of the type (T1). */
  add(market: MarketContext, certificate: NewCertificate): Promise<'certificate.exists' | null>;
  findOwn(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    id: Id<'SellerCertification'>,
  ): Promise<StoredCertificate | null>;
  /** Newest first (created, then id), after the given id; at most `limit`. */
  listOwn(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    page: { readonly afterId: Id<'SellerCertification'> | null; readonly limit: number },
  ): Promise<readonly StoredCertificate[]>;
  saveDraft(
    market: MarketContext,
    id: Id<'SellerCertification'>,
    expectedVersion: number,
    draft: DraftWrite,
    now: Temporal.Instant,
  ): Promise<void>;
  /** The answers of the draft, of the revision its `typeRevisionId` names. */
  listAnswers(
    market: MarketContext,
    certificateId: Id<'SellerCertification'>,
  ): Promise<readonly StoredAnswer[]>;
  /**
   * Removes a record that never had a submission, with its draft answers, its draft links and its
   * files (no submission can hold them); false when it has a submission.
   */
  deleteNeverSubmitted(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    id: Id<'SellerCertification'>,
  ): Promise<boolean>;
  /** The files of the draft in order. */
  listDocuments(
    market: MarketContext,
    certificateId: Id<'SellerCertification'>,
  ): Promise<readonly StoredDocument[]>;
  /** A file that belongs to the seller and to the certificate's draft or one of its submissions. */
  findDocumentForRead(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    certificateId: Id<'SellerCertification'>,
    documentId: Id<'UploadedDocument'>,
  ): Promise<StoredDocument | null>;
  /** Inserts the file, its keyed index row and its draft link and moves the root's version. */
  addDocument(market: MarketContext, document: NewDocument): Promise<void>;
  /**
   * Takes a file off the draft and moves the root's version. A file no submission holds is
   * deleted ('deleted'); one a submission holds only leaves the draft ('unlinked'); 'missing' when
   * it is not on the draft.
   */
  removeDocument(
    market: MarketContext,
    certificateId: Id<'SellerCertification'>,
    documentId: Id<'UploadedDocument'>,
    expectedVersion: number,
    now: Temporal.Instant,
  ): Promise<'deleted' | 'unlinked' | 'missing'>;
  /**
   * The view facts of the seller's own certificates, by record id, in a few bounded statements
   * (one per kind, never one per record). `detail` takes exactly one record (it throws otherwise). Every statement is filtered by the seller id; a record
   * of another seller has no entry.
   */
  viewFacts(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    certificates: readonly StoredCertificate[],
    options: { readonly detail: boolean },
  ): Promise<ReadonlyMap<string, CertificateViewFacts>>;
  submit(market: MarketContext, write: SubmitWrite): Promise<void>;
  withdraw(market: MarketContext, write: WithdrawWrite): Promise<void>;
  /**
   * Adds `bytes` to the seller's draft quota when the sum stays within `limit`: one guarded
   * statement, so two uploads cannot both pass (data design 3.12).
   */
  reserveQuota(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    bytes: number,
    limit: number,
    now: Temporal.Instant,
  ): Promise<boolean>;
  releaseQuota(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    bytes: number,
    now: Temporal.Instant,
  ): Promise<void>;
}

export const SELLER_CERTIFICATE_REPOSITORY = Symbol('CERTIFICATION_SELLER_CERTIFICATE_REPOSITORY');
