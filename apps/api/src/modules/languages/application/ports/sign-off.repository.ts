import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { LegalPage } from '../../domain/publish-gate';

/** A lawyer's sign-off of one legal page's translation (insert-only; the newest counts). */
export interface LegalSignOffRecord {
  readonly id: Id<'LegalSignOff'>;
  readonly languageId: Id<'MarketLanguage'>;
  readonly language: string;
  readonly page: LegalPage;
  readonly lawyerName: string;
  /** The date on the lawyer's approval. */
  readonly signedOn: Temporal.PlainDate;
  readonly englishFingerprint: string;
  /** The page's Reviewed translation in the language it was signed against. */
  readonly translationFingerprint: string;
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
 * The gate's sign-offs (`languages.legal_sign_offs`, `languages.native_reviews`), insert-only and
 * scoped by the Market. Writes run in the caller's open read-write unit.
 */
export interface SignOffRepository {
  /** The newest sign-off of each legal page of one language row (at most one per page). */
  newestLegal(
    market: MarketContext,
    languageId: Id<'MarketLanguage'>,
  ): Promise<readonly LegalSignOffRecord[]>;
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
