import type { Block } from './body';

// The post preview (blog upgrade PR 4.5, the page editor's page-preview pattern). An admin who may
// read posts asks for a preview of one version of one post (its open version, its live version or,
// by id, any version of it); the API keeps the SHA-256 of a one-time token bound to that admin's
// account and session, the Market, the post and that version, valid 15 minutes. The editor opens
// the buyer site's preview route with the token in a new tab; the site spends the token on its first
// read and draws that version with the site's own post page. The token grants nothing else, and a
// spent, expired or unknown token answers the same refusal.
//
// A version that is not live names pictures the public picture route does not serve (Hassan, PR
// 4.1). So the spend also mints a second secret, the picture key, kept as its SHA-256 on the same
// row: with it, and only for the pictures of that one version, the preview picture route serves
// the bytes for at most an hour after the spend. Neither secret is logged or audited.

/** How long a preview link lasts from the moment it is made (the database CHECK says the same). */
export const POST_PREVIEW_LIFETIME_SECONDS = 15 * 60;

/** How long the pictures of a spent link may be read after the spend (the database CHECK too). */
export const POST_PREVIEW_IMAGES_SECONDS = 60 * 60;

/** The path of the buyer site's preview route (apps/web `app/blog-preview`). */
export const POST_PREVIEW_SITE_PATH = '/blog-preview';

/** The versions a preview can be asked for by name. */
export const POST_PREVIEW_VERSIONS = ['open', 'live'] as const;
export type PostPreviewVersion = (typeof POST_PREVIEW_VERSIONS)[number];

/** Whether a version's content shows the picture: its cover or one of its image blocks. */
export function versionShowsImage(
  content: { readonly coverImageId: string | null; readonly body: readonly Block[] },
  mediaId: string,
): boolean {
  const id = mediaId.toLowerCase();
  if (content.coverImageId !== null && content.coverImageId.toLowerCase() === id) return true;
  return content.body.some((block) => block.type === 'image' && block.imageId.toLowerCase() === id);
}
