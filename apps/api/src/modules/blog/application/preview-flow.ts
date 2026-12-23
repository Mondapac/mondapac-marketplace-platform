import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { auditVersionState, BlogPostPreviewStarted } from '../domain/audit';
import type { VersionState } from '../domain/lifecycle';
import {
  POST_PREVIEW_IMAGES_SECONDS,
  POST_PREVIEW_LIFETIME_SECONDS,
  POST_PREVIEW_SITE_PATH,
  POST_PREVIEW_VERSIONS,
  versionShowsImage,
  type PostPreviewVersion,
} from '../domain/preview';
import type { BlogDependencies } from './blog-dependencies';
import type { BlogFailure } from './failures';
import { readMediaWhen, type MediaBytes } from './media-flow';
import { adminOf, policyOf, postIdOf } from './post-support';
import type { PostRecord, VersionRecord } from './ports/blog.repository';
import type {
  PostPreviewRecord,
  PostPreviewRepository,
  PostPreviewSecrets,
  PostPreviewSite,
  PostPreviewStaffCheck,
} from './ports/post-preview';
import { localeOf, postViewOf, type PublicPost } from './public-flow';

// The post preview (blog upgrade PR 4.5, after the page editor's preview, storefront PR 1.1).
// Three steps, each its own use case:
//   1. start (admin, `blog.post.read`): a one-time token bound to the admin's account and session,
//      the Market, the post and one version (its open version, its live version, or any version of
//      it by id), valid 15 minutes; only its hash is stored; an audit row (no token). The answer is
//      the buyer-site address that carries it, for the editor's Preview tab.
//   2. redeem (the buyer site's server, anonymous): the token is spent in one UPDATE, whatever
//      follows, and a picture key is minted with it (hash stored, an hour); then the admin must
//      still hold a live session and the permission; then the version is answered in the public
//      post shape, with the key for its pictures.
//   3. picture (any browser, anonymous): one rendition of a picture of that version, with the key.
// A preview shows one version and grants nothing else. No token or key is logged or audited.

const logger = new Logger('BlogPostPreviewFlow');

export interface PostPreviewDependencies extends BlogDependencies {
  readonly previews: PostPreviewRepository;
  readonly previewSecrets: PostPreviewSecrets;
  readonly previewSite: PostPreviewSite;
  readonly previewStaff: PostPreviewStaffCheck;
}

export type StartPostPreviewFailure =
  | BlogFailure
  /** The post has no such version (no open one, never live, or not this post's). */
  | { readonly code: 'blog.preview-not-available' }
  /** The Market lists no buyer-site origin. */
  | { readonly code: 'blog.preview-unavailable' };

export interface StartedPostPreview {
  /** The buyer-site address that carries the token; given to the admin's browser once. */
  readonly url: string;
  readonly expiresAt: Temporal.Instant;
  readonly versionState: VersionState;
  readonly versionNo: number;
}

/** What the buyer site draws: one version in the public post shape, and how to load its pictures. */
export interface PostPreviewRead {
  readonly versionState: VersionState;
  readonly versionNo: number;
  readonly post: PublicPost;
  /** The link's id and the picture key: the preview picture route's path and query. */
  readonly images: {
    readonly previewId: string;
    readonly key: string;
    readonly until: Temporal.Instant;
  };
}

const INVALID = Object.freeze({ code: 'blog.preview-invalid' } as const);
type Invalid = typeof INVALID;

function log(context: CallContext, action: string, outcome: string): void {
  // Codes only: never a token or a key.
  logger.log({
    msg: `blog.post-preview-${action}`,
    outcome,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}

const versionOf = (value: unknown): PostPreviewVersion | null =>
  typeof value === 'string' && (POST_PREVIEW_VERSIONS as readonly string[]).includes(value)
    ? (value as PostPreviewVersion)
    : null;

/** The version a start names: by name (open or live) or by id; null when the post has none. */
async function chosenVersion(
  deps: PostPreviewDependencies,
  context: CallContext,
  post: PostRecord,
  pick: { readonly version: PostPreviewVersion } | { readonly versionId: Id<'BlogPostVersion'> },
): Promise<VersionRecord | null> {
  const id =
    'versionId' in pick
      ? pick.versionId
      : pick.version === 'open'
        ? post.draftVersionId
        : post.liveVersionId;
  if (id === null) return null;
  // `findVersion` is scoped by the post: another post's version is not found.
  return deps.posts.findVersion(context.market, post.id, id);
}

export async function startPostPreview(
  deps: PostPreviewDependencies,
  context: CallContext,
  input: { readonly post: unknown; readonly body: unknown },
): Promise<Result<StartedPostPreview, StartPostPreviewFailure>> {
  const admin = adminOf(context);
  const actor = context.actor;
  if (admin === null || actor.kind !== 'authenticated') return err({ code: 'access.denied' });
  const body = input?.body as { version?: unknown; versionId?: unknown } | null | undefined;
  // Exactly one of `version` (open or live) and `versionId` (any version of the post).
  const byId = body?.versionId !== undefined;
  const version = byId ? null : versionOf(body?.version);
  const parsedId =
    byId && body?.version === undefined && typeof body?.versionId === 'string'
      ? parseId<'BlogPostVersion'>(body.versionId)
      : null;
  const versionId = parsedId !== null && parsedId.ok ? parsedId.value : null;
  if (byId ? versionId === null : version === null) {
    return err({
      code: 'validation.failed',
      fields: [{ path: byId ? 'versionId' : 'version', code: 'value' }],
    });
  }
  const postId = postIdOf(input?.post);
  if (postId === null) return err({ code: 'blog.post-not-found' });
  const origin = deps.previewSite.originOf(context.market);
  if (origin === null) {
    log(context, 'start', 'unavailable');
    return err({ code: 'blog.preview-unavailable' });
  }
  const now = deps.clock.now();
  const minted = deps.previewSecrets.mintToken();
  const result = await deps.unitOfWork.run<StartedPostPreview, StartPostPreviewFailure>(
    context.market,
    async () => {
      const post = await deps.posts.findPost(context.market, postId);
      if (post === null) return err({ code: 'blog.post-not-found' });
      const shown = await chosenVersion(
        deps,
        context,
        post,
        versionId !== null ? { versionId } : { version: version as PostPreviewVersion },
      );
      if (shown === null) return err({ code: 'blog.preview-not-available' });
      const record: PostPreviewRecord = {
        id: deps.ids.next<'BlogPostPreview'>(),
        postId: post.id,
        versionId: shown.id,
        adminAccountId: admin.accountId,
        adminSessionId: actor.sessionId,
        createdAt: now,
        expiresAt: now.add({ seconds: POST_PREVIEW_LIFETIME_SECONDS }),
        redeemedAt: null,
        imagesUntil: null,
      };
      await deps.previews.add(context.market, record, minted.hash);
      await deps.audit.record(
        context,
        BlogPostPreviewStarted.entry(post.id, {
          after: {
            versionState: auditVersionState(shown.state),
            versionNo: shown.versionNo,
            lifetimeSeconds: POST_PREVIEW_LIFETIME_SECONDS,
          },
        }),
      );
      const url = new URL(POST_PREVIEW_SITE_PATH, origin);
      url.searchParams.set('token', minted.value);
      return ok({
        url: url.href,
        expiresAt: record.expiresAt,
        versionState: shown.state,
        versionNo: shown.versionNo,
      });
    },
  );
  log(context, 'start', result.ok ? 'started' : result.error.code);
  return result;
}

export async function redeemPostPreview(
  deps: PostPreviewDependencies,
  context: CallContext,
  input: { readonly token?: unknown; readonly locale?: unknown },
): Promise<Result<PostPreviewRead, Invalid | { readonly code: 'blog.unavailable' }>> {
  const tokenHash = deps.previewSecrets.tokenHashOf(input?.token);
  if (tokenHash === null) {
    log(context, 'redeem', 'malformed');
    return err(INVALID);
  }
  const policy = policyOf(deps, context.market);
  if (policy === null) return err({ code: 'blog.unavailable' });
  const now = deps.clock.now();
  const key = deps.previewSecrets.mintImageKey();
  const until = now.add({ seconds: POST_PREVIEW_IMAGES_SECONDS });
  // Spent first, in its own unit: a failure after this point never makes the link usable again.
  const spent = await deps.unitOfWork.run<PostPreviewRecord | null, never>(
    context.market,
    async () =>
      ok(await deps.previews.redeem(context.market, tokenHash, now, { keyHash: key.hash, until })),
  );
  const link = spent.ok ? spent.value : null;
  if (link === null) {
    log(context, 'redeem', 'invalid');
    return err(INVALID);
  }
  // Outside any unit of ours: identity reads in a read-only unit of its own.
  const holds = await deps.previewStaff
    .stillHolds(context, { accountId: link.adminAccountId, sessionId: link.adminSessionId })
    .catch(() => false);
  if (!holds) {
    log(context, 'redeem', 'holder-lost');
    return err(INVALID);
  }
  const locale = localeOf(policy, input?.locale);
  const read = await deps.unitOfWork.run<Omit<PostPreviewRead, 'images'> | null, never>(
    context.market,
    async () => {
      const post = await deps.posts.findPost(context.market, link.postId);
      if (post === null) return ok(null);
      const version = await deps.posts.findVersion(context.market, post.id, link.versionId);
      if (version === null) return ok(null);
      return ok({
        versionState: version.state,
        versionNo: version.versionNo,
        post: await postViewOf(deps, context.market, post, version, policy, locale),
      });
    },
    { readOnly: true },
  );
  const value = read.ok ? read.value : null;
  if (value === null) {
    log(context, 'redeem', 'version-gone');
    return err(INVALID);
  }
  log(context, 'redeem', 'redeemed');
  return ok({ ...value, images: { previewId: link.id, key: key.value, until } });
}

/**
 * One rendition of a picture of a previewed version: the link must be spent, the key its own, the
 * hour after the spend not over, and the picture the cover or an image block of that version. Every
 * refusal, whatever the reason, is `blog.media-not-found`.
 */
export async function readPreviewImage(
  deps: PostPreviewDependencies,
  context: CallContext,
  input: {
    readonly preview: unknown;
    readonly key: unknown;
    readonly media: unknown;
    readonly size: unknown;
  },
): Promise<Result<MediaBytes, BlogFailure>> {
  const keyHash = deps.previewSecrets.imageKeyHashOf(input?.key);
  const parsed =
    typeof input?.preview === 'string' ? parseId<'BlogPostPreview'>(input.preview) : null;
  if (keyHash === null || parsed === null || !parsed.ok) {
    return err({ code: 'blog.media-not-found' });
  }
  const previewId = parsed.value;
  const now = deps.clock.now();
  return readMediaWhen(deps, context, input, async (media) => {
    const link = await deps.previews.findForImages(context.market, previewId, keyHash);
    if (link === null || link.imagesUntil === null) return false;
    if (Temporal.Instant.compare(now, link.imagesUntil) >= 0) return false;
    const version = await deps.posts.findVersion(context.market, link.postId, link.versionId);
    return version !== null && versionShowsImage(version.content, media);
  });
}
