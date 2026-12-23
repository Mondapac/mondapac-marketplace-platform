import 'server-only';
import { getLocale } from 'next-intl/server';
import { headers } from 'next/headers';
import { cache } from 'react';
import { DEFAULT_LOCALE, languageTag } from '../i18n/locale.ts';
import { apiGet, type ApiRead } from '../storefront/api.ts';
import { storefrontApiConfig, storefrontHostFor } from '../storefront/config.ts';
import { loadProduct } from '../storefront/source.ts';
import type { ProductDetail, ShelfCard } from '../storefront/types.ts';
import {
  blogImageBuilder,
  blogPageOf,
  categoryAnswerOf,
  isPostSlug,
  isTermSlug,
  linkedQuery,
  MAX_LINKED_POSTS,
  postAnswerOf,
  tagAnswerOf,
  categoriesOf,
  type BlogCard,
  type BlogCategory,
  type BlogCategoryChip,
  type BlogImageUrl,
  type BlogPage,
  type BlogPost,
  type BlogTag,
  type BySlug,
  type LinkedTarget,
} from './blog-model.ts';

export type { LinkedTarget } from './blog-model.ts';

// The buyer site's reads of the blog (blog upgrade PR 4.3), through the public blog routes of
// PR 4.2. Every read is anonymous and asks in the page's language (`locale`, left out for the
// default). With the API off (sample data) the blog is empty: there is no sample blog. A missing
// post, category or tag is told from a fault by the module's own error code, never by a bare 404.

/**
 * The query of the page's language: nothing for the default, `locale=fa` otherwise. The site's
 * locale carries a Unicode extension (`fa-u-ca-gregory-nu-latn`, src/i18n/request.ts); the API
 * is asked with the bare language tag.
 */
export function localeParam(locale: string): string {
  const tag = languageTag(locale);
  return tag !== DEFAULT_LOCALE && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/u.test(tag)
    ? `locale=${encodeURIComponent(tag)}`
    : '';
}

const withQuery = (path: string, params: readonly string[]): string => {
  const query = params.filter((p) => p !== '').join('&');
  return query === '' ? path : `${path}?${query}`;
};

const EMPTY: BlogPage = { items: [], page: 1, hasMore: false };

export type ListRead =
  { readonly kind: 'ok'; readonly page: BlogPage } | { readonly kind: 'failed' };

export interface ListQuery {
  readonly page: number;
  /** Only event posts (`/blog/events`). */
  readonly kind?: 'event';
  /** A category slug: the category with its merged and shown subcategories. */
  readonly category?: string;
  /** A tag slug: the tag with the tags merged into it. */
  readonly tag?: string;
}

/** One page of published posts (featured first, then newest); failed on a fault. */
export function loadBlogList(query: ListQuery): Promise<ListRead> {
  return readList(query.page, query.kind ?? '', query.category ?? '', query.tag ?? '');
}

/** One list read per request for the same query (the page and its metadata share it). */
const readList = cache(
  async (page: number, kind: string, category: string, tag: string): Promise<ListRead> => {
    const path = withQuery('blog/posts', [
      kind === '' ? '' : `kind=${encodeURIComponent(kind)}`,
      category === '' ? '' : `category=${encodeURIComponent(category)}`,
      tag === '' ? '' : `tag=${encodeURIComponent(tag)}`,
      page > 1 ? `page=${page}` : '',
      localeParam(await getLocale()),
    ]);
    const read = await apiGet<unknown>(path);
    if (read.kind === 'off') return { kind: 'ok', page: EMPTY };
    if (read.kind === 'failed') return { kind: 'failed' };
    const answer = blogPageOf(read.body);
    return answer === null ? { kind: 'failed' } : { kind: 'ok', page: answer };
  },
);

/**
 * Every category on the site that holds a live post, both levels, with its parent: the sibling
 * row of a subcategory page and the parent in a post's breadcrumb. None on a fault.
 */
export const loadBlogTaxonomy = cache(async (): Promise<readonly BlogCategoryChip[]> => {
  const read = await apiGet<unknown>(withQuery('blog/taxonomy', [localeParam(await getLocale())]));
  return read.kind === 'ok' ? categoriesOf(read.body) : [];
});

/** The top-level categories on the site with a live post (the chips); none on a fault. */
export const loadBlogChips = cache(async (): Promise<readonly BlogCategoryChip[]> =>
  (await loadBlogTaxonomy()).filter((chip) => chip.parentId === undefined),
);

/** Live event posts that have not ended, soonest first; none on a fault. */
export async function loadUpcomingEvents(): Promise<readonly BlogCard[]> {
  const read = await apiGet<unknown>(
    withQuery('blog/events/upcoming', [localeParam(await getLocale())]),
  );
  if (read.kind !== 'ok') return [];
  // The same `{ items }` shape as a list page.
  return blogPageOf(read.body)?.items.filter((card) => card.event !== undefined) ?? [];
}

/**
 * How long "From the blog" waits for its read. The section streams in after the page, so a slow
 * blog only leaves it out; it never holds the product or brand page.
 */
export const LINKED_READ_TIMEOUT_MS = 1500;

/**
 * The live posts that link a product or a brand (blog upgrade PR 4.6), newest first, at most
 * {@link MAX_LINKED_POSTS}. Never throws: the API off, a fault, a slow answer or a malformed body
 * is no posts, so the section is simply not drawn.
 */
export async function loadLinkedPosts(target: LinkedTarget): Promise<readonly BlogCard[]> {
  const query = linkedQuery(target);
  if (query === undefined) return [];
  try {
    const read = await apiGet<unknown>(
      withQuery('blog/linked-posts', [query, localeParam(await getLocale())]),
      { timeoutMs: LINKED_READ_TIMEOUT_MS },
    );
    if (read.kind !== 'ok') return [];
    return blogPageOf(read.body)?.items.slice(0, MAX_LINKED_POSTS) ?? [];
  } catch {
    return [];
  }
}

/** A by-slug answer; throws on a fault so the page shows its error state, not a 404. */
function bySlug<T>(read: ApiRead<unknown>, parse: (body: unknown) => BySlug<T>): BySlug<T> {
  if (read.kind === 'off') return { kind: 'missing' };
  if (read.kind === 'failed') {
    if (read.code === 'blog.not-found') return { kind: 'missing' };
    if (read.code === 'blog.gone') return { kind: 'gone' };
    throw new Error('blog read unavailable');
  }
  return parse(read.body);
}

/**
 * One published post by its slug (shared by the page and its metadata in one request), in the
 * page's language unless `locale` names one (the calendar file reads the default).
 */
export const loadBlogPost = cache(
  async (slug: string, locale?: string): Promise<BySlug<BlogPost>> => {
    if (!isPostSlug(slug)) return { kind: 'missing' };
    const read = await apiGet<unknown>(
      withQuery(`blog/posts/${encodeURIComponent(slug)}`, [
        localeParam(locale ?? (await getLocale())),
      ]),
    );
    return bySlug(read, postAnswerOf);
  },
);

/** One category on the site by its slug. */
export const loadBlogCategory = cache(async (slug: string): Promise<BySlug<BlogCategory>> => {
  if (!isTermSlug(slug)) return { kind: 'missing' };
  const read = await apiGet<unknown>(
    withQuery(`blog/categories/${encodeURIComponent(slug)}`, [localeParam(await getLocale())]),
  );
  return bySlug(read, categoryAnswerOf);
});

/** One tag on the site by its slug. */
export const loadBlogTag = cache(async (slug: string): Promise<BySlug<BlogTag>> => {
  if (!isTermSlug(slug)) return { kind: 'missing' };
  const read = await apiGet<unknown>(
    withQuery(`blog/tags/${encodeURIComponent(slug)}`, [localeParam(await getLocale())]),
  );
  return bySlug(read, tagAnswerOf);
});

/**
 * The blog picture builder of this request: the photo origin and the Market of the host. Null (no
 * pictures, the cards keep their plain look) while the API is off, no photo origin is set, or the
 * host is not listed.
 */
export async function blogImages(): Promise<BlogImageUrl | null> {
  const config = storefrontApiConfig();
  if (config === null || config.imageOrigin === null) return null;
  const host = storefrontHostFor(config, (await headers()).get('host'));
  return blogImageBuilder(config.imageOrigin, host?.marketId ?? null);
}

/**
 * The card of a product page read, as a shelf card: the first offer of its default Variant, with
 * its own sell unit when the product has one Variant (Add), else "Choose" (the product page).
 */
export function shelfCardOf(product: ProductDetail): ShelfCard {
  const [offer] = product.offers;
  const single = product.variants === undefined;
  return {
    id: product.id,
    name: product.name,
    sellerName: offer.seller.name,
    category: product.category,
    price: offer.price,
    ...(offer.wasPrice === undefined ? {} : { wasPrice: offer.wasPrice }),
    ...(offer.onSpecial === true ? { onSpecial: true } : {}),
    certifications: offer.certifications,
    ...(offer.lowStock === undefined ? {} : { lowStock: offer.lowStock }),
    ...(product.photos[0] === undefined ? {} : { imageUrl: product.photos[0] }),
    ...(product.photoSets?.[0] === undefined ? {} : { imageSet: product.photoSets[0] }),
    ...(single ? {} : { priceFrom: true }),
    ...(single && offer.variantId !== undefined
      ? { unit: { offerId: offer.id, variantId: offer.variantId } }
      : {}),
    sellerId: offer.seller.id,
  };
}

/**
 * The live cards of a post's products, by id: each is the product page's own read (sellable now,
 * priced now). A product that is gone, not sellable or failed to read has no card: its place in
 * the post stays empty rather than showing a stale price.
 */
export async function loadPostProducts(
  ids: readonly string[],
): Promise<ReadonlyMap<string, ShelfCard>> {
  if (ids.length === 0 || storefrontApiConfig() === null) return new Map();
  const answers = await Promise.all(ids.map((id) => loadProduct(id).catch(() => undefined)));
  const cards = new Map<string, ShelfCard>();
  answers.forEach((product, i) => {
    if (product !== undefined) cards.set(ids[i]!, shelfCardOf(product));
  });
  return cards;
}
