import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { SignedEnglish } from '../../domain/publish-gate';

/** A lawyer's sign-off of the Market's legal pages (insert-only; the newest counts). */
export interface LegalSignOffRecord {
  readonly id: Id<'LegalSignOff'>;
  readonly lawyerName: string;
  /** The date on the lawyer's approval. */
  readonly signedOn: Temporal.PlainDate;
  /** The English of each page it was signed for. */
  readonly pages: SignedEnglish;
  readonly fileKey: string;
  readonly fileSha256: Buffer;
  readonly fileSize: number;
  readonly createdAt: Temporal.Instant;
  readonly createdBy: Id<'Account'>;
}

/** The native reviewer's one-time sign-off of a language. */
export interface NativeReviewRecord {
  readonly id: Id<'NativeReview'>;
  readonly languageId: Id<'MarketLanguage'>;
  readonly language: string;
  readonly reviewer: Id<'Account'>;
  readonly signedAt: Temporal.Instant;
}

/**
 * The gate's sign-offs (`languages.site_legal_sign_offs`, `languages.native_reviews`), insert-only
 * and scoped by the Market. Writes run in the caller's open read-write unit.
 */
export interface SignOffRepository {
  /** The Market's newest sign-off of its legal pages. */
  newestLegal(market: MarketContext): Promise<LegalSignOffRecord | null>;
  findLegal(market: MarketContext, id: Id<'LegalSignOff'>): Promise<LegalSignOffRecord | null>;
  addLegal(market: MarketContext, record: LegalSignOffRecord): Promise<void>;
  nativeReview(
    market: MarketContext,
    languageId: Id<'MarketLanguage'>,
  ): Promise<NativeReviewRecord | null>;
  /** False when the language row already has one (nothing written). */
  addNativeReview(market: MarketContext, record: NativeReviewRecord): Promise<boolean>;
}

export const SIGN_OFF_REPOSITORY = Symbol('SIGN_OFF_REPOSITORY');
