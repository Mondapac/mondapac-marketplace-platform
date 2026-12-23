import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import type { Block } from '../domain/body';
import { POST_KINDS } from '../domain/content';
import type { PostKind, PostLink } from '../domain/content';
import { closedObject, problem, uuid } from '../domain/fields';
import type { Problems } from '../domain/fields';
import { isPublic, publicAbsence } from '../domain/lifecycle';
import { isValidSlug } from '../domain/slug';
import {
  categoryAddress,
  countSiteCategories,
  countSiteTags,
  siteCategoryId,
  siteCategorySet,
  siteTagIds,
  tagAddress,
} from '../domain/public-reads';
import { shownOnSite } from '../domain/taxonomy-tree';
import type { BlogDependencies } from './blog-dependencies';
import type { BlogMarketPolicy } from './ports/blog-policy';
import type { BlogFailure } from './failures';
import { fieldsOf, policyOf } from './post-support';
import type { EventView } from './post-support';
import { eventView } from './post-support';
import type {
  CategoryId,
  CategoryRecord,
  PostRecord,
  PublicRow,
  TagId,
  TagRecord,
  VersionRecord,
} from './ports/blog.repository';

// What buyers read, with no session: the live version of published posts only. A paused or archived
// post that was on the site answers 410 so that search engines drop it; one that never was, and any
// unknown address, answers 404. An old address answers where the post is now.
//
// Categories and tags (blog upgrade PR 4.2, rules in domain/public-reads.ts): a post shows under its
// category's merge target, and with no category when that one is not on the site (hidden, hidden by
// its parent, archived); its tags show through their merge targets, hidden ones left out, each once.
// A category or tag filter reads the whole merge set (and a category's subcategories on the site);
// an old or merged address answers where it lives now; counts are of distinct live posts.

/** A category or tag as a card names it, in the asked locale (else the Market's default). */
export interface PublicTermRef {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
}

export interface PublicPostCard {
  readonly id: string;
  readonly kind: PostKind;
  readonly slug: string;
  readonly title: string;
  readonly excerpt: string;
  readonly coverImageId: string | null;
  readonly coverAlt: string | null;
  /** The category the post shows under on the site (merge target), null when none is shown. */
  readonly categoryId: string | null;
  readonly category: PublicTermRef | null;
  /** The tags shown on the site: merge targets, hidden ones left out, each once. */
  readonly tagIds: readonly string[];
  readonly tags: readonly PublicTermRef[];
  readonly authorDisplay: string | null;
  readonly sellerId: string | null;
  readonly featured: boolean;
  readonly publishedAt: Temporal.Instant | null;
  readonly event: EventView | null;
}

export interface PublicPost extends PublicPostCard {
  readonly body: readonly Block[];
  readonly seoTitle: string | null;
  readonly seoDescription: string | null;
  readonly links: readonly PostLink[];
}

export interface PublicPage {
  readonly items: readonly PublicPostCard[];
  readonly page: number;
  readonly pageSize: number;
  readonly hasMore: boolean;
}

export type PublicAnswer =
  | { readonly kind: 'post'; readonly post: PublicPost }
  | { readonly kind: 'redirect'; readonly slug: string };

/** The names the cards of one answer need: every category, and the tags of the rows. */
interface SiteNames {
  readonly locale: string;
  readonly defaultLocale: string;
  readonly categories: ReadonlyMap<string, CategoryRecord>;
  readonly tags: ReadonlyMap<string, TagRecord>;
}

function categoryName(
  category: CategoryRecord,
  names: Pick<SiteNames, 'locale' | 'defaultLocale'>,
) {
  return (
    category.names.get(names.locale) ?? category.names.get(names.defaultLocale) ?? category.slug
  );
}

/** A tag's name and description in the asked language, else the Market's default language. */
function tagText(tag: TagRecord, locale: string) {
  const text = tag.translations.get(locale);
  return { name: text?.name ?? tag.name, description: text?.description ?? tag.description };
}

const categoryRef = (category: CategoryRecord, names: SiteNames): PublicTermRef => ({
  id: category.id,
  slug: category.slug,
  name: categoryName(category, names),
});

const tagRef = (tag: TagRecord, locale: string): PublicTermRef => ({
  id: tag.id,
  slug: tag.slug,
  name: tagText(tag, locale).name,
});

/** Loads the categories and the tags (with their merge targets) that `rows` name. */
async function siteNames(
  deps: BlogDependencies,
  market: MarketContext,
  locale: string,
  defaultLocale: string,
  rows: readonly PublicRow[],
  categories?: readonly CategoryRecord[],
): Promise<SiteNames> {
  const all = categories ?? (await deps.posts.listCategories(market));
  const tags = new Map<string, TagRecord>();
  const wanted = [...new Set(rows.flatMap((row) => row.version.content.tagIds))] as TagId[];
  if (wanted.length > 0) {
    for (const tag of await deps.posts.findTags(market, wanted)) tags.set(tag.id, tag);
    const targets = [...tags.values()]
      .map((tag) => tag.mergedIntoId)
      .filter((id): id is TagId => id !== null && !tags.has(id));
    if (targets.length > 0) {
      for (const tag of await deps.posts.findTags(market, [...new Set(targets)])) {
        tags.set(tag.id, tag);
      }
    }
  }
  return {
    locale,
    defaultLocale,
    categories: new Map(all.map((c) => [c.id as string, c])),
    tags,
  };
}

function authorOf(post: PostRecord, version: VersionRecord, defaultAuthor: string): string | null {
  if (post.ownerType === 'seller') return null;
  return version.content.authorDisplay ?? defaultAuthor;
}

function cardOf(row: PublicRow, defaultAuthor: string, names: SiteNames): PublicPostCard {
  const { post, version } = row;
  const content = version.content;
  const categoryId = siteCategoryId(content.categoryId, names.categories);
  const tagIds = siteTagIds(content.tagIds, names.tags);
  return {
    id: post.id,
    kind: post.kind,
    slug: post.slug,
    title: content.title,
    excerpt: content.excerpt,
    coverImageId: content.coverImageId,
    coverAlt: content.coverAlt,
    categoryId,
    category: categoryId === null ? null : categoryRef(names.categories.get(categoryId)!, names),
    tagIds,
    tags: tagIds.map((id) => tagRef(names.tags.get(id)!, names.locale)),
    authorDisplay: authorOf(post, version, defaultAuthor),
    sellerId: post.sellerId,
    featured: post.featured,
    publishedAt: post.publishedAt,
    event: content.event === null ? null : eventView(content.event),
  };
}

/** The asked locale when the Market publishes it, else the Market's default. */
export function localeOf(policy: BlogMarketPolicy, asked: unknown): string {
  return typeof asked === 'string' &&
    (policy.publishedLocales ?? policy.supportedLocales).includes(asked)
    ? asked
    : policy.defaultLocale;
}

const LIST_KEYS = ['kind', 'category', 'tag', 'page', 'locale'] as const;

/**
 * Published posts, newest first; by kind, category address or tag address; paged by the Market's
 * page size. A category reads its site set (itself, the categories merged into it and its
 * subcategories on the site, with theirs); a tag its merge set; an old or merged address the set of
 * where it lives now. A category or tag that is not on the site answers an empty page.
 */
export async function listPublished(
  deps: BlogDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<PublicPage, BlogFailure>> {
  const { market } = context;
  const policy = policyOf(deps, market);
  if (policy === null) return err({ code: 'blog.unavailable' });
  const problems: Problems = [];
  const q = input?.query ?? {};
  if (!closedObject(problems, '', q, LIST_KEYS)) return err(fieldsOf(problems));
  let kind: PostKind | undefined;
  if (q.kind !== undefined) {
    if ((POST_KINDS as readonly unknown[]).includes(q.kind)) kind = q.kind as PostKind;
    else problem(problems, 'kind', 'value');
  }
  for (const key of ['category', 'tag'] as const) {
    if (q[key] !== undefined && (typeof q[key] !== 'string' || !isValidSlugShape(q[key]))) {
      problem(problems, key, 'format');
    }
  }
  let page = 1;
  if (q.page !== undefined) {
    const parsed =
      typeof q.page === 'string' && /^\d{1,4}$/u.test(q.page) ? Number(q.page) : Number.NaN;
    if (!Number.isInteger(parsed) || parsed < 1) problem(problems, 'page', 'value');
    else page = parsed;
  }
  if (problems.length > 0) return err(fieldsOf(problems));
  const locale = localeOf(policy, q.locale);

  return deps.unitOfWork.run<PublicPage, BlogFailure>(
    market,
    async () => {
      const categories = await deps.posts.listCategories(market);
      let categoryIds: CategoryId[] | undefined;
      let tagIds: TagId[] | undefined;
      if (typeof q.category === 'string') {
        const address = await findCategoryAddress(deps, market, q.category, categories);
        if (address === null) return ok(emptyPage(page, policy.pageSize));
        categoryIds = [...siteCategorySet(address.item.id, categories)] as CategoryId[];
      }
      if (typeof q.tag === 'string') {
        const address = await findTagAddress(deps, market, q.tag);
        if (address === null) return ok(emptyPage(page, policy.pageSize));
        const final = address.item.id;
        tagIds = [final, ...(await deps.posts.tagsMergedInto(market, final))];
      }
      const rows = await deps.posts.listPublished(
        market,
        {
          ...(kind === undefined ? {} : { kind }),
          ...(categoryIds === undefined ? {} : { categoryIds }),
          ...(tagIds === undefined ? {} : { tagIds }),
        },
        { limit: policy.pageSize + 1, offset: (page - 1) * policy.pageSize },
      );
      const shown = rows.slice(0, policy.pageSize);
      const names = await siteNames(deps, market, locale, policy.defaultLocale, shown, categories);
      return ok({
        items: shown.map((row) => cardOf(row, policy.defaultAuthorDisplay, names)),
        page,
        pageSize: policy.pageSize,
        hasMore: rows.length > policy.pageSize,
      });
    },
    { readOnly: true },
  );
}

/** How many posts "From the blog" shows on a product or brand page. */
export const LINKED_POSTS_LIMIT = 3;

const LINKED_KEYS = ['product', 'brand', 'locale'] as const;

/**
 * "From the blog" (blog upgrade PR 4.6): the newest live posts whose live version links the product
 * or the brand (exactly one: `product` an id, `brand` the brand page's address, which catalog turns
 * into the active brand's id), at most {@link LINKED_POSTS_LIMIT}, the featured post first. An
 * address no active brand has answers no items. The buyer site joins them to its product and brand pages; catalog never
 * reads the blog. Cards as in the list, so a post shows under its site category and tags.
 */
export async function listLinked(
  deps: BlogDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<{ readonly items: readonly PublicPostCard[] }, BlogFailure>> {
  const { market } = context;
  const policy = policyOf(deps, market);
  if (policy === null) return err({ code: 'blog.unavailable' });
  const problems: Problems = [];
  const q = input?.query ?? {};
  if (!closedObject(problems, '', q, LINKED_KEYS) || problems.length > 0) {
    return err(fieldsOf(problems));
  }
  const given = (['product', 'brand'] as const).filter((key) => q[key] !== undefined);
  if (given.length !== 1) {
    problem(problems, 'product', given.length === 0 ? 'required' : 'value');
    return err(fieldsOf(problems));
  }
  const type = given[0]!;
  let id: string | null;
  if (type === 'product') {
    id = uuid(problems, 'product', q.product);
    if (id === null) return err(fieldsOf(problems));
  } else {
    // The brand page knows its address only; catalog names the active brand it belongs to.
    if (typeof q.brand !== 'string' || !isValidSlugShape(q.brand)) {
      problem(problems, 'brand', 'format');
      return err(fieldsOf(problems));
    }
    const brand = await deps.links.brandIdBySlug(context, q.brand);
    if (!brand.ok) return err(brand.error);
    id = brand.value;
  }
  if (id === null) return ok({ items: [] });
  const linked = { type, id };
  const locale = localeOf(policy, q.locale);

  return deps.unitOfWork.run<{ readonly items: readonly PublicPostCard[] }, BlogFailure>(
    market,
    async () => {
      const rows = await deps.posts.listPublished(
        market,
        { linked },
        { limit: LINKED_POSTS_LIMIT, offset: 0 },
      );
      const names = await siteNames(deps, market, locale, policy.defaultLocale, rows);
      return ok({ items: rows.map((row) => cardOf(row, policy.defaultAuthorDisplay, names)) });
    },
    { readOnly: true },
  );
}

const isValidSlugShape = (value: string): boolean =>
  value.length <= 80 && /^[a-z0-9]+(-[a-z0-9]+)*$/u.test(value);

const emptyPage = (page: number, pageSize: number): PublicPage => ({
  items: [],
  page,
  pageSize,
  hasMore: false,
});

/** Where a category address leads (see `categoryAddress`): its own slug first, then an old one. */
async function findCategoryAddress(
  deps: BlogDependencies,
  market: MarketContext,
  slug: string,
  categories: readonly CategoryRecord[],
) {
  const byId = new Map<string, CategoryRecord>(categories.map((c) => [c.id, c]));
  const bySlug = categories.find((c) => c.slug === slug) ?? null;
  let byOldSlug: CategoryRecord | null = null;
  if (bySlug === null) {
    const owner = await deps.posts.findCategoryRedirect(market, slug);
    byOldSlug = owner === null ? null : (byId.get(owner) ?? null);
  }
  return categoryAddress(bySlug, byOldSlug, byId);
}

/** Where a tag address leads (see `tagAddress`): its own slug first, then an old one. */
async function findTagAddress(deps: BlogDependencies, market: MarketContext, slug: string) {
  const bySlug = await deps.posts.findTagBySlug(market, slug);
  let byOldSlug: TagRecord | null = null;
  if (bySlug === null) {
    const owner = await deps.posts.findTagRedirect(market, slug);
    byOldSlug = owner === null ? null : ((await deps.posts.findTags(market, [owner]))[0] ?? null);
  }
  const found = bySlug ?? byOldSlug;
  if (found === null) return null;
  const byId = new Map<string, TagRecord>([[found.id, found]]);
  if (found.mergedIntoId !== null) {
    for (const tag of await deps.posts.findTags(market, [found.mergedIntoId])) {
      byId.set(tag.id, tag);
    }
  }
  return tagAddress(bySlug, byOldSlug, byId);
}

/** One published post by address; an old address answers a redirect; 410 and 404 as above. */
export async function viewPublishedPost(
  deps: BlogDependencies,
  context: CallContext,
  input: { readonly slug: unknown; readonly locale?: unknown },
): Promise<Result<PublicAnswer, BlogFailure>> {
  const { market } = context;
  const policy = policyOf(deps, market);
  if (policy === null) return err({ code: 'blog.unavailable' });
  if (typeof input?.slug !== 'string' || !isValidSlug(input.slug))
    return err({ code: 'blog.not-found' });
  const slug = input.slug;
  const locale = localeOf(policy, input.locale);
  return deps.unitOfWork.run<PublicAnswer, BlogFailure>(
    market,
    async () => {
      const direct = await deps.posts.findPostBySlug(market, slug);
      if (direct !== null) return answerFor(deps, market, direct, policy, locale, false);
      const redirect = await deps.posts.findRedirect(market, slug);
      if (redirect === null) return err({ code: 'blog.not-found' });
      const target = await deps.posts.findPost(market, redirect.postId);
      if (target === null) return err({ code: 'blog.not-found' });
      return answerFor(deps, market, target, policy, locale, true);
    },
    { readOnly: true },
  );
}

async function answerFor(
  deps: BlogDependencies,
  market: MarketContext,
  post: PostRecord,
  policy: BlogMarketPolicy,
  locale: string,
  viaRedirect: boolean,
): Promise<Result<PublicAnswer, BlogFailure>> {
  const facts = {
    status: post.status,
    hasLive: post.liveVersionId !== null,
    everPublished: post.publishedAt !== null,
  };
  if (!isPublic(facts)) {
    return err({ code: publicAbsence(facts) === 'gone' ? 'blog.gone' : 'blog.not-found' });
  }
  if (viaRedirect) return ok({ kind: 'redirect', slug: post.slug });
  const version = await deps.posts.findVersion(
    market,
    post.id,
    post.liveVersionId as Id<'BlogPostVersion'>,
  );
  if (version === null) return err({ code: 'blog.not-found' });
  return ok({
    kind: 'post',
    post: await postViewOf(deps, market, post, version, policy, locale),
  });
}

/**
 * One version of a post as buyers would read it: the public post shape, its category and tags as
 * the site shows them now. The live version for the public read; any version for the preview (PR
 * 4.5), inside the caller's unit.
 */
export async function postViewOf(
  deps: BlogDependencies,
  market: MarketContext,
  post: PostRecord,
  version: VersionRecord,
  policy: BlogMarketPolicy,
  locale: string,
): Promise<PublicPost> {
  const row = { post, version };
  const names = await siteNames(deps, market, locale, policy.defaultLocale, [row]);
  return {
    ...cardOf(row, policy.defaultAuthorDisplay, names),
    body: version.content.body,
    seoTitle: version.content.seoTitle,
    seoDescription: version.content.seoDescription,
    links: version.content.links,
  };
}

export interface UpcomingEvents {
  readonly items: readonly PublicPostCard[];
}

const UPCOMING_LIMIT = 20;

/** Live event posts that have not ended, soonest first. */
export async function viewUpcomingEvents(
  deps: BlogDependencies,
  context: CallContext,
  input?: { readonly locale?: unknown },
): Promise<Result<UpcomingEvents, BlogFailure>> {
  const { market } = context;
  const policy = policyOf(deps, market);
  if (policy === null) return err({ code: 'blog.unavailable' });
  const now = deps.clock.now();
  const locale = localeOf(policy, input?.locale);
  return deps.unitOfWork.run<UpcomingEvents, BlogFailure>(
    market,
    async () => {
      const rows = await deps.posts.upcomingEvents(market, now, UPCOMING_LIMIT);
      const names = await siteNames(deps, market, locale, policy.defaultLocale, rows);
      return ok({
        items: rows.map((row) => cardOf(row, policy.defaultAuthorDisplay, names)),
      });
    },
    { readOnly: true },
  );
}

export interface PublicCategory extends PublicTermRef {
  /** The top-level category of a subcategory; null at the top level. */
  readonly parentId: string | null;
  readonly position: number;
  /** Distinct live posts of the category and the categories merged into it. */
  readonly posts: number;
  /** The same with its subcategories on the site (what its page lists). */
  readonly postsWithSubcategories: number;
}

export interface PublicTag extends PublicTermRef {
  /** Distinct live posts holding the tag or a tag merged into it. */
  readonly posts: number;
}

export interface PublicTaxonomy {
  readonly categories: readonly PublicCategory[];
  readonly tags: readonly PublicTag[];
}

/**
 * The categories on the site (active, shown, a subcategory's parent too), by position, and the
 * tags that are neither merged nor hidden, by name; names in the asked locale (else the Market's
 * default) and counts of distinct live posts over merge sets.
 */
export async function viewPublicTaxonomy(
  deps: BlogDependencies,
  context: CallContext,
  input: { readonly locale?: unknown },
): Promise<Result<PublicTaxonomy, BlogFailure>> {
  const { market } = context;
  const policy = policyOf(deps, market);
  if (policy === null) return err({ code: 'blog.unavailable' });
  const locale = localeOf(policy, input?.locale);
  const names = { locale, defaultLocale: policy.defaultLocale };
  return deps.unitOfWork.run<PublicTaxonomy, BlogFailure>(
    market,
    async () => {
      const categories = await deps.posts.listCategories(market);
      const tags = await deps.posts.listTags(market);
      const uses = await deps.posts.siteUses(market);
      const byId = new Map<string, CategoryRecord>(categories.map((c) => [c.id, c]));
      const categoryCounts = countSiteCategories(categories, uses);
      const tagCounts = countSiteTags(tags, uses);
      return ok({
        categories: categories
          .filter((c) => shownOnSite(c, byId))
          .map((category) => {
            const counts = categoryCounts.get(category.id)!;
            return {
              id: category.id,
              slug: category.slug,
              name: categoryName(category, names),
              parentId: category.parentId,
              position: category.position,
              posts: counts.posts,
              postsWithSubcategories: counts.postsWithSubcategories,
            };
          }),
        tags: tags
          .filter((tag) => tag.mergedIntoId === null && !tag.hidden)
          .map((tag) => ({ ...tagRef(tag, locale), posts: tagCounts.get(tag.id) ?? 0 }))
          .sort((a, b) => a.name.localeCompare(b.name, locale) || (a.id < b.id ? -1 : 1)),
      });
    },
    { readOnly: true },
  );
}

export interface PublicCategoryPage extends PublicCategory {
  readonly description: string | null;
  readonly seoTitle: string | null;
  readonly seoDescription: string | null;
  /** A picture of the media library (`blog/public-images/<market>/<id>/<size>`). */
  readonly coverImageId: string | null;
  /** The top-level category of a subcategory (its breadcrumb). */
  readonly parent: PublicTermRef | null;
  /** Its subcategories on the site, by position (the page's chips). */
  readonly subcategories: readonly PublicCategory[];
}

export type PublicCategoryAnswer =
  | { readonly kind: 'category'; readonly category: PublicCategoryPage }
  | { readonly kind: 'redirect'; readonly slug: string };

/**
 * A category page by address: a category on the site under its current slug answers its page; a
 * merged category's slug or an old slug answers the slug of where its posts live now (when that
 * one is on the site); a hidden, hidden-by-parent, archived or unknown category answers 404.
 */
export async function viewPublicCategory(
  deps: BlogDependencies,
  context: CallContext,
  input: { readonly slug: unknown; readonly locale?: unknown },
): Promise<Result<PublicCategoryAnswer, BlogFailure>> {
  const { market } = context;
  const policy = policyOf(deps, market);
  if (policy === null) return err({ code: 'blog.unavailable' });
  if (typeof input?.slug !== 'string' || !isValidSlugShape(input.slug)) {
    return err({ code: 'blog.not-found' });
  }
  const slug = input.slug;
  const locale = localeOf(policy, input.locale);
  const names = { locale, defaultLocale: policy.defaultLocale };
  return deps.unitOfWork.run<PublicCategoryAnswer, BlogFailure>(
    market,
    async () => {
      const categories = await deps.posts.listCategories(market);
      const address = await findCategoryAddress(deps, market, slug, categories);
      if (address === null) return err({ code: 'blog.not-found' });
      if (address.kind === 'redirect') return ok({ kind: 'redirect', slug: address.item.slug });
      const category = address.item;
      const byId = new Map<string, CategoryRecord>(categories.map((c) => [c.id, c]));
      // Only the posts of this page's own set are read (the category, the ones merged into it and
      // its subcategories on the site): its counts and its subcategories' need no other post.
      const own = [...siteCategorySet(category.id, categories)] as CategoryId[];
      const uses = await deps.posts.siteUses(market, { categoryIds: own });
      const counts = countSiteCategories(categories, uses);
      const view = (c: CategoryRecord): PublicCategory => ({
        id: c.id,
        slug: c.slug,
        name: categoryName(c, names),
        parentId: c.parentId,
        position: c.position,
        posts: counts.get(c.id)!.posts,
        postsWithSubcategories: counts.get(c.id)!.postsWithSubcategories,
      });
      const texts = category.texts.get(locale) ?? category.texts.get(policy.defaultLocale) ?? null;
      const parent = category.parentId === null ? null : byId.get(category.parentId)!;
      return ok({
        kind: 'category',
        category: {
          ...view(category),
          description: texts?.description ?? null,
          seoTitle: texts?.seoTitle ?? null,
          seoDescription: texts?.seoDescription ?? null,
          coverImageId: category.coverImageId,
          parent:
            parent === null
              ? null
              : { id: parent.id, slug: parent.slug, name: categoryName(parent, names) },
          subcategories: categories
            .filter((c) => c.parentId === category.id && shownOnSite(c, byId))
            .map(view),
        },
      });
    },
    { readOnly: true },
  );
}

export interface PublicTagPage extends PublicTag {
  readonly description: string | null;
  /** Always true: tag pages are not indexed (October decision); the site sets `noindex`. */
  readonly noindex: true;
}

export type PublicTagAnswer =
  | { readonly kind: 'tag'; readonly tag: PublicTagPage }
  | { readonly kind: 'redirect'; readonly slug: string };

/**
 * A tag page by address: a tag on the site under its current slug answers its page; a merged tag's
 * slug or an old slug answers the slug of its final tag (when that one is not hidden); a hidden or
 * unknown tag answers 404.
 */
export async function viewPublicTag(
  deps: BlogDependencies,
  context: CallContext,
  input: { readonly slug: unknown; readonly locale?: unknown },
): Promise<Result<PublicTagAnswer, BlogFailure>> {
  const { market } = context;
  const policy = policyOf(deps, market);
  if (policy === null) return err({ code: 'blog.unavailable' });
  if (typeof input?.slug !== 'string' || !isValidSlugShape(input.slug)) {
    return err({ code: 'blog.not-found' });
  }
  const slug = input.slug;
  const locale = localeOf(policy, input.locale);
  return deps.unitOfWork.run<PublicTagAnswer, BlogFailure>(
    market,
    async () => {
      const address = await findTagAddress(deps, market, slug);
      if (address === null) return err({ code: 'blog.not-found' });
      if (address.kind === 'redirect') return ok({ kind: 'redirect', slug: address.item.slug });
      const tag = address.item;
      const set = [tag.id, ...(await deps.posts.tagsMergedInto(market, tag.id))];
      const members = await deps.posts.findTags(market, set);
      const uses = await deps.posts.siteUses(market, { tagIds: set });
      const posts = countSiteTags(members, uses).get(tag.id) ?? 0;
      return ok({
        kind: 'tag',
        tag: {
          ...tagRef(tag, locale),
          description: tagText(tag, locale).description,
          posts,
          noindex: true,
        },
      });
    },
    { readOnly: true },
  );
}
