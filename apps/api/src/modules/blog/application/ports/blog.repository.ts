import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { OwnerType, PostContent, PostKind } from '../../domain/content';
import type { PostStatus, VersionState } from '../../domain/lifecycle';
import type { CategoryTexts } from '../../domain/taxonomy';
import type { CategoryUse } from '../../domain/taxonomy-tree';
import type { SiteUse } from '../../domain/public-reads';
import type { TagText, TagUse } from '../../domain/tags';

// The store of the blog (blog.posts, post_versions, post_events, post_links, post_tags, categories,
// category_names, category_redirects, tags, tag_names, tag_redirects, redirects and seller_quotas). Every method runs inside the caller's unit of work and is
// scoped by the Market: a row of another Market is never found. A version's content is read and
// written whole: its links, tags and event details travel with it.

export type PostId = Id<'BlogPost'>;
export type VersionId = Id<'BlogPostVersion'>;
export type CategoryId = Id<'BlogCategory'>;
export type TagId = Id<'BlogTag'>;

export interface PostRecord {
  readonly id: PostId;
  readonly kind: PostKind;
  readonly slug: string;
  readonly ownerType: OwnerType;
  readonly sellerId: Id<'Seller'> | null;
  readonly status: PostStatus;
  readonly liveVersionId: VersionId | null;
  readonly draftVersionId: VersionId | null;
  readonly scheduledAt: Temporal.Instant | null;
  /** The admin who set `scheduledAt` (set exactly with it); credited as the publisher. */
  readonly scheduledBy: Id<'Account'> | null;
  readonly publishedAt: Temporal.Instant | null;
  readonly unpublishedAt: Temporal.Instant | null;
  readonly pausedReason: string | null;
  readonly featured: boolean;
  readonly quotaPeriod: string | null;
  readonly createdAt: Temporal.Instant;
  readonly createdBy: Id<'Account'>;
  readonly updatedAt: Temporal.Instant;
  readonly updatedBy: Id<'Account'>;
  /** Raised by every lock of the row; the aggregate version of the events of a unit. */
  readonly rowVersion: number;
}

export interface VersionRecord {
  readonly id: VersionId;
  readonly postId: PostId;
  readonly versionNo: number;
  readonly state: VersionState;
  /** The links here are all links of the version (the cards of the body included), in order. */
  readonly content: PostContent;
  readonly editedByReviewer: boolean;
  readonly createdAt: Temporal.Instant;
  readonly createdBy: Id<'Account'>;
  readonly updatedAt: Temporal.Instant;
  readonly submittedAt: Temporal.Instant | null;
  readonly submittedBy: Id<'Account'> | null;
  readonly decidedAt: Temporal.Instant | null;
  readonly decidedBy: Id<'Account'> | null;
  readonly decision: 'approved' | 'changes_requested' | null;
  readonly decisionNote: string | null;
  readonly selfApproved: boolean;
  readonly publishedAt: Temporal.Instant | null;
  readonly publishedBy: Id<'Account'> | null;
}

export type VersionSummary = Pick<
  VersionRecord,
  | 'id'
  | 'versionNo'
  | 'state'
  | 'createdAt'
  | 'createdBy'
  | 'editedByReviewer'
  | 'submittedAt'
  | 'decidedAt'
  | 'decision'
  | 'publishedAt'
  | 'decidedBy'
  | 'decisionNote'
>;

/** The position of a post in the due queue. */
export interface DueKey {
  readonly scheduledAt: Temporal.Instant;
  readonly id: PostId;
}

export interface PostChange {
  readonly slug?: string;
  readonly status?: PostStatus;
  readonly liveVersionId?: VersionId | null;
  readonly draftVersionId?: VersionId | null;
  /** Clearing `scheduledAt` (null) clears `scheduledBy` too; setting it needs `scheduledBy`. */
  readonly scheduledAt?: Temporal.Instant | null;
  readonly scheduledBy?: Id<'Account'> | null;
  readonly publishedAt?: Temporal.Instant | null;
  readonly unpublishedAt?: Temporal.Instant | null;
  readonly pausedReason?: string | null;
  readonly featured?: boolean;
  readonly quotaPeriod?: string | null;
}

export interface VersionChange {
  readonly state?: VersionState;
  readonly submittedAt?: Temporal.Instant | null;
  readonly submittedBy?: Id<'Account'> | null;
  readonly decidedAt?: Temporal.Instant | null;
  readonly decidedBy?: Id<'Account'> | null;
  readonly decision?: 'approved' | 'changes_requested' | null;
  readonly decisionNote?: string | null;
  readonly selfApproved?: boolean;
  readonly publishedAt?: Temporal.Instant | null;
  readonly publishedBy?: Id<'Account'> | null;
}

export interface Stamp {
  readonly at: Temporal.Instant;
  readonly by: Id<'Account'>;
}

export interface PostFilter {
  readonly statuses?: readonly PostStatus[];
  readonly kind?: PostKind;
  readonly ownerType?: OwnerType;
  readonly sellerId?: Id<'Seller'>;
}

/** A row of the admin or seller list: the post and the title of the version in work (or live). */
export interface PostListRow {
  readonly post: PostRecord;
  readonly title: string;
  /** The state of the open version, if any. */
  readonly openState: VersionState | null;
}

export interface PublicFilter {
  readonly kind?: PostKind;
  /** The live version's category is one of these (a category's site set: merges, subcategories). */
  readonly categoryIds?: readonly CategoryId[];
  /** The live version holds one of these tags (a tag's merge set); each post once. */
  readonly tagIds?: readonly TagId[];
  /** The live version links this product or brand ("From the blog", blog upgrade PR 4.6). */
  readonly linked?: { readonly type: 'product' | 'brand'; readonly id: string };
}

/** A live post with its live version. In a list the body is empty (`body: []`). */
export interface PublicRow {
  readonly post: PostRecord;
  readonly version: VersionRecord;
}

/** The state fields one category write changes on its own (show, move, merge, archive). */
export type CategoryPatch = Partial<
  Pick<
    CategoryRecord,
    'parentId' | 'position' | 'shown' | 'mergedIntoId' | 'mergedAt' | 'archivedAt'
  >
>;

export interface CategoryRecord {
  readonly id: CategoryId;
  readonly slug: string;
  readonly position: number;
  /** Locale to name. */
  readonly names: ReadonlyMap<string, string>;
  /** Locale to the page texts; a locale here always has a name. */
  readonly texts: ReadonlyMap<string, CategoryTexts>;
  /** The top-level category of a subcategory; null at the top level. */
  readonly parentId: CategoryId | null;
  readonly shown: boolean;
  readonly coverImageId: string | null;
  /** The successor of a merged category (one step); with `mergedAt`. */
  readonly mergedIntoId: CategoryId | null;
  readonly mergedAt: Temporal.Instant | null;
  readonly archivedAt: Temporal.Instant | null;
}

export interface TagRecord {
  readonly id: TagId;
  readonly slug: string;
  /** The name and description in the Market's default language. */
  readonly name: string;
  readonly description: string | null;
  /** The name and description in each other language that has one. */
  readonly translations: ReadonlyMap<string, TagText>;
  /** Off the site and out of the editor's picker. */
  readonly hidden: boolean;
  /** The tag this one was merged into (one step); set with `mergedAt`. */
  readonly mergedIntoId: TagId | null;
  readonly mergedAt: Temporal.Instant | null;
}

export interface RedirectRecord {
  readonly fromSlug: string;
  readonly postId: PostId;
}

export interface BlogRepository {
  // Posts
  /**
   * False when the slug was taken meanwhile (a parallel unit inserted it first; the unique key
   * decides). The unit is then spent: the caller answers `blog.slug-taken` and writes nothing more.
   */
  insertPost(market: MarketContext, post: PostRecord): Promise<boolean>;
  findPost(market: MarketContext, id: PostId): Promise<PostRecord | null>;
  /** Like `findPost`, and takes the row's write lock for the rest of the unit (raises rowVersion). */
  lockPost(market: MarketContext, id: PostId): Promise<PostRecord | null>;
  findPostBySlug(market: MarketContext, slug: string): Promise<PostRecord | null>;
  updatePost(market: MarketContext, id: PostId, change: PostChange, stamp: Stamp): Promise<void>;
  /** No post and no redirect of another post holds the slug. */
  isSlugFree(market: MarketContext, slug: string, exceptPostId: PostId | null): Promise<boolean>;
  /** Newest first. */
  listPosts(
    market: MarketContext,
    filter: PostFilter,
    page: { readonly limit: number; readonly offset: number },
  ): Promise<readonly PostListRow[]>;
  /** Takes `featured` off the Market's featured post, if any. */
  clearFeatured(market: MarketContext, stamp: Stamp): Promise<void>;
  /**
   * Features the post. False when another post became featured at the same time (the unique key of
   * one featured post per Market refused it); the unit must then end with a refusal.
   */
  markFeatured(market: MarketContext, id: PostId, stamp: Stamp): Promise<boolean>;
  /**
   * Posts with an instant due: `scheduledAt <= now` and an approved open version, oldest first by
   * (`scheduledAt`, `id`), after the key `after` when given (keyset paging past skipped posts).
   */
  duePosts(
    market: MarketContext,
    now: Temporal.Instant,
    limit: number,
    after: DueKey | null,
  ): Promise<readonly PostRecord[]>;
  /** Scheduled posts of a seller, at most `limit`. */
  scheduledPostsOfSeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    limit: number,
  ): Promise<readonly PostRecord[]>;
  /** Published posts of a seller, at most `limit`. */
  publishedPostsOfSeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    limit: number,
  ): Promise<readonly PostRecord[]>;

  // Versions
  insertVersion(market: MarketContext, version: VersionRecord): Promise<void>;
  findVersion(market: MarketContext, postId: PostId, id: VersionId): Promise<VersionRecord | null>;
  versionSummaries(market: MarketContext, postId: PostId): Promise<readonly VersionSummary[]>;
  /** The highest version number of the post, 0 when it has none. */
  lastVersionNo(market: MarketContext, postId: PostId): Promise<number>;
  updateVersion(
    market: MarketContext,
    postId: PostId,
    id: VersionId,
    change: VersionChange,
    at: Temporal.Instant,
  ): Promise<void>;
  /** Replaces the content of a version that is a draft (the database refuses any other). */
  replaceContent(
    market: MarketContext,
    postId: PostId,
    id: VersionId,
    content: PostContent,
    at: Temporal.Instant,
  ): Promise<void>;
  /** Sets the status of the event on the given versions. */
  setEventStatus(
    market: MarketContext,
    versionIds: readonly VersionId[],
    status: string,
    message: string | null,
  ): Promise<void>;

  // Redirects
  findRedirect(market: MarketContext, fromSlug: string): Promise<RedirectRecord | null>;
  insertRedirect(
    market: MarketContext,
    redirect: {
      readonly id: Id<'BlogRedirect'>;
      readonly fromSlug: string;
      readonly postId: PostId;
    },
    at: Temporal.Instant,
  ): Promise<void>;
  deleteRedirect(market: MarketContext, fromSlug: string): Promise<void>;

  // Quota
  quotaUsed(market: MarketContext, sellerId: Id<'Seller'>, period: string): Promise<number>;
  /** Adds one unit when `used < limit`, atomically; false when the month is used up. */
  consumeQuota(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    period: string,
    limit: number,
    at: Temporal.Instant,
  ): Promise<boolean>;

  // Public reads (live versions of published posts only)
  listPublished(
    market: MarketContext,
    filter: PublicFilter,
    page: { readonly limit: number; readonly offset: number },
  ): Promise<readonly PublicRow[]>;
  /** Live event posts that have not ended at `now`, soonest first. */
  upcomingEvents(
    market: MarketContext,
    now: Temporal.Instant,
    limit: number,
  ): Promise<readonly PublicRow[]>;
  /**
   * True when a picture of the media library is on the buyer site: the cover or an image block of
   * the live version of a published post of this Market, or the cover of a category on the site
   * (active, shown, and a subcategory's parent active and shown). Drafts, versions in review, old
   * versions, posts that are paused or archived and hidden, merged or archived categories never
   * count. A picture with no row in the library is refused first, by its key, before any search.
   */
  imageShown(market: MarketContext, mediaId: string): Promise<boolean>;
  /**
   * The category and tags of the live version of the published posts (the site's counts). With
   * `only`, just the posts whose live version is in one of the given categories or holds one of
   * the given tags (a page's own set); without it, every published post (the taxonomy).
   */
  siteUses(
    market: MarketContext,
    only?: { readonly categoryIds?: readonly CategoryId[]; readonly tagIds?: readonly TagId[] },
  ): Promise<readonly SiteUse[]>;

  // Taxonomy
  /** Every category of the Market, merged and archived ones included, by position then slug. */
  listCategories(market: MarketContext): Promise<readonly CategoryRecord[]>;
  findCategory(market: MarketContext, id: CategoryId): Promise<CategoryRecord | null>;
  findCategoryBySlug(market: MarketContext, slug: string): Promise<CategoryRecord | null>;
  insertCategory(market: MarketContext, category: CategoryRecord, stamp: Stamp): Promise<void>;
  /**
   * Takes the Market's category-tree lock until the unit ends (named statement
   * `blog.lock-categories`, the lock of the `categories_tree` trigger too). Every category write
   * takes it first, before it reads, so it never writes from a stale read.
   */
  lockCategories(market: MarketContext): Promise<void>;
  /**
   * Writes the edit form's fields (slug, position, parent, shown, cover) and rewrites the names
   * and texts. Never the merge or archive state: those change only through `patchCategory`.
   */
  saveCategory(market: MarketContext, category: CategoryRecord, stamp: Stamp): Promise<void>;
  /** Writes only the given state fields of a category, never its names. */
  patchCategory(
    market: MarketContext,
    id: CategoryId,
    patch: CategoryPatch,
    stamp: Stamp,
  ): Promise<void>;
  /** Points every category merged into `from` at `to` (a merge stays one step). */
  repointMerged(
    market: MarketContext,
    from: CategoryId,
    to: CategoryId,
    stamp: Stamp,
  ): Promise<void>;
  /** True when any version (retired ones included) names the category. */
  categoryInUse(market: MarketContext, id: CategoryId): Promise<boolean>;
  /** The categories any version (retired ones included) names. */
  categoriesInUse(market: MarketContext): Promise<ReadonlySet<string>>;
  /** The category of the live and the open version of every post that is not archived. */
  categoryUses(market: MarketContext): Promise<readonly CategoryUse[]>;
  /** Open drafts in `category` saved at or after `since` (the Undo merge answer). */
  countDraftsSavedSince(
    market: MarketContext,
    category: CategoryId,
    since: Temporal.Instant,
  ): Promise<number>;
  /** Deletes a category, its names and its old slugs. */
  deleteCategory(market: MarketContext, id: CategoryId): Promise<void>;
  /** The category an old slug belongs to, or null. */
  findCategoryRedirect(market: MarketContext, fromSlug: string): Promise<CategoryId | null>;
  addCategoryRedirect(
    market: MarketContext,
    redirect: { readonly id: string; readonly fromSlug: string; readonly categoryId: CategoryId },
    at: Temporal.Instant,
  ): Promise<void>;
  removeCategoryRedirect(market: MarketContext, fromSlug: string): Promise<void>;
  listTags(market: MarketContext): Promise<readonly TagRecord[]>;
  findTags(market: MarketContext, ids: readonly TagId[]): Promise<readonly TagRecord[]>;
  findTagBySlug(market: MarketContext, slug: string): Promise<TagRecord | null>;
  /** The tags merged into `id` (one step), for a tag's merge set. */
  tagsMergedInto(market: MarketContext, id: TagId): Promise<readonly TagId[]>;
  /**
   * Takes the Market's tags lock until the unit ends (named statement `blog.lock-tags`, the lock
   * of the `tags_guard_merge` trigger too). Every tag write takes it first, before it reads, so it
   * never writes from a stale read and two merges never wait on each other's rows.
   */
  lockTags(market: MarketContext): Promise<void>;
  insertTag(market: MarketContext, tag: TagRecord, stamp: Stamp): Promise<void>;
  /** Writes every field of the tag and rewrites its names in other languages. */
  saveTag(market: MarketContext, tag: TagRecord, stamp: Stamp): Promise<void>;
  /** Points every tag merged into `from` at `to` (a merge stays one step). */
  repointMergedTags(market: MarketContext, from: TagId, to: TagId, stamp: Stamp): Promise<void>;
  /** True when any version (retired ones included) names the tag. */
  tagInUse(market: MarketContext, id: TagId): Promise<boolean>;
  /** The tags any version (retired ones included) names. */
  tagsInUse(market: MarketContext): Promise<ReadonlySet<string>>;
  /**
   * The tags of the live and the open version of every post that is not archived; with `only`,
   * of the posts whose live or open version holds one of those tags (the picker's few counts).
   */
  tagUses(market: MarketContext, only?: readonly TagId[]): Promise<readonly TagUse[]>;
  /** Open drafts with `tag` saved at or after `since` (the Undo merge answer). */
  countDraftsWithTagSince(
    market: MarketContext,
    tag: TagId,
    since: Temporal.Instant,
  ): Promise<number>;
  /** Deletes a tag, its names in other languages and its old slugs. */
  deleteTag(market: MarketContext, id: TagId): Promise<void>;
  /** The tag an old slug belongs to, or null. */
  findTagRedirect(market: MarketContext, fromSlug: string): Promise<TagId | null>;
  addTagRedirect(
    market: MarketContext,
    redirect: { readonly id: string; readonly fromSlug: string; readonly tagId: TagId },
    at: Temporal.Instant,
  ): Promise<void>;
  removeTagRedirect(market: MarketContext, fromSlug: string): Promise<void>;
}

export const BLOG_REPOSITORY = Symbol('BLOG_REPOSITORY');
