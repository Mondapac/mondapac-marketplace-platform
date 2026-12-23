import type { Finding } from '../domain/checks';
import type { FieldProblem } from '../domain/fields';
import type { MediaRefusalCode } from './ports/blog-image-processor';

/** The refusals of the blog's use cases. Codes, field paths and finding codes: never a value. */
export type BlogFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldProblem[] }
  /**
   * A dependency (Market config, catalog, sellers, certification, the object store) could not
   * answer: fail closed. `retryAfterSeconds` when too many pictures are being processed at once.
   */
  | { readonly code: 'blog.unavailable'; readonly retryAfterSeconds?: number }
  | { readonly code: 'blog.post-not-found' }
  | { readonly code: 'blog.post-archived' }
  /** The action does not fit where the post is in its life. */
  | { readonly code: 'blog.wrong-state' }
  | { readonly code: 'blog.slug-taken' }
  /** An admin route touched a seller's post, which only the seller (and a reviewer) change. */
  | { readonly code: 'blog.seller-owned' }
  /** The seller's blog switch is off. */
  | { readonly code: 'blog.access-off' }
  | { readonly code: 'blog.quota-used' }
  | { readonly code: 'blog.version-limit' }
  | { readonly code: 'blog.checks-failed'; readonly findings: readonly Finding[] }
  /** The approver wrote or sent the version, and the Market does not allow a self-approval. */
  | { readonly code: 'blog.self-approval-refused' }
  | { readonly code: 'second-factor.required'; readonly actionKey: string }
  | { readonly code: 'second-factor.enrolment-required'; readonly actionKey: string }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'blog.category-not-found' }
  | { readonly code: 'blog.category-slug-taken' }
  | { readonly code: 'blog.category-in-use' }
  /** The change would make a third level (a subcategory's parent is a top-level category). */
  | { readonly code: 'blog.category-depth' }
  /** Archive or delete of a category that still has subcategories. */
  | { readonly code: 'blog.category-has-subcategories' }
  /** The category is merged or archived: undo the merge or restore it first. */
  | { readonly code: 'blog.category-not-active' }
  | { readonly code: 'blog.tag-not-found' }
  | { readonly code: 'blog.tag-slug-taken' }
  | { readonly code: 'blog.tag-in-use' }
  /** The tag is merged into another: undo the merge first. */
  | { readonly code: 'blog.tag-not-active' }
  /** An export with more rows than the cap. */
  | { readonly code: 'batch.too-large'; readonly max: number; readonly total?: number }
  /** Public reads: the post was on the site and is not now (410), or there is none (404). */
  | { readonly code: 'blog.gone' }
  | { readonly code: 'blog.not-found' }
  | { readonly code: 'conflict.stale' }
  /** The picture is not in the media library of the Market (or the size is not one it has). */
  | { readonly code: 'blog.media-not-found' }
  /** The upload was refused before or while it was decoded. */
  | { readonly code: Exclude<MediaRefusalCode, 'file.busy'> };

export const invalid = (path: string, code = 'format'): BlogFailure => ({
  code: 'validation.failed',
  fields: [{ path, code }],
});
