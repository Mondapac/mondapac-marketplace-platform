import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PreviewSurface } from '../../domain/preview';

/** One staff preview (`languages.preview_sessions`). The secrets themselves are never kept. */
export interface PreviewSessionRecord {
  readonly id: Id<'LanguagePreview'>;
  readonly language: string;
  /** Where the preview is shown; its link and cookie are worth nothing on another surface. */
  readonly surface: PreviewSurface;
  readonly adminAccountId: Id<'Account'>;
  readonly adminSessionId: Id<'Session'>;
  readonly createdAt: Temporal.Instant;
  readonly expiresAt: Temporal.Instant;
  readonly redeemedAt: Temporal.Instant | null;
  readonly endedAt: Temporal.Instant | null;
}

/**
 * The staff previews of a Market, always scoped by the Market and, for a secret, by the surface it was
 * made for. Each secret is found by its SHA-256
 * (32 bytes) only.
 */
export interface PreviewSessionRepository {
  add(market: MarketContext, record: PreviewSessionRecord, tokenHash: Uint8Array): Promise<void>;
  /**
   * Redeems a link once: in one statement, sets the cookie hash and the redeem time of the preview
   * whose token hash this is, only while it is not redeemed, not ended and not expired at `at`.
   * Answers the preview, or null when no row changed (a second redeem, an expired or unknown link).
   */
  redeem(
    market: MarketContext,
    surface: PreviewSurface,
    tokenHash: Uint8Array,
    cookieHash: Uint8Array,
    at: Temporal.Instant,
  ): Promise<PreviewSessionRecord | null>;
  /** The redeemed preview of this cookie that is not ended and not expired at `at`, or null. */
  findLive(
    market: MarketContext,
    surface: PreviewSurface,
    cookieHash: Uint8Array,
    at: Temporal.Instant,
  ): Promise<PreviewSessionRecord | null>;
  /** Ends the preview of this cookie (Exit); false when there was none still open. */
  end(
    market: MarketContext,
    surface: PreviewSurface,
    cookieHash: Uint8Array,
    at: Temporal.Instant,
  ): Promise<boolean>;
}

export const PREVIEW_SESSION_REPOSITORY = Symbol('PREVIEW_SESSION_REPOSITORY');
