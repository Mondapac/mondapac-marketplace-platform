import type { CallContext, Id, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import type {
  DocumentRefusal,
  DocumentType,
  InspectedDocument,
} from '../../../../platform/documents/document';
import type { AdviserTopic } from '../../contracts/adviser-topics.contract';
import type { AnswerContent, AnswerStatus } from '../../domain/adviser-answer';

export interface AnswerRecord extends AnswerContent {
  readonly id: Id<'TaxAdviserAnswer'>;
  readonly status: AnswerStatus;
  readonly version: number;
  readonly createdAt: Temporal.Instant;
  readonly createdBy: Id<'Account'>;
  readonly recordedAt: Temporal.Instant | null;
  readonly recordedBy: Id<'Account'> | null;
  readonly recordReason: string | null;
  readonly endedAt: Temporal.Instant | null;
  readonly endedBy: Id<'Account'> | null;
  readonly withdrawReason: string | null;
  /** Whether there is a letter whose content is still kept; false after its retention period. */
  readonly letterStored: boolean;
}

/** One write of a stored answer: the row at the version the admin saw, who and when. */
export interface AnswerStamp {
  readonly id: Id<'TaxAdviserAnswer'>;
  readonly at: Temporal.Instant;
  readonly by: Id<'Account'>;
}

/** The stored answers; every method runs in the open unit. A write on a changed row throws stale. */
export interface AdviserAnswerRepository {
  /** Newest first. */
  list(market: MarketContext, limit: number): Promise<readonly AnswerRecord[]>;
  /** The drafts and the recorded answers: at most two per topic. */
  current(market: MarketContext): Promise<readonly AnswerRecord[]>;
  find(market: MarketContext, id: Id<'TaxAdviserAnswer'>): Promise<AnswerRecord | null>;
  /** Those of `topics` whose recorded answer is `confirmed`. */
  confirmed(
    market: MarketContext,
    topics: readonly AdviserTopic[],
  ): Promise<ReadonlySet<AdviserTopic>>;
  insertDraft(market: MarketContext, draft: AnswerContent & AnswerStamp): Promise<void>;
  removeDraft(market: MarketContext, id: Id<'TaxAdviserAnswer'>): Promise<void>;
  record(market: MarketContext, change: AnswerStamp & { readonly reason: string }): Promise<void>;
  /** Ends a recorded answer: withdrawn with a reason, or replaced (a null reason). */
  end(
    market: MarketContext,
    change: AnswerStamp & { readonly reason: string | null },
  ): Promise<void>;
}

export interface VaultedLetter {
  readonly objectKey: string;
  readonly dataKeyEnvelope: string;
  readonly storedSha256: Uint8Array;
}

export interface AdviserLetter extends VaultedLetter {
  readonly id: Id<'TaxAdviserLetter'>;
  readonly mediaType: DocumentType;
  readonly byteSize: number;
  readonly uploadedBy: Id<'Account'>;
  readonly uploadedAt: Temporal.Instant;
  readonly purgedAt: Temporal.Instant | null;
}

/** The rows of the letters; every method runs in the open unit. */
export interface AdviserLetterRepository {
  add(market: MarketContext, letter: AdviserLetter): Promise<void>;
  find(market: MarketContext, id: Id<'TaxAdviserLetter'>): Promise<AdviserLetter | null>;
  /** Whether any answer, of any status, names it. */
  isUsed(market: MarketContext, id: Id<'TaxAdviserLetter'>): Promise<boolean>;
  /** Removes the row of a letter no answer names; false when one took it meanwhile. */
  removeUnused(market: MarketContext, id: Id<'TaxAdviserLetter'>): Promise<boolean>;
  unusedBefore(
    market: MarketContext,
    before: Temporal.Instant,
    limit: number,
  ): Promise<readonly AdviserLetter[]>;
  /** Letters whose every answer ended before the instant, with content still stored. */
  endedBefore(
    market: MarketContext,
    before: Temporal.Instant,
    limit: number,
  ): Promise<readonly AdviserLetter[]>;
  /** False when it was marked already. */
  markPurged(
    market: MarketContext,
    id: Id<'TaxAdviserLetter'>,
    at: Temporal.Instant,
  ): Promise<boolean>;
}

/** Type by content, malware scan (no scanner or no clean answer: refused), pictures written anew. */
export interface AdviserLetterIntake {
  inspect(bytes: Buffer): Promise<Result<InspectedDocument, DocumentRefusal>>;
}

export interface AdviserLetterVault {
  /** Encrypts the letter under a key of its own, made here: in the open unit. Stores nothing yet. */
  seal(
    market: MarketContext,
    id: Id<'TaxAdviserLetter'>,
    plain: Buffer,
  ): Promise<VaultedLetter & { readonly stored: Buffer }>;
  put(objectKey: string, stored: Buffer): Promise<void>;
  /** Null when the object or its key is gone; throws when its bytes are not the stored ones. */
  open(
    market: MarketContext,
    id: Id<'TaxAdviserLetter'>,
    letter: VaultedLetter,
  ): Promise<Buffer | null>;
  /** Makes the letter unreadable for ever, in the open unit. */
  forget(market: MarketContext, id: Id<'TaxAdviserLetter'>): Promise<void>;
  discard(objectKey: string): Promise<void>;
}

/** What the Market's configuration and its law and tax rules say beside the answers. */
export interface AdviserPolicy {
  /**
   * The topics whose reader is switched on by its own setting. Both locks are needed: an open topic
   * changes nothing until its reader is on, and a topic nothing reads yet is never in the set. Asked
   * outside any unit.
   */
  switchedOn(context: CallContext): Promise<ReadonlySet<AdviserTopic>>;
  /** Days the content of a letter is kept after its last answer ended; null keeps it. */
  letterRetentionDays(market: MarketContext): number | null;
}

export const ADVISER_ANSWER_REPOSITORY = Symbol('ADVISER_ANSWER_REPOSITORY');
export const ADVISER_LETTER_REPOSITORY = Symbol('ADVISER_LETTER_REPOSITORY');
export const ADVISER_LETTER_INTAKE = Symbol('ADVISER_LETTER_INTAKE');
export const ADVISER_LETTER_VAULT = Symbol('ADVISER_LETTER_VAULT');
export const ADVISER_POLICY = Symbol('ADVISER_POLICY');
