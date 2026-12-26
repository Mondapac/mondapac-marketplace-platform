import type { CallContext, Id, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import type { TaxEvidenceType } from '../../domain/tax-registration-change';
import type { SellerKeyDestroyed } from './seller-file-cipher';

// The evidence files of a tax registration change (ADR-0073 decision 10.4): private, encrypted under
// the seller's key, scanned before anything is kept, and gone after the Market's retention period.

/** The largest upload: 5 MiB. */
export const MAX_TAX_EVIDENCE_BYTES = 5 * 1024 * 1024;
/** Files one change may carry (CHECK tax_registration_drafts_evidence_check). */
export const MAX_TAX_EVIDENCE_FILES = 5;
/** A file that no change took is removed after this. */
export const UNUSED_TAX_EVIDENCE_HOURS = 24;

/** Why a file was not accepted: codes only. */
export type TaxEvidenceRefusal = {
  readonly code:
    | 'file.unsupported-type'
    | 'file.too-large'
    | 'file.too-many-pixels'
    | 'file.unreadable'
    | 'file.password-protected'
    | 'file.busy'
    | 'file.infected'
    | 'file.scan-unavailable';
};

/** Type by content, malware scan (no scanner or no clean answer: refused), pictures written anew. */
export interface TaxEvidenceIntake {
  inspect(
    bytes: Buffer,
  ): Promise<
    Result<{ readonly mediaType: TaxEvidenceType; readonly bytes: Buffer }, TaxEvidenceRefusal>
  >;
}

export interface VaultedTaxEvidence {
  readonly objectKey: string;
  readonly dataKeyEnvelope: string;
  readonly storedSha256: Uint8Array;
}

export interface TaxEvidenceVault {
  /** Encrypts the file; nothing is stored yet, so that its row can come first. */
  seal(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    id: Id<'TaxEvidenceFile'>,
    plain: Buffer,
  ): Promise<Result<VaultedTaxEvidence & { readonly stored: Buffer }, SellerKeyDestroyed>>;
  put(objectKey: string, stored: Buffer): Promise<void>;
  /** Null when the object is gone; throws when its bytes are not the ones that were stored. */
  open(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    file: VaultedTaxEvidence,
  ): Promise<Result<Buffer | null, SellerKeyDestroyed>>;
  discard(objectKey: string): Promise<void>;
}

export interface TaxEvidenceFile extends VaultedTaxEvidence {
  readonly id: Id<'TaxEvidenceFile'>;
  readonly sellerId: Id<'Seller'>;
  readonly changeId: Id<'TaxRegistrationChange'> | null;
  readonly mediaType: TaxEvidenceType;
  readonly byteSize: number;
  readonly uploadedBy: Id<'Account'>;
  readonly uploadedAt: Temporal.Instant;
  readonly purgedAt: Temporal.Instant | null;
}

/** The rows of the files; every method runs in the open unit. */
export interface TaxEvidenceRepository {
  add(market: MarketContext, file: TaxEvidenceFile): Promise<void>;
  find(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    ids: readonly Id<'TaxEvidenceFile'>[],
  ): Promise<readonly TaxEvidenceFile[]>;
  ofChanges(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    changeIds: readonly Id<'TaxRegistrationChange'>[],
  ): Promise<readonly TaxEvidenceFile[]>;
  /** Gives the account's unused files to a change; answers how many it took. */
  attach(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    ids: readonly Id<'TaxEvidenceFile'>[],
    accountId: Id<'Account'>,
    changeId: Id<'TaxRegistrationChange'>,
  ): Promise<number>;
  /** Removes the row of a file no change has; false when one took it meanwhile. */
  removeUnused(market: MarketContext, id: Id<'TaxEvidenceFile'>): Promise<boolean>;
  unusedBefore(
    market: MarketContext,
    before: Temporal.Instant,
    limit: number,
  ): Promise<readonly TaxEvidenceFile[]>;
  /**
   * Files whose period ended (or was corrected) before the instant; for one confirmed at sign-up
   * that never became a period, the time of the change counts.
   */
  endedBefore(
    market: MarketContext,
    before: Temporal.Instant,
    limit: number,
  ): Promise<readonly TaxEvidenceFile[]>;
  /** False when it was marked already. */
  markPurged(
    market: MarketContext,
    id: Id<'TaxEvidenceFile'>,
    at: Temporal.Instant,
  ): Promise<boolean>;
}

/** Days a Market keeps the evidence after its period ended; null keeps it, also on hold or unreadable. */
export interface TaxEvidencePolicy {
  /** In a unit of its own, so before the caller's. */
  retentionDays(context: CallContext): Promise<number | null>;
}

export const TAX_EVIDENCE_INTAKE = Symbol('TAX_EVIDENCE_INTAKE');
export const TAX_EVIDENCE_VAULT = Symbol('TAX_EVIDENCE_VAULT');
export const TAX_EVIDENCE_REPOSITORY = Symbol('TAX_EVIDENCE_REPOSITORY');
export const TAX_EVIDENCE_POLICY = Symbol('TAX_EVIDENCE_POLICY');
