import type { CallContext, Id, MarketContext, Temporal } from '@mondapac/shared-kernel';

/** One version of one slider, saved but maybe not published. */
export interface PagePreviewSlider {
  readonly id: Id<'StorefrontSlider'>;
  readonly version: number;
}

/** One page preview link; the token itself is never kept, only its SHA-256 (see the repository). */
export interface PagePreviewRecord {
  readonly id: Id<'StorefrontPagePreview'>;
  readonly pageId: Id<'StorefrontPage'>;
  readonly versionId: Id<'StorefrontPageVersion'>;
  /**
   * The slider version the page is drawn with, for a link made in the slider's editor (Preview
   * page); null: every slider as the page preview draws it.
   */
  readonly slider: PagePreviewSlider | null;
  readonly adminAccountId: Id<'Account'>;
  readonly adminSessionId: Id<'Session'>;
  readonly createdAt: Temporal.Instant;
  readonly expiresAt: Temporal.Instant;
  readonly redeemedAt: Temporal.Instant | null;
}

/** `storefront.page_previews`: links are added and spent once; nothing else changes. */
export interface PagePreviewRepository {
  add(market: MarketContext, record: PagePreviewRecord, tokenHash: Uint8Array): Promise<void>;
  /**
   * Spends the link with this token hash in one conditional UPDATE, when it is unspent and not
   * expired at `at`; the spent link, or null (unknown, spent or expired, all alike).
   */
  redeem(
    market: MarketContext,
    tokenHash: Uint8Array,
    at: Temporal.Instant,
  ): Promise<PagePreviewRecord | null>;
}

export const PAGE_PREVIEW_REPOSITORY = Symbol('STOREFRONT_PAGE_PREVIEW_REPOSITORY');

/** A freshly minted token and its SHA-256: the token goes to the admin's browser once. */
export interface MintedPagePreviewToken {
  readonly token: string;
  readonly hash: Uint8Array;
}

/**
 * The preview tokens: 32 bytes from the system random source, base64url with a prefix that names
 * them. `hashOf` answers null for anything not shaped like a token.
 */
export interface PagePreviewTokens {
  mint(): MintedPagePreviewToken;
  hashOf(presented: unknown): Uint8Array | null;
}

export const PAGE_PREVIEW_TOKENS = Symbol('STOREFRONT_PAGE_PREVIEW_TOKENS');

/** The buyer site's origin of a Market (where the preview route lives), or null: none listed. */
export interface PagePreviewSite {
  originOf(market: MarketContext): string | null;
}

export const PAGE_PREVIEW_SITE = Symbol('STOREFRONT_PAGE_PREVIEW_SITE');

/**
 * Whether the admin who made a link still may: the session is live, the account an active admin
 * of the Market, and it still holds the start's rule. Any refusal or failure is false.
 */
export interface PagePreviewStaffCheck {
  stillHolds(
    request: CallContext,
    holder: { readonly accountId: Id<'Account'>; readonly sessionId: Id<'Session'> },
  ): Promise<boolean>;
}

export const PAGE_PREVIEW_STAFF_CHECK = Symbol('STOREFRONT_PAGE_PREVIEW_STAFF_CHECK');

/** The same check for a link made in the slider's editor: that start's own rule (both keys). */
export const SLIDER_PAGE_PREVIEW_STAFF_CHECK = Symbol('STOREFRONT_SLIDER_PAGE_PREVIEW_STAFF_CHECK');
