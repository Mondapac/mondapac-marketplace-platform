import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type {
  AdminPostListReader,
  AdminPostListRow,
  ListTaxonomy,
} from '../../src/modules/blog/application/ports/admin-post-list.reader';
import type {
  BlogRepository,
  VersionRecord,
} from '../../src/modules/blog/application/ports/blog.repository';
import type {
  PostListCursor,
  PostListFilter,
  PostSort,
  PostStatusCounts,
} from '../../src/modules/blog/domain/admin-post-list';
import { POST_STATUSES, type PostStatus } from '../../src/modules/blog/domain/lifecycle';
import { categoryFilterSet, tagFilterSet } from '../../src/modules/blog/domain/taxonomy-tree';

// In-memory stand-in for the admin Blog posts list (list 26), with the filter, sort and cursor of
// the Prisma reader, over the rows a BlogRepository lists (titles of the open or live version).

const ALL = 1_000_000;

/** A row with its two versions, which the category, tag and review filters read. */
interface Listed extends AdminPostListRow {
  readonly open: VersionRecord | null;
  readonly live: VersionRecord | null;
}

function matches(
  row: Listed,
  filter: PostListFilter,
  categories: ReadonlySet<string> | null,
  tags: ReadonlySet<string> | null,
): boolean {
  const p = row.post;
  const versions = [row.open, row.live].filter((v): v is VersionRecord => v !== null);
  if (
    categories !== null &&
    !versions.some((v) => v.content.categoryId !== null && categories.has(v.content.categoryId))
  ) {
    return false;
  }
  if (tags !== null && !versions.some((v) => v.content.tagIds.some((id) => tags.has(id)))) {
    return false;
  }
  if (filter.reviewer !== null) {
    const open = row.open;
    if (
      open === null ||
      open.state !== 'in_review' ||
      open.createdBy === filter.reviewer ||
      open.submittedBy === filter.reviewer
    ) {
      return false;
    }
  }
  if (filter.status !== null && p.status !== filter.status) return false;
  if (filter.kind !== null && p.kind !== filter.kind) return false;
  if (filter.ownerType !== null && p.ownerType !== filter.ownerType) return false;
  if (filter.sellerId !== null && p.sellerId !== filter.sellerId) return false;
  if (filter.featured !== null && p.featured !== filter.featured) return false;
  if (filter.search !== null) {
    const needle = filter.search.toLowerCase();
    if (!p.slug.toLowerCase().includes(needle) && !row.title.toLowerCase().includes(needle)) {
      return false;
    }
  }
  if (filter.from !== null && Temporal.Instant.compare(p.updatedAt, filter.from) < 0) return false;
  if (filter.to !== null && Temporal.Instant.compare(p.updatedAt, filter.to) >= 0) return false;
  return true;
}

function compare(a: Listed, b: Listed, sort: PostSort): number {
  const sign = sort.direction === 'asc' ? 1 : -1;
  let order: number;
  switch (sort.key) {
    case 'published':
    case 'scheduled': {
      const field = sort.key === 'published' ? 'publishedAt' : 'scheduledAt';
      const x = a.post[field];
      const y = b.post[field];
      if ((x === null) !== (y === null)) return x === null ? 1 : -1;
      order = x === null || y === null ? 0 : Temporal.Instant.compare(x, y);
      break;
    }
    case 'updated':
      order = Temporal.Instant.compare(a.post.updatedAt, b.post.updatedAt);
      break;
    default:
      order = Temporal.Instant.compare(a.post.createdAt, b.post.createdAt);
  }
  if (order === 0) order = a.post.id < b.post.id ? -1 : a.post.id > b.post.id ? 1 : 0;
  return order * sign;
}

export class MemoryAdminPostList implements AdminPostListReader {
  /** Every read, so a test can see that nothing was read before a refusal. */
  reads = 0;

  constructor(private readonly posts: BlogRepository) {}

  async #rows(market: MarketContext): Promise<Listed[]> {
    this.reads += 1;
    const rows = await this.posts.listPosts(market, {}, { limit: ALL, offset: 0 });
    return Promise.all(
      rows.map(async (row) => {
        const { post } = row;
        const open =
          post.draftVersionId === null
            ? null
            : await this.posts.findVersion(market, post.id, post.draftVersionId);
        const live =
          post.liveVersionId === null
            ? null
            : await this.posts.findVersion(market, post.id, post.liveVersionId);
        const shown = open ?? live;
        return {
          ...row,
          open,
          live,
          categoryId: shown?.content.categoryId ?? null,
          tagIds: [...(shown?.content.tagIds ?? [])].sort(),
        };
      }),
    );
  }

  async #sets(market: MarketContext, filter: PostListFilter) {
    if (filter.categoryId === null && filter.tagId === null)
      return { categories: null, tags: null };
    const { categories, tags } = await this.taxonomy(market);
    return {
      categories:
        filter.categoryId === null
          ? null
          : new Set(categoryFilterSet(filter.categoryId, categories)),
      tags: filter.tagId === null ? null : new Set(tagFilterSet(filter.tagId, tags)),
    };
  }

  async #matching(market: MarketContext, filter: PostListFilter): Promise<Listed[]> {
    const { categories, tags } = await this.#sets(market, filter);
    return (await this.#rows(market)).filter((r) => matches(r, filter, categories, tags));
  }

  async taxonomy(market: MarketContext): Promise<ListTaxonomy> {
    const [categories, tags] = await Promise.all([
      this.posts.listCategories(market),
      this.posts.listTags(market),
    ]);
    return {
      categories: categories.map((category) => ({
        id: category.id,
        parentId: category.parentId,
        shown: category.shown,
        mergedIntoId: category.mergedIntoId,
        archivedAt: category.archivedAt,
        names: category.names,
      })),
      tags: tags.map((tag) => ({ id: tag.id, name: tag.name, mergedIntoId: tag.mergedIntoId })),
    };
  }

  /** The row as a reader answers it, without the versions this stand-in keeps for its filters. */
  static #plain(row: Listed): AdminPostListRow {
    return {
      post: row.post,
      title: row.title,
      openState: row.openState,
      categoryId: row.categoryId,
      tagIds: row.tagIds,
    };
  }

  async page(
    market: MarketContext,
    filter: PostListFilter,
    sort: PostSort,
    offset: number,
    limit: number,
    after: PostListCursor | null = null,
  ) {
    const rows = (await this.#matching(market, filter))
      .filter((r) => {
        if (after === null) return true;
        const c = Temporal.Instant.compare(r.post.createdAt, after.createdAt);
        return c < 0 || (c === 0 && r.post.id < after.id);
      })
      .sort((a, b) => compare(a, b, sort));
    return rows.slice(offset, offset + limit).map((r) => MemoryAdminPostList.#plain(r));
  }

  async idsPage(market: MarketContext, filter: PostListFilter, sort: PostSort, limit: number) {
    return (await this.page(market, filter, sort, 0, limit)).map((r) => r.post.id);
  }

  async count(market: MarketContext, filter: PostListFilter) {
    return (await this.#matching(market, filter)).length;
  }

  async countByStatus(market: MarketContext): Promise<PostStatusCounts> {
    const counts = Object.fromEntries(POST_STATUSES.map((s) => [s, 0])) as Record<
      PostStatus,
      number
    >;
    for (const r of await this.#rows(market)) counts[r.post.status] += 1;
    return counts;
  }

  async byIds(market: MarketContext, ids: readonly Id<'BlogPost'>[]) {
    return (await this.#rows(market))
      .filter((r) => ids.includes(r.post.id))
      .map((r) => MemoryAdminPostList.#plain(r));
  }
}
