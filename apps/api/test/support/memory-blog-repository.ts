import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type {
  BlogRepository,
  CategoryId,
  CategoryPatch,
  CategoryRecord,
  DueKey,
  PostChange,
  PostFilter,
  PostId,
  PostListRow,
  PostRecord,
  PublicFilter,
  PublicRow,
  RedirectRecord,
  Stamp,
  TagId,
  TagRecord,
  VersionChange,
  VersionId,
  VersionRecord,
  VersionSummary,
} from '../../src/modules/blog/application/ports/blog.repository';
import type { PostContent } from '../../src/modules/blog/domain/content';
import type { SiteUse } from '../../src/modules/blog/domain/public-reads';
import { shownOnSite } from '../../src/modules/blog/domain/taxonomy-tree';
import type { CategoryUse } from '../../src/modules/blog/domain/taxonomy-tree';
import type { TagUse } from '../../src/modules/blog/domain/tags';

// The blog store in memory, for use-case suites. Records are replaced, never changed in place, so
// a snapshot is a shallow copy of the maps and a refused unit rolls back by restoring it. It keeps
// the Market scope of every row. The constraints PostgreSQL enforces (CHECKs, triggers, unique
// indexes) are covered by test/db/blog-schema.db-spec.ts, not here.

interface Tables {
  posts: Map<string, PostRecord>;
  versions: Map<string, VersionRecord>;
  redirects: Map<string, { id: string; fromSlug: string; postId: PostId }>;
  quotas: Map<string, number>;
  categories: Map<string, CategoryRecord>;
  categoryRedirects: Map<string, CategoryId>;
  tags: Map<string, TagRecord>;
  tagRedirects: Map<string, TagId>;
}

const key = (market: MarketContext, id: string): string => `${market.marketId}|${id}`;
const inMarket = (market: MarketContext, k: string): boolean => k.startsWith(`${market.marketId}|`);

export class MemoryBlogRepository implements BlogRepository {
  private t: Tables = {
    posts: new Map(),
    versions: new Map(),
    redirects: new Map(),
    quotas: new Map(),
    categories: new Map(),
    categoryRedirects: new Map(),
    tags: new Map(),
    tagRedirects: new Map(),
  };

  snapshot(): Tables {
    return {
      posts: new Map(this.t.posts),
      versions: new Map(this.t.versions),
      redirects: new Map(this.t.redirects),
      quotas: new Map(this.t.quotas),
      categories: new Map(this.t.categories),
      categoryRedirects: new Map(this.t.categoryRedirects),
      tags: new Map(this.t.tags),
      tagRedirects: new Map(this.t.tagRedirects),
    };
  }

  restore(tables: Tables): void {
    this.t = tables;
  }

  // ------------------------------------------------------------------------------ test reads

  allPosts(market: MarketContext): PostRecord[] {
    return [...this.t.posts].filter(([k]) => inMarket(market, k)).map(([, post]) => post);
  }

  allVersions(market: MarketContext, postId: PostId): VersionRecord[] {
    return [...this.t.versions]
      .filter(([k, v]) => inMarket(market, k) && v.postId === postId)
      .map(([, v]) => v)
      .sort((a, b) => a.versionNo - b.versionNo);
  }

  // ----------------------------------------------------------------------------------- posts

  insertPost(market: MarketContext, post: PostRecord): Promise<boolean> {
    if (this.allPosts(market).some((other) => other.slug === post.slug)) {
      return Promise.resolve(false);
    }
    this.t.posts.set(key(market, post.id), post);
    return Promise.resolve(true);
  }

  findPost(market: MarketContext, id: PostId): Promise<PostRecord | null> {
    return Promise.resolve(this.t.posts.get(key(market, id)) ?? null);
  }

  lockPost(market: MarketContext, id: PostId): Promise<PostRecord | null> {
    const post = this.t.posts.get(key(market, id));
    if (post === undefined) return Promise.resolve(null);
    const locked = { ...post, rowVersion: post.rowVersion + 1 };
    this.t.posts.set(key(market, id), locked);
    return Promise.resolve(locked);
  }

  findPostBySlug(market: MarketContext, slug: string): Promise<PostRecord | null> {
    return Promise.resolve(this.allPosts(market).find((post) => post.slug === slug) ?? null);
  }

  updatePost(market: MarketContext, id: PostId, change: PostChange, stamp: Stamp): Promise<void> {
    const post = this.t.posts.get(key(market, id));
    if (post === undefined) return Promise.resolve();
    this.t.posts.set(key(market, id), {
      ...post,
      ...change,
      ...(change.scheduledAt === null && change.scheduledBy === undefined
        ? { scheduledBy: null }
        : {}),
      updatedAt: stamp.at,
      updatedBy: stamp.by,
    });
    return Promise.resolve();
  }

  isSlugFree(market: MarketContext, slug: string, exceptPostId: PostId | null): Promise<boolean> {
    if (this.allPosts(market).some((post) => post.slug === slug)) return Promise.resolve(false);
    const redirect = [...this.t.redirects]
      .filter(([k]) => inMarket(market, k))
      .map(([, r]) => r)
      .find((r) => r.fromSlug === slug);
    return Promise.resolve(redirect === undefined || redirect.postId === exceptPostId);
  }

  listPosts(
    market: MarketContext,
    filter: PostFilter,
    page: { readonly limit: number; readonly offset: number },
  ): Promise<readonly PostListRow[]> {
    const rows = this.allPosts(market)
      .filter(
        (post) =>
          (filter.statuses === undefined || filter.statuses.includes(post.status)) &&
          (filter.kind === undefined || post.kind === filter.kind) &&
          (filter.ownerType === undefined || post.ownerType === filter.ownerType) &&
          (filter.sellerId === undefined || post.sellerId === filter.sellerId),
      )
      .sort(
        (a, b) =>
          compareInstants(b.createdAt, a.createdAt) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
      )
      .slice(page.offset, page.offset + page.limit);
    return Promise.resolve(
      rows.map((post) => {
        const draft =
          post.draftVersionId === null
            ? undefined
            : this.t.versions.get(key(market, post.draftVersionId));
        const live =
          post.liveVersionId === null
            ? undefined
            : this.t.versions.get(key(market, post.liveVersionId));
        return {
          post,
          title: (draft ?? live)?.content.title ?? '',
          openState: draft === undefined ? null : draft.state,
        };
      }),
    );
  }

  markFeatured(market: MarketContext, id: PostId, stamp: Stamp): Promise<boolean> {
    return this.updatePost(market, id, { featured: true }, stamp).then(() => true);
  }

  clearFeatured(market: MarketContext, stamp: Stamp): Promise<void> {
    for (const post of this.allPosts(market)) {
      if (post.featured) {
        this.t.posts.set(key(market, post.id), {
          ...post,
          featured: false,
          updatedAt: stamp.at,
          updatedBy: stamp.by,
        });
      }
    }
    return Promise.resolve();
  }

  duePosts(
    market: MarketContext,
    now: Temporal.Instant,
    limit: number,
    after: DueKey | null,
  ): Promise<readonly PostRecord[]> {
    const order = (a: PostRecord | DueKey, b: PostRecord | DueKey): number =>
      compareInstants(a.scheduledAt!, b.scheduledAt!) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    return Promise.resolve(
      this.allPosts(market)
        .filter((post) => {
          if (post.scheduledAt === null || compareInstants(post.scheduledAt, now) > 0) return false;
          if (after !== null && order(post, after) <= 0) return false;
          const draft =
            post.draftVersionId === null
              ? undefined
              : this.t.versions.get(key(market, post.draftVersionId));
          return draft !== undefined && draft.state === 'approved';
        })
        .sort(order)
        .slice(0, limit),
    );
  }

  scheduledPostsOfSeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    limit: number,
  ): Promise<readonly PostRecord[]> {
    return Promise.resolve(
      this.allPosts(market)
        .filter((post) => post.sellerId === sellerId && post.scheduledAt !== null)
        .slice(0, limit),
    );
  }

  publishedPostsOfSeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    limit: number,
  ): Promise<readonly PostRecord[]> {
    return Promise.resolve(
      this.allPosts(market)
        .filter((post) => post.sellerId === sellerId && post.status === 'published')
        .slice(0, limit),
    );
  }

  // ------------------------------------------------------------------------------- versions

  insertVersion(market: MarketContext, version: VersionRecord): Promise<void> {
    this.t.versions.set(key(market, version.id), version);
    return Promise.resolve();
  }

  findVersion(market: MarketContext, postId: PostId, id: VersionId): Promise<VersionRecord | null> {
    const version = this.t.versions.get(key(market, id));
    return Promise.resolve(version !== undefined && version.postId === postId ? version : null);
  }

  versionSummaries(market: MarketContext, postId: PostId): Promise<readonly VersionSummary[]> {
    return Promise.resolve(
      this.allVersions(market, postId)
        .reverse()
        .map((v) => ({
          id: v.id,
          versionNo: v.versionNo,
          state: v.state,
          createdAt: v.createdAt,
          createdBy: v.createdBy,
          editedByReviewer: v.editedByReviewer,
          submittedAt: v.submittedAt,
          decidedAt: v.decidedAt,
          decision: v.decision,
          decidedBy: v.decidedBy,
          decisionNote: v.decisionNote,
          publishedAt: v.publishedAt,
        })),
    );
  }

  lastVersionNo(market: MarketContext, postId: PostId): Promise<number> {
    return Promise.resolve(
      Math.max(0, ...this.allVersions(market, postId).map((v) => v.versionNo)),
    );
  }

  updateVersion(
    market: MarketContext,
    postId: PostId,
    id: VersionId,
    change: VersionChange,
    at: Temporal.Instant,
  ): Promise<void> {
    const version = this.t.versions.get(key(market, id));
    if (version === undefined || version.postId !== postId) return Promise.resolve();
    this.t.versions.set(key(market, id), { ...version, ...change, updatedAt: at });
    return Promise.resolve();
  }

  replaceContent(
    market: MarketContext,
    postId: PostId,
    id: VersionId,
    content: PostContent,
    at: Temporal.Instant,
  ): Promise<void> {
    const version = this.t.versions.get(key(market, id));
    if (version === undefined || version.postId !== postId) return Promise.resolve();
    if (version.state !== 'draft') throw new Error('only a draft version changes its content');
    this.t.versions.set(key(market, id), { ...version, content, updatedAt: at });
    return Promise.resolve();
  }

  setEventStatus(
    market: MarketContext,
    versionIds: readonly VersionId[],
    status: string,
    message: string | null,
  ): Promise<void> {
    for (const id of versionIds) {
      const version = this.t.versions.get(key(market, id));
      if (version?.content.event) {
        this.t.versions.set(key(market, id), {
          ...version,
          content: {
            ...version.content,
            event: {
              ...version.content.event,
              eventStatus: status as never,
              statusMessage: message,
            },
          },
        });
      }
    }
    return Promise.resolve();
  }

  // ----------------------------------------------------------------------------- redirects

  findRedirect(market: MarketContext, fromSlug: string): Promise<RedirectRecord | null> {
    const found = [...this.t.redirects]
      .filter(([k]) => inMarket(market, k))
      .map(([, r]) => r)
      .find((r) => r.fromSlug === fromSlug);
    return Promise.resolve(found ? { fromSlug: found.fromSlug, postId: found.postId } : null);
  }

  insertRedirect(
    market: MarketContext,
    redirect: {
      readonly id: Id<'BlogRedirect'>;
      readonly fromSlug: string;
      readonly postId: PostId;
    },
  ): Promise<void> {
    this.t.redirects.set(key(market, redirect.fromSlug), { ...redirect });
    return Promise.resolve();
  }

  deleteRedirect(market: MarketContext, fromSlug: string): Promise<void> {
    this.t.redirects.delete(key(market, fromSlug));
    return Promise.resolve();
  }

  // -------------------------------------------------------------------------------- quota

  quotaUsed(market: MarketContext, sellerId: Id<'Seller'>, period: string): Promise<number> {
    return Promise.resolve(this.t.quotas.get(key(market, `${sellerId}|${period}`)) ?? 0);
  }

  consumeQuota(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    period: string,
    limit: number,
  ): Promise<boolean> {
    const k = key(market, `${sellerId}|${period}`);
    const used = this.t.quotas.get(k) ?? 0;
    if (used >= limit) return Promise.resolve(false);
    this.t.quotas.set(k, used + 1);
    return Promise.resolve(true);
  }

  // -------------------------------------------------------------------------------- public

  private liveRows(market: MarketContext): PublicRow[] {
    return this.allPosts(market)
      .filter((post) => post.status === 'published' && post.liveVersionId !== null)
      .flatMap((post) => {
        const version = this.t.versions.get(key(market, post.liveVersionId!));
        return version === undefined
          ? []
          : [{ post, version: { ...version, content: { ...version.content, body: [] } } }];
      });
  }

  listPublished(
    market: MarketContext,
    filter: PublicFilter,
    page: { readonly limit: number; readonly offset: number },
  ): Promise<readonly PublicRow[]> {
    return Promise.resolve(
      this.liveRows(market)
        .filter(
          (row) =>
            (filter.kind === undefined || row.post.kind === filter.kind) &&
            (filter.categoryIds === undefined ||
              (row.version.content.categoryId !== null &&
                filter.categoryIds.includes(row.version.content.categoryId as CategoryId))) &&
            (filter.tagIds === undefined ||
              row.version.content.tagIds.some((id) => filter.tagIds!.includes(id as TagId))) &&
            (filter.linked === undefined ||
              row.version.content.links.some(
                (link) => link.type === filter.linked!.type && link.id === filter.linked!.id,
              )),
        )
        .sort(
          (a, b) =>
            Number(b.post.featured) - Number(a.post.featured) ||
            compareInstants(b.post.publishedAt!, a.post.publishedAt!) ||
            (a.post.id < b.post.id ? 1 : -1),
        )
        .slice(page.offset, page.offset + page.limit),
    );
  }

  upcomingEvents(
    market: MarketContext,
    now: Temporal.Instant,
    limit: number,
  ): Promise<readonly PublicRow[]> {
    return Promise.resolve(
      this.liveRows(market)
        .filter(
          (row) =>
            row.post.kind === 'event' &&
            row.version.content.event !== null &&
            compareInstants(row.version.content.event.endsAt, now) > 0,
        )
        .sort((a, b) =>
          compareInstants(a.version.content.event!.startsAt, b.version.content.event!.startsAt),
        )
        .slice(0, limit),
    );
  }

  siteUses(
    market: MarketContext,
    only?: { readonly categoryIds?: readonly CategoryId[]; readonly tagIds?: readonly TagId[] },
  ): Promise<readonly SiteUse[]> {
    const inSet = ({ version }: PublicRow) =>
      only === undefined ||
      (version.content.categoryId !== null &&
        (only.categoryIds ?? []).includes(version.content.categoryId as CategoryId)) ||
      version.content.tagIds.some((id) => (only.tagIds ?? []).includes(id as TagId));
    this.siteUseReads.push(only === undefined ? 'all' : 'only');
    return Promise.resolve(
      this.liveRows(market)
        .filter(inSet)
        .map(({ post, version }) => ({
          postId: post.id,
          categoryId: version.content.categoryId,
          tagIds: version.content.tagIds,
        })),
    );
  }

  async imageShown(market: MarketContext, mediaId: string): Promise<boolean> {
    // The library is another store here; the Prisma store refuses a picture with no row first.
    // The cover of a category on the site counts as a post's does.
    const categories = await this.listCategories(market);
    const byId = new Map(categories.map((c) => [c.id as string, c]));
    if (categories.some((c) => c.coverImageId === mediaId && shownOnSite(c, byId))) return true;
    // Read the live version itself: `liveRows` leaves the body out, as the list reads do.
    return this.allPosts(market)
      .filter((post) => post.status === 'published' && post.liveVersionId !== null)
      .some((post) => {
        const content = this.t.versions.get(key(market, post.liveVersionId!))?.content;
        return (
          content !== undefined &&
          (content.coverImageId === mediaId ||
            content.body.some((block) => block.type === 'image' && block.imageId === mediaId))
        );
      });
  }

  // ------------------------------------------------------------------------------ taxonomy

  listCategories(market: MarketContext): Promise<readonly CategoryRecord[]> {
    return Promise.resolve(
      [...this.t.categories]
        .filter(([k]) => inMarket(market, k))
        .map(([, c]) => c)
        .sort((a, b) => a.position - b.position || (a.slug < b.slug ? -1 : 1)),
    );
  }

  findCategory(market: MarketContext, id: CategoryId): Promise<CategoryRecord | null> {
    return Promise.resolve(this.t.categories.get(key(market, id)) ?? null);
  }

  async findCategoryBySlug(market: MarketContext, slug: string): Promise<CategoryRecord | null> {
    return (await this.listCategories(market)).find((c) => c.slug === slug) ?? null;
  }

  insertCategory(market: MarketContext, category: CategoryRecord): Promise<void> {
    this.t.categories.set(key(market, category.id), category);
    return Promise.resolve();
  }

  /** Counts the category-tree locks taken, so a test can see every write takes it. */
  categoryLocks = 0;
  /** Each `siteUses` read: `all` (every published post) or `only` (a page's own set). */
  readonly siteUseReads: string[] = [];

  lockCategories(): Promise<void> {
    this.categoryLocks += 1;
    return Promise.resolve();
  }

  saveCategory(market: MarketContext, category: CategoryRecord): Promise<void> {
    const stored = this.t.categories.get(key(market, category.id));
    // As in the database: the edit form never writes the merge or archive state.
    this.t.categories.set(
      key(market, category.id),
      stored === undefined
        ? category
        : {
            ...category,
            mergedIntoId: stored.mergedIntoId,
            mergedAt: stored.mergedAt,
            archivedAt: stored.archivedAt,
          },
    );
    return Promise.resolve();
  }

  patchCategory(market: MarketContext, id: CategoryId, patch: CategoryPatch): Promise<void> {
    const category = this.t.categories.get(key(market, id));
    if (category !== undefined) this.t.categories.set(key(market, id), { ...category, ...patch });
    return Promise.resolve();
  }

  repointMerged(market: MarketContext, from: CategoryId, to: CategoryId): Promise<void> {
    for (const [k, category] of this.t.categories) {
      if (inMarket(market, k) && category.mergedIntoId === from) {
        this.t.categories.set(k, { ...category, mergedIntoId: to });
      }
    }
    return Promise.resolve();
  }

  categoryInUse(market: MarketContext, id: CategoryId): Promise<boolean> {
    return Promise.resolve(
      [...this.t.versions].some(([k, v]) => inMarket(market, k) && v.content.categoryId === id),
    );
  }

  categoriesInUse(market: MarketContext): Promise<ReadonlySet<string>> {
    return Promise.resolve(
      new Set(
        [...this.t.versions]
          .filter(([k, v]) => inMarket(market, k) && v.content.categoryId !== null)
          .map(([, v]) => v.content.categoryId as string),
      ),
    );
  }

  categoryUses(market: MarketContext): Promise<readonly CategoryUse[]> {
    const categoryOf = (id: VersionId | null) =>
      id === null ? null : (this.t.versions.get(key(market, id))?.content.categoryId ?? null);
    return Promise.resolve(
      this.allPosts(market)
        .filter((post) => post.status !== 'archived')
        .map((post) => ({
          postId: post.id,
          live: categoryOf(post.liveVersionId),
          published: post.status === 'published',
          open: categoryOf(post.draftVersionId),
        }))
        .filter((use) => use.live !== null || use.open !== null),
    );
  }

  countDraftsSavedSince(
    market: MarketContext,
    category: CategoryId,
    since: Temporal.Instant,
  ): Promise<number> {
    return Promise.resolve(
      [...this.t.versions].filter(
        ([k, v]) =>
          inMarket(market, k) &&
          v.state === 'draft' &&
          v.content.categoryId === category &&
          Temporal.Instant.compare(v.updatedAt, since) >= 0,
      ).length,
    );
  }

  deleteCategory(market: MarketContext, id: CategoryId): Promise<void> {
    this.t.categories.delete(key(market, id));
    for (const [k, owner] of this.t.categoryRedirects) {
      if (inMarket(market, k) && owner === id) this.t.categoryRedirects.delete(k);
    }
    return Promise.resolve();
  }

  findCategoryRedirect(market: MarketContext, fromSlug: string): Promise<CategoryId | null> {
    return Promise.resolve(this.t.categoryRedirects.get(key(market, fromSlug)) ?? null);
  }

  addCategoryRedirect(
    market: MarketContext,
    redirect: { readonly id: string; readonly fromSlug: string; readonly categoryId: CategoryId },
  ): Promise<void> {
    this.t.categoryRedirects.set(key(market, redirect.fromSlug), redirect.categoryId);
    return Promise.resolve();
  }

  removeCategoryRedirect(market: MarketContext, fromSlug: string): Promise<void> {
    this.t.categoryRedirects.delete(key(market, fromSlug));
    return Promise.resolve();
  }

  listTags(market: MarketContext): Promise<readonly TagRecord[]> {
    return Promise.resolve(
      [...this.t.tags]
        .filter(([k]) => inMarket(market, k))
        .map(([, tag]) => tag)
        .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : 1)),
    );
  }

  async findTags(market: MarketContext, ids: readonly TagId[]): Promise<readonly TagRecord[]> {
    return (await this.listTags(market)).filter((tag) => ids.includes(tag.id));
  }

  async tagsMergedInto(market: MarketContext, id: TagId): Promise<readonly TagId[]> {
    return (await this.listTags(market)).filter((t) => t.mergedIntoId === id).map((t) => t.id);
  }

  async findTagBySlug(market: MarketContext, slug: string): Promise<TagRecord | null> {
    return (await this.listTags(market)).find((tag) => tag.slug === slug) ?? null;
  }

  insertTag(market: MarketContext, tag: TagRecord): Promise<void> {
    this.t.tags.set(key(market, tag.id), tag);
    return Promise.resolve();
  }

  /** Counts the tag locks taken, so a test can see every tag write takes it. */
  tagLocks = 0;

  lockTags(): Promise<void> {
    this.tagLocks += 1;
    return Promise.resolve();
  }

  saveTag(market: MarketContext, tag: TagRecord): Promise<void> {
    this.t.tags.set(key(market, tag.id), tag);
    return Promise.resolve();
  }

  repointMergedTags(market: MarketContext, from: TagId, to: TagId): Promise<void> {
    for (const [k, tag] of this.t.tags) {
      if (inMarket(market, k) && tag.mergedIntoId === from) {
        this.t.tags.set(k, { ...tag, mergedIntoId: to });
      }
    }
    return Promise.resolve();
  }

  tagInUse(market: MarketContext, id: TagId): Promise<boolean> {
    return Promise.resolve(
      [...this.t.versions].some(([k, v]) => inMarket(market, k) && v.content.tagIds.includes(id)),
    );
  }

  tagsInUse(market: MarketContext): Promise<ReadonlySet<string>> {
    return Promise.resolve(
      new Set(
        [...this.t.versions]
          .filter(([k]) => inMarket(market, k))
          .flatMap(([, v]) => v.content.tagIds),
      ),
    );
  }

  tagUses(market: MarketContext, only?: readonly TagId[]): Promise<readonly TagUse[]> {
    const versionOf = (id: VersionId | null) =>
      id === null ? null : (this.t.versions.get(key(market, id)) ?? null);
    return Promise.resolve(
      this.allPosts(market)
        .filter((post) => post.status !== 'archived')
        .map((post) => {
          const live = versionOf(post.liveVersionId);
          const open = versionOf(post.draftVersionId);
          return {
            postId: post.id,
            published: post.status === 'published',
            live: live?.content.tagIds ?? [],
            open: open?.content.tagIds ?? [],
            liveAt: live === null ? null : (live.publishedAt ?? live.updatedAt),
            openAt: open === null ? null : open.updatedAt,
          };
        })
        .filter((use) => use.live.length > 0 || use.open.length > 0)
        .filter(
          (use) =>
            only === undefined ||
            [...use.live, ...use.open].some((tag) => only.includes(tag as TagId)),
        ),
    );
  }

  countDraftsWithTagSince(
    market: MarketContext,
    tag: TagId,
    since: Temporal.Instant,
  ): Promise<number> {
    return Promise.resolve(
      [...this.t.versions].filter(
        ([k, v]) =>
          inMarket(market, k) &&
          v.state === 'draft' &&
          v.content.tagIds.includes(tag) &&
          Temporal.Instant.compare(v.updatedAt, since) >= 0,
      ).length,
    );
  }

  deleteTag(market: MarketContext, id: TagId): Promise<void> {
    this.t.tags.delete(key(market, id));
    for (const [k, owner] of this.t.tagRedirects) {
      if (inMarket(market, k) && owner === id) this.t.tagRedirects.delete(k);
    }
    return Promise.resolve();
  }

  findTagRedirect(market: MarketContext, fromSlug: string): Promise<TagId | null> {
    return Promise.resolve(this.t.tagRedirects.get(key(market, fromSlug)) ?? null);
  }

  addTagRedirect(
    market: MarketContext,
    redirect: { readonly id: string; readonly fromSlug: string; readonly tagId: TagId },
  ): Promise<void> {
    this.t.tagRedirects.set(key(market, redirect.fromSlug), redirect.tagId);
    return Promise.resolve();
  }

  removeTagRedirect(market: MarketContext, fromSlug: string): Promise<void> {
    this.t.tagRedirects.delete(key(market, fromSlug));
    return Promise.resolve();
  }
}

function compareInstants(a: Temporal.Instant, b: Temporal.Instant): number {
  return a.epochMilliseconds - b.epochMilliseconds;
}
