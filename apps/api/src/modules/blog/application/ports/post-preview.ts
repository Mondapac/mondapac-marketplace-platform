import type { CallContext, Id, MarketContext, Temporal } from '@mondapac/shared-kernel';

/** One post preview link; the token and the picture key are never kept, only their SHA-256. */
export interface PostPreviewRecord {
  readonly id: Id<'BlogPostPreview'>;
  readonly postId: Id<'BlogPost'>;
  readonly versionId: Id<'BlogPostVersion'>;
  readonly adminAccountId: Id<'Account'>;
  readonly adminSessionId: Id<'Session'>;
  readonly createdAt: Temporal.Instant;
  readonly expiresAt: Temporal.Instant;
  readonly redeemedAt: Temporal.Instant | null;
  /** Until when the pictures of the version may be read with the picture key (set by the spend). */
  readonly imagesUntil: Temporal.Instant | null;
}

/** `blog.post_previews`: links are added and spent once; nothing else changes. */
export interface PostPreviewRepository {
  add(market: MarketContext, record: PostPreviewRecord, tokenHash: Uint8Array): Promise<void>;
  /**
   * Spends the link with this token hash in one conditional UPDATE, when it is unspent and not
   * expired at `at`, and stores the picture key's hash with its end; the spent link, or null
   * (unknown, spent or expired, all alike).
   */
  redeem(
    market: MarketContext,
    tokenHash: Uint8Array,
    at: Temporal.Instant,
    images: { readonly keyHash: Uint8Array; readonly until: Temporal.Instant },
  ): Promise<PostPreviewRecord | null>;
  /**
   * The spent link `id` whose picture key hash is `keyHash` (compared in constant time), or null:
   * unknown, unspent or another key.
   */
  findForImages(
    market: MarketContext,
    id: Id<'BlogPostPreview'>,
    keyHash: Uint8Array,
  ): Promise<PostPreviewRecord | null>;
}

export const POST_PREVIEW_REPOSITORY = Symbol('BLOG_POST_PREVIEW_REPOSITORY');

/** A freshly minted secret and its SHA-256: the secret goes to its one reader once. */
export interface MintedSecret {
  readonly value: string;
  readonly hash: Uint8Array;
}

/**
 * The preview secrets: 32 bytes from the system random source, base64url with a prefix that names
 * them (`mbp1_` the link token, `mbi1_` the picture key). `hashOf...` answers null for anything not
 * shaped like one.
 */
export interface PostPreviewSecrets {
  mintToken(): MintedSecret;
  tokenHashOf(presented: unknown): Uint8Array | null;
  mintImageKey(): MintedSecret;
  imageKeyHashOf(presented: unknown): Uint8Array | null;
}

export const POST_PREVIEW_SECRETS = Symbol('BLOG_POST_PREVIEW_SECRETS');

/** The buyer site's origin of a Market (where the preview route lives), or null: none listed. */
export interface PostPreviewSite {
  originOf(market: MarketContext): string | null;
}

export const POST_PREVIEW_SITE = Symbol('BLOG_POST_PREVIEW_SITE');

/**
 * Whether the admin who made a link still may: the session is live, the account an active admin
 * of the Market, and it still holds the start's rule. Any refusal or failure is false.
 */
export interface PostPreviewStaffCheck {
  stillHolds(
    request: CallContext,
    holder: { readonly accountId: Id<'Account'>; readonly sessionId: Id<'Session'> },
  ): Promise<boolean>;
}

export const POST_PREVIEW_STAFF_CHECK = Symbol('BLOG_POST_PREVIEW_STAFF_CHECK');
