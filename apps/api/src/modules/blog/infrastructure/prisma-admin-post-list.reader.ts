import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { escapeLikeTerm } from '../../../platform/text/like-escape';
import type {
  AdminPostListReader,
  AdminPostListRow,
  ListTaxonomy,
} from '../application/ports/admin-post-list.reader';
import {
  type PostListCursor,
  type PostListFilter,
  type PostSort,
  type PostStatusCounts,
} from '../domain/admin-post-list';
import { POST_STATUSES, type PostStatus, type VersionState } from '../domain/lifecycle';
import { categoryFilterSet, tagFilterSet } from '../domain/taxonomy-tree';
import { toPost, type PostRow } from './prisma-blog.repository';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/**
 * What a row needs of the open version and of the live one: the title, the category and the tags
 * (the open version's state too). Bodies are never read.
 */
const VERSION = {
  title: true,
  categoryId: true,
  tags: { select: { tagId: true }, orderBy: { tagId: 'asc' as const } },
} as const;
const INCLUDE = {
  draftVersion: { select: { ...VERSION, state: true } },
  liveVersion: { select: VERSION },
} as const;

interface ListedVersion {
  readonly title: string;
  readonly categoryId: string | null;
  readonly tags: readonly { readonly tagId: string }[];
}

type Included = PostRow & {
  readonly draftVersion: (ListedVersion & { readonly state: string }) | null;
  readonly liveVersion: ListedVersion | null;
};

/** The title, category and tags come from one version: the open one, else the live one. */
const toRow = (row: Included): AdminPostListRow => {
  const shown = row.draftVersion ?? row.liveVersion;
  return {
    post: toPost(row),
    title: shown?.title ?? '',
    openState: (row.draftVersion?.state ?? null) as VersionState | null,
    categoryId: shown?.categoryId ?? null,
    tagIds: shown?.tags.map((tag) => tag.tagId) ?? [],
  };
};

/**
 * The WHERE of a filter; every branch keeps the Market's own posts only. `categories` is the set
 * of the category filter (read beforehand), null without one.
 */
function where(
  market: MarketContext,
  filter: PostListFilter,
  categories: readonly string[] | null,
  tags: readonly string[] | null,
) {
  const and: object[] = [];
  if (categories !== null) {
    // The live or the open version is in the set (the category's `allWithSubcategories` count).
    const inSet = { is: { categoryId: { in: [...categories] } } };
    and.push({ OR: [{ draftVersion: inSet }, { liveVersion: inSet }] });
  }
  if (tags !== null) {
    // The live or the open version carries the tag or a tag merged into it.
    const carries = { is: { tags: { some: { tagId: { in: [...tags] } } } } };
    and.push({ OR: [{ draftVersion: carries }, { liveVersion: carries }] });
  }
  if (filter.reviewer !== null) {
    // The version under review is neither written nor sent by the reviewer (separation of duties;
    // the approve use case still checks every writer of the round).
    and.push({
      draftVersion: {
        is: {
          state: 'in_review',
          createdBy: { not: filter.reviewer },
          OR: [{ submittedBy: null }, { submittedBy: { not: filter.reviewer } }],
        },
      },
    });
  }
  if (filter.search !== null) {
    // `%` and `_` match themselves: the term is escaped for LIKE.
    const contains = { contains: escapeLikeTerm(filter.search), mode: 'insensitive' as const };
    and.push({
      OR: [
        { slug: contains },
        { draftVersion: { is: { title: contains } } },
        { liveVersion: { is: { title: contains } } },
      ],
    });
  }
  return {
    marketId: market.marketId,
    ...(filter.status === null ? {} : { status: filter.status }),
    ...(filter.kind === null ? {} : { kind: filter.kind }),
    ...(filter.ownerType === null ? {} : { ownerType: filter.ownerType }),
    ...(filter.sellerId === null ? {} : { sellerId: filter.sellerId }),
    ...(filter.featured === null ? {} : { featured: filter.featured }),
    ...(filter.from === null && filter.to === null
      ? {}
      : {
          updatedAt: {
            ...(filter.from === null ? {} : { gte: toDate(filter.from) }),
            ...(filter.to === null ? {} : { lt: toDate(filter.to) }),
          },
        }),
    AND: and,
  };
}

function orderBy(sort: PostSort) {
  const tie = { id: sort.direction };
  switch (sort.key) {
    case 'updated':
      return [{ updatedAt: sort.direction }, tie];
    case 'published':
      // Never published: last either way.
      return [{ publishedAt: { sort: sort.direction, nulls: 'last' as const } }, tie];
    case 'scheduled':
      // Not scheduled: last either way.
      return [{ scheduledAt: { sort: sort.direction, nulls: 'last' as const } }, tie];
    default:
      return [{ createdAt: sort.direction }, tie];
  }
}

/**
 * {@link AdminPostListReader} on `blog.posts`, scoped by `marketId` in every `where`. Read-only;
 * the default order (created, newest first) runs on the (market, status, created, id) index.
 */
export class PrismaAdminPostListReader implements AdminPostListReader {
  constructor(private readonly prisma: PrismaService) {}

  /** The WHERE of a filter, with the category set read first when a category is asked for. */
  async #where(market: MarketContext, filter: PostListFilter) {
    if (filter.categoryId === null && filter.tagId === null)
      return where(market, filter, null, null);
    const taxonomy = await this.taxonomy(market);
    const categories =
      filter.categoryId === null ? null : categoryFilterSet(filter.categoryId, taxonomy.categories);
    const tags = filter.tagId === null ? null : tagFilterSet(filter.tagId, taxonomy.tags);
    return where(market, filter, categories, tags);
  }

  async taxonomy(market: MarketContext): Promise<ListTaxonomy> {
    const db = this.prisma.tx(market);
    const [categories, tags] = await Promise.all([
      db.blogCategory.findMany({
        where: { marketId: market.marketId },
        select: {
          id: true,
          parentId: true,
          shown: true,
          mergedIntoId: true,
          archivedAt: true,
          names: { select: { locale: true, name: true } },
        },
        orderBy: [{ position: 'asc' }, { slug: 'asc' }],
      }),
      db.blogTag.findMany({
        where: { marketId: market.marketId },
        select: { id: true, name: true, mergedIntoId: true },
        orderBy: { slug: 'asc' },
      }),
    ]);
    return {
      categories: categories.map((category) => ({
        id: category.id,
        parentId: category.parentId,
        shown: category.shown,
        mergedIntoId: category.mergedIntoId,
        archivedAt: category.archivedAt,
        names: new Map(category.names.map((name) => [name.locale, name.name])),
      })),
      tags,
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
    const base = await this.#where(market, filter);
    const rows = await this.prisma.tx(market).blogPost.findMany({
      where:
        after === null
          ? base
          : {
              ...base,
              AND: [
                ...base.AND,
                // The plain bound lets the index start at the cursor; the OR keeps the tie order.
                { createdAt: { lte: toDate(after.createdAt) } },
                {
                  OR: [
                    { createdAt: { lt: toDate(after.createdAt) } },
                    { createdAt: toDate(after.createdAt), id: { lt: after.id } },
                  ],
                },
              ],
            },
      include: INCLUDE,
      orderBy: orderBy(sort),
      skip: offset,
      take: limit,
    });
    return rows.map((row) => toRow(row as unknown as Included));
  }

  async idsPage(market: MarketContext, filter: PostListFilter, sort: PostSort, limit: number) {
    const rows = await this.prisma.tx(market).blogPost.findMany({
      where: await this.#where(market, filter),
      orderBy: orderBy(sort),
      take: limit,
      select: { id: true },
    });
    return rows.map((row) => row.id as Id<'BlogPost'>);
  }

  async count(market: MarketContext, filter: PostListFilter) {
    return this.prisma.tx(market).blogPost.count({ where: await this.#where(market, filter) });
  }

  async countByStatus(market: MarketContext): Promise<PostStatusCounts> {
    const groups = await this.prisma.tx(market).blogPost.groupBy({
      by: ['status'],
      where: { marketId: market.marketId },
      _count: { _all: true },
    });
    const counts = Object.fromEntries(POST_STATUSES.map((s) => [s, 0])) as Record<
      PostStatus,
      number
    >;
    for (const group of groups) {
      if ((POST_STATUSES as readonly string[]).includes(group.status)) {
        counts[group.status as PostStatus] = group._count._all;
      }
    }
    return counts;
  }

  async byIds(market: MarketContext, ids: readonly Id<'BlogPost'>[]) {
    if (ids.length === 0) return [];
    const rows = await this.prisma.tx(market).blogPost.findMany({
      where: { marketId: market.marketId, id: { in: [...ids] } },
      include: INCLUDE,
    });
    return rows.map((row) => toRow(row as unknown as Included));
  }
}
