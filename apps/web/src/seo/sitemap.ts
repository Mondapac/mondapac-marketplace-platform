import 'server-only';
import { headers } from 'next/headers';
import { apiGet } from '../storefront/api.ts';
import { MAX_PAGE } from '../storefront/catalog.ts';
import { treeOf, type TreeRow } from '../storefront/category-tree.ts';
import {
  storefrontApiConfig,
  storefrontHostFor,
  type StorefrontHost,
} from '../storefront/config.ts';
import { liveProducts, type Reader } from '../storefront/listing-source.ts';
import { photoUrlBuilder, type PhotoUrl } from '../storefront/photos.ts';
import { categoryHref, productHref } from '../storefront/links.ts';
import { BlogReadFailed, readBlogCards } from '../blog/blog-feed.ts';
import {
  blogCategoryHref,
  blogEventsHref,
  blogImageBuilder,
  blogListHref,
  blogPostHref,
  chipOf,
  MAX_BLOG_PAGE,
  type BlogImageUrl,
} from '../blog/blog-model.ts';
import { indexingOn } from './indexing.ts';

// The sitemap (SEO plan, package 4A): an index and children built from today's public reads
// (`catalog/categories`, `search/products`). The reads carry no reliable updatedAt, so no `lastmod`
// is sent (Google ignores one that is not accurate); package 4B adds a read that has it.

/** The only Market whose site may be indexed at launch (john's decision 1, SEO plan section 5). */
export const INDEXED_MARKET = 'AU';

/** The API's page size for `search/products`; the most it allows. */
export const PRODUCT_PAGE_SIZE = 48;
/** API pages read for one products child: 960 URLs, far below the 50,000 and 50 MB limits. */
export const PAGES_PER_CHILD = 20;
/** Children needed to reach page MAX_PAGE (4,800 products). */
export const PRODUCT_CHILDREN = Math.ceil(MAX_PAGE / PAGES_PER_CHILD);

/** Thrown when a read fails: the route answers 503 so the crawler retries. */
export class SitemapReadFailed extends Error {}

/**
 * The listed host of an AU request when indexing is on; otherwise undefined and the sitemap (and
 * the robots Sitemap line) do not exist. Indexing and the host are read per request.
 */
export async function sitemapHost(): Promise<StorefrontHost | undefined> {
  if (!(await indexingOn())) return undefined;
  const config = storefrontApiConfig();
  if (config === null) return undefined;
  const host = storefrontHostFor(config, (await headers()).get('host'));
  return host?.marketId === INDEXED_MARKET ? host : undefined;
}

const log = (line: Readonly<Record<string, unknown>>): void => {
  console.log(JSON.stringify(line));
};

/** How long a built answer is kept. The gate (switch and host) is checked before every use. */
export const CACHE_MS = 10 * 60 * 1000;
const MAX_CACHED = 32;
const built = new Map<string, { until: number; value: Promise<unknown> }>();

/** Drops every kept answer (tests). */
export function clearSitemapCache(): void {
  built.clear();
}

/**
 * One build per key and CACHE_MS: requests that arrive meanwhile share it, so an anonymous caller
 * cannot turn each fetch into 20 to 100 API reads. A failed build is dropped at once (503 is
 * never kept). Callers run it only after the gate, keyed by the Market origin.
 */
export function cached<T>(key: string, build: () => Promise<T>, now = Date.now()): Promise<T> {
  const kept = built.get(key);
  if (kept !== undefined && kept.until > now) return kept.value as Promise<T>;
  if (built.size >= MAX_CACHED) built.clear();
  const value = build();
  built.set(key, { until: now + CACHE_MS, value });
  value.catch(() => {
    if (built.get(key)?.value === value) built.delete(key);
  });
  return value;
}

/** A reader that asks the category tree once per request (route handlers get no React cache). */
export function memoReader(read: Reader = apiGet): Reader {
  const kept = new Map<string, ReturnType<Reader>>();
  return (path) => {
    if (path !== 'catalog/categories') return read(path);
    const known = kept.get(path) ?? read(path);
    kept.set(path, known);
    return known;
  };
}

const escapeXml = (text: string): string =>
  text.replace(/[&<>"']/gu, (c) =>
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&apos;',
  );

const absolute = (origin: string, path: string): string => new URL(path, origin).href;

/** One page of a children sitemap, with the photos Google may index for it (image sitemap). */
export interface SitemapUrl {
  readonly path: string;
  /** Absolute https URLs of photos, largest rendition. */
  readonly images?: readonly string[];
}

export function urlSetXml(origin: string, urls: readonly (string | SitemapUrl)[]): string {
  const rows = urls.map((entry) => {
    const { path, images = [] } = typeof entry === 'string' ? { path: entry } : entry;
    const photos = images.map(
      (image) => `<image:image><image:loc>${escapeXml(image)}</image:loc></image:image>`,
    );
    return `<url><loc>${escapeXml(absolute(origin, path))}</loc>${photos.join('')}</url>`;
  });
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"' +
    // The products children carry photos, so they declare the image namespace.
    (urls.some((entry) => typeof entry !== 'string')
      ? ' xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"'
      : '') +
    `>${rows.join('')}</urlset>\n`
  );
}

/**
 * The photo URL builder of a host's Market, or null with no photo origin (no image entries).
 * Only https photo URLs are listed: the builder allows http on localhost, a sitemap must not.
 */
export function sitemapPhotos(host: StorefrontHost): PhotoUrl | null {
  const origin = storefrontApiConfig()?.imageOrigin ?? null;
  const build = photoUrlBuilder(origin, host.marketId);
  if (build === null) return null;
  return (productId, imageId, size) => {
    const url = build(productId, imageId, size);
    return url?.startsWith('https://') === true ? url : undefined;
  };
}

export function indexXml(origin: string, names: readonly string[]): string {
  const rows = names.map(
    (name) => `<sitemap><loc>${escapeXml(absolute(origin, `/sitemaps/${name}`))}</loc></sitemap>`,
  );
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    `<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${rows.join('')}</sitemapindex>\n`
  );
}

/** The home page and the sellers list. */
export const pagePaths = (): string[] => ['/', '/sellers'];

async function treeRows(read: Reader): Promise<TreeRow[]> {
  const answer = await read('catalog/categories');
  const rows = answer.kind === 'ok' ? treeOf(answer.body) : null;
  if (rows === null) throw new SitemapReadFailed('category tree');
  return rows;
}

/** Most category pages one sitemap lists; a Market's tree is far smaller. */
export const MAX_CATEGORY_NODES = 400;

/**
 * The category pages worth indexing (categories C6, plan decision 11): every category of the live
 * tree that is shown in the menu, which the API sets only when its Show in menu switch is on, it
 * has live products and its parent is shown too. One path per category, at any depth (`/c/<slug>`);
 * no language prefix and no hreflang (buyer i18n plan v3). A category the admin marked noindex
 * stays out.
 */
export async function categoryPaths(read: Reader = memoReader()): Promise<string[]> {
  const rows = await treeRows(read);
  const seen = new Set<string>();
  const paths: string[] = [];
  for (const row of rows) {
    if (!row.inMenu || row.hasLiveProducts !== true || row.seo?.noindex === true) continue;
    if (seen.has(row.slug)) continue;
    seen.add(row.slug);
    paths.push(categoryHref(row.slug));
    if (paths.length >= MAX_CATEGORY_NODES) break;
  }
  return paths;
}

/** The API pages of products child `n` (1-based), or null when `n` is outside 1..PRODUCT_CHILDREN. */
function pageRange(n: number): { first: number; last: number } | null {
  if (!Number.isInteger(n) || n < 1 || n > PRODUCT_CHILDREN) return null;
  const first = (n - 1) * PAGES_PER_CHILD + 1;
  return { first, last: Math.min(first + PAGES_PER_CHILD - 1, MAX_PAGE) };
}

async function productPage(page: number, read: Reader, photo: PhotoUrl | null = null) {
  try {
    const live = await liveProducts({ page, pageSize: PRODUCT_PAGE_SIZE }, read, photo, true);
    if (live === undefined) throw new SitemapReadFailed('product search');
    return live;
  } catch {
    throw new SitemapReadFailed('product search');
  }
}

/**
 * The product pages of child `n`: pages of `search/products` until `hasMore` is false or the 4,800
 * cap. Reaching the cap with more left logs one line: that is the trigger for package 4B.
 * Each lists all its photos (the search read gives up to 8) when
 * a photo builder is given. Null when `n` names no child.
 */
export async function productPaths(
  n: number,
  read: Reader = memoReader(),
  photo: PhotoUrl | null = null,
): Promise<SitemapUrl[] | null> {
  const range = pageRange(n);
  if (range === null) return null;
  const names = new Map<string, { name: string; images?: readonly string[] }>();
  for (let page = range.first; page <= range.last; page += 1) {
    const live = await productPage(page, read, photo);
    for (const card of live.items) {
      const images = card.largeImages ?? [];
      names.set(card.id, { name: card.name, ...(images.length === 0 ? {} : { images }) });
    }
    if (!live.hasMore) break;
    if (page === MAX_PAGE) {
      log({ msg: 'storefront.sitemap-product-cap', products: MAX_PAGE * PRODUCT_PAGE_SIZE });
    }
  }
  return [...names].map(([id, { name, images }]) => ({
    path: productHref(id, name),
    ...(images === undefined ? {} : { images }),
  }));
}

/** The blog picture builder of a host's Market for the sitemap: https pictures only. */
export function sitemapBlogImages(host: StorefrontHost): BlogImageUrl | null {
  const build = blogImageBuilder(storefrontApiConfig()?.imageOrigin ?? null, host.marketId);
  if (build === null) return null;
  return (imageId, size) => {
    const url = build(imageId, size);
    return url?.startsWith('https://') === true ? url : undefined;
  };
}

/** A blog read for the sitemap: a fault is a 503, never a shorter sitemap. */
async function blogRead<T>(build: () => Promise<T>): Promise<T> {
  try {
    return await build();
  } catch (error) {
    if (error instanceof BlogReadFailed || error instanceof SitemapReadFailed)
      throw new SitemapReadFailed('blog');
    throw error;
  }
}

/** Whether the blog has a live post (the index then lists `blog.xml`). */
async function blogHasPosts(read: Reader): Promise<boolean> {
  return blogRead(async () => (await readBlogCards(read, 1)).length > 0);
}

/** The blog categories on the site that hold a live post (with their subcategories). */
async function blogCategoryPaths(read: Reader): Promise<string[]> {
  const answer = await read('blog/taxonomy');
  if (answer.kind === 'off') return [];
  const body: unknown = answer.kind === 'ok' ? answer.body : null;
  if (
    body === null ||
    typeof body !== 'object' ||
    !Array.isArray((body as Record<string, unknown>).categories)
  )
    throw new SitemapReadFailed('blog taxonomy');
  const paths: string[] = [];
  for (const raw of (body as { categories: unknown[] }).categories) {
    const chip = chipOf(raw);
    if (chip === undefined || chip.posts === 0) continue;
    const path = blogCategoryHref(chip.slug);
    if (!paths.includes(path)) paths.push(path);
    if (paths.length >= MAX_CATEGORY_NODES) break;
  }
  return paths;
}

/**
 * `blog.xml` (blog upgrade PR 4.4): /blog, /blog/events while an event post is live, each blog
 * category on the site with a live post, and every live post with its cover. Only what the public
 * reads answer, so only published posts' live versions; tag pages are noindex and never listed.
 * An empty blog lists nothing (its pages are noindex then).
 */
export async function blogPaths(
  read: Reader = memoReader(),
  images: BlogImageUrl | null = null,
): Promise<SitemapUrl[]> {
  return blogRead(async () => {
    const posts = await readBlogCards(read, MAX_BLOG_PAGE);
    if (posts.length === 0) return [];
    const [events, categories] = await Promise.all([
      readBlogCards(read, 1, 'kind=event'),
      blogCategoryPaths(read),
    ]);
    const pages: SitemapUrl[] = [
      { path: blogListHref() },
      ...(events.length === 0 ? [] : [{ path: blogEventsHref() }]),
      ...categories.map((path) => ({ path })),
    ];
    return [
      ...pages,
      ...posts.map((post) => {
        const cover = post.cover === undefined ? undefined : images?.(post.cover.imageId, 'large');
        return {
          path: blogPostHref(post.slug),
          ...(cover === undefined ? {} : { images: [cover] }),
        };
      }),
    ];
  });
}

/** The index children, kept per Market origin for CACHE_MS. */
export const cachedChildNames = (origin: string): Promise<string[]> =>
  cached(`${origin}|index`, () => childNames());

/** The URLs of a child, kept per Market origin for CACHE_MS; null for an unknown child. */
export const cachedChildPaths = (
  host: StorefrontHost,
  name: string,
): Promise<(string | SitemapUrl)[] | null> =>
  name === 'blog.xml'
    ? cached(`${host.origin}|${name}`, () => blogPaths(memoReader(), sitemapBlogImages(host)))
    : /^(pages|categories)\.xml$|^products-[1-9][0-9]?\.xml$/u.test(name)
      ? cached(`${host.origin}|${name}`, () => childPaths(name, memoReader(), sitemapPhotos(host)))
      : Promise.resolve(null);

/**
 * The children the index lists: pages, categories, the blog when it has a live post, and each
 * products child that has a product.
 */
export async function childNames(read: Reader = memoReader()): Promise<string[]> {
  const names = ['pages.xml', 'categories.xml'];
  if (await blogHasPosts(read)) names.push('blog.xml');
  for (let n = 1; n <= PRODUCT_CHILDREN; n += 1) {
    const range = pageRange(n);
    if (range === null) break;
    const live = await productPage(range.first, read);
    if (live.items.length === 0) break;
    names.push(`products-${n}.xml`);
  }
  return names;
}

/** `pages.xml`, `categories.xml`, `blog.xml` or `products-N.xml` as the XML paths of that child; null if none. */
export async function childPaths(
  name: string,
  read: Reader = memoReader(),
  photo: PhotoUrl | null = null,
): Promise<(string | SitemapUrl)[] | null> {
  if (name === 'pages.xml') return pagePaths();
  if (name === 'categories.xml') return categoryPaths(read);
  if (name === 'blog.xml') return blogPaths(read);
  const match = /^products-([1-9][0-9]?)\.xml$/u.exec(name);
  return match === null ? null : productPaths(Number(match[1]), read, photo);
}
