import { isTimeZone } from '../format/instant.ts';
import { isObject, textOf } from '../storefront/checks.ts';

// The blog of the buyer site (blog upgrade PR 4.3): what the public blog reads answer
// (docs/modules/blog/notes.md, "Public reads"), checked field by field. The API is trusted to be
// healthy, never to be right: a field of the wrong shape is dropped on its own, a card without its
// id, slug or title is left out, and a body block of an unknown type is skipped. Nothing here is
// ever drawn as markup: every text is a React text node.

export const BLOG_KINDS = ['product', 'brand', 'event', 'news'] as const;
export type BlogKind = (typeof BLOG_KINDS)[number];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/u;
const MARKET_ID = /^[A-Z]{2}$/u;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?Z$/u;
/** The longest slug of a post, a category or a tag (the API's own cap). */
const SLUG_MAX = 80;
/** Words under /blog that are routes, never a post (the API refuses them as post slugs). */
const RESERVED = new Set(['category', 'tag', 'events', 'rss', 'feed', 'search', 'page']);
/** The most pages a blog list walks to; the API answers `hasMore` only, never a total. */
export const MAX_BLOG_PAGE = 100;

/** A category or a tag as a card or a post names it. */
export interface BlogTerm {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
}

export const EVENT_STATUSES = ['scheduled', 'postponed', 'rescheduled', 'cancelled'] as const;
export type BlogEventStatus = (typeof EVENT_STATUSES)[number];
export const ATTENDANCES = ['offline', 'online', 'mixed'] as const;
export type BlogAttendance = (typeof ATTENDANCES)[number];

export interface BlogEvent {
  /** Instants (ISO, UTC). */
  readonly startsAt: string;
  readonly endsAt: string;
  /** The organiser's zone (IANA): the times are shown in it. */
  readonly timeZone: string;
  readonly attendance: BlogAttendance;
  readonly venueName?: string;
  readonly address?: string;
  /** https only. */
  readonly registrationUrl?: string;
  readonly status: BlogEventStatus;
  readonly statusMessage?: string;
}

export interface BlogCover {
  readonly imageId: string;
  /** Empty when the writer gave none: the picture is then decoration. */
  readonly alt: string;
}

export interface BlogCard {
  readonly id: string;
  readonly kind: BlogKind;
  readonly slug: string;
  readonly title: string;
  readonly excerpt: string;
  readonly cover?: BlogCover;
  /** The category on the site (its merge target); absent when the post shows with none. */
  readonly category?: BlogTerm;
  readonly tags: readonly BlogTerm[];
  /** The byline of a platform post; absent on a seller's post (labelled "From the seller"). */
  readonly author?: string;
  readonly fromSeller: boolean;
  readonly featured: boolean;
  readonly publishedAt?: string;
  readonly event?: BlogEvent;
}

export type BlogBlock =
  | { readonly type: 'paragraph'; readonly text: string }
  | { readonly type: 'heading'; readonly level: 2 | 3; readonly text: string }
  | { readonly type: 'list'; readonly ordered: boolean; readonly items: readonly string[] }
  | {
      readonly type: 'image';
      readonly imageId: string;
      readonly alt: string;
      readonly caption?: string;
    }
  | { readonly type: 'quote'; readonly text: string; readonly attribution?: string }
  | { readonly type: 'tip'; readonly title?: string; readonly text: string }
  | { readonly type: 'product_cards'; readonly productIds: readonly string[] };

export interface BlogPost extends BlogCard {
  readonly body: readonly BlogBlock[];
  readonly seoTitle?: string;
  readonly seoDescription?: string;
}

export interface BlogPage {
  readonly items: readonly BlogCard[];
  readonly page: number;
  readonly hasMore: boolean;
}

/** A category of the site's chips: on the site, with its count of live posts. */
export interface BlogCategoryChip extends BlogTerm {
  /** Absent for a top-level category. */
  readonly parentId?: string;
  /** Live posts of the category with its subcategories. */
  readonly posts: number;
}

export interface BlogCategory extends BlogTerm {
  readonly description?: string;
  readonly seoTitle?: string;
  readonly seoDescription?: string;
  readonly coverImageId?: string;
  readonly parent?: BlogTerm;
  readonly subcategories: readonly BlogCategoryChip[];
  readonly posts: number;
}

export interface BlogTag extends BlogTerm {
  readonly description?: string;
  readonly posts: number;
}

/** What one by-slug read of the API answered. */
export type BySlug<T> =
  | { readonly kind: 'found'; readonly value: T }
  /** Another address of the same thing: the page sends the reader on to it. */
  | { readonly kind: 'redirect'; readonly slug: string }
  /** Unknown, hidden or archived: one 404 for all of them. */
  | { readonly kind: 'missing' }
  /** A post that was live and is not now: 410. */
  | { readonly kind: 'gone' };

/** A category or tag slug of a path: lower-case words with hyphens. */
export const isTermSlug = (value: string): boolean =>
  value.length >= 1 && value.length <= SLUG_MAX && SLUG.test(value);

/** A post slug of a path: as a category's, 3 characters or more and not a route word. */
export const isPostSlug = (value: string): boolean =>
  value.length >= 3 && isTermSlug(value) && !RESERVED.has(value);

/** A list page number of a query: 1 to {@link MAX_BLOG_PAGE}, anything else is page 1. */
export function blogPageNumber(value: unknown): number {
  const raw: unknown = Array.isArray(value) ? (value as unknown[])[0] : value;
  if (typeof raw !== 'string' || !/^[1-9]\d{0,2}$/u.test(raw)) return 1;
  return Math.min(Number(raw), MAX_BLOG_PAGE);
}

/** The site path of a post, a category, a tag or the list. */
export const blogPostHref = (slug: string): string => `/blog/${encodeURIComponent(slug)}`;
export const blogCategoryHref = (slug: string, page = 1): string =>
  `/blog/category/${encodeURIComponent(slug)}${page > 1 ? `?page=${page}` : ''}`;
export const blogTagHref = (slug: string, page = 1): string =>
  `/blog/tag/${encodeURIComponent(slug)}${page > 1 ? `?page=${page}` : ''}`;
/** What "From the blog" reads the posts of: a product by its id, a brand by its page address. */
export type LinkedTarget =
  | { readonly kind: 'product'; readonly id: string }
  | { readonly kind: 'brand'; readonly slug: string };

/** The most posts "From the blog" shows (the API answers at most this many too). */
export const MAX_LINKED_POSTS = 3;

/**
 * The query of the linked-posts read for a target, or undefined for an id or address that cannot
 * be one (nothing is asked then).
 */
export function linkedQuery(target: LinkedTarget): string | undefined {
  if (target.kind === 'product') {
    const id = target.id.toLowerCase();
    return UUID.test(id) ? `product=${id}` : undefined;
  }
  return isTermSlug(target.slug) ? `brand=${encodeURIComponent(target.slug)}` : undefined;
}

export const blogListHref = (page = 1): string => `/blog${page > 1 ? `?page=${page}` : ''}`;
export const blogEventsHref = (page = 1): string =>
  `/blog/events${page > 1 ? `?page=${page}` : ''}`;
/** The calendar file of an event post. */
export const blogCalendarHref = (slug: string): string => `${blogPostHref(slug)}/event.ics`;

/** Builds the browser URL of one blog picture; undefined for an id that is not a UUID. */
export type BlogImageUrl = (imageId: string, size: 'large' | 'thumb') => string | undefined;

/**
 * The picture URL builder of a photo origin and Market (the API's public blog picture route,
 * `blog/public-images/<market>/<id>/<size>`), or null when pictures are off. Only UUIDs reach the
 * path, so an answer can never name where the browser loads from.
 */
export function blogImageBuilder(
  origin: string | null,
  marketId: string | null,
): BlogImageUrl | null {
  if (origin === null || marketId === null || !MARKET_ID.test(marketId)) return null;
  return (imageId, size) =>
    UUID.test(imageId.toLowerCase())
      ? `${origin}/blog/public-images/${marketId}/${imageId.toLowerCase()}/${size}`
      : undefined;
}

const idOf = (value: unknown): string | undefined =>
  typeof value === 'string' && UUID.test(value.toLowerCase()) ? value.toLowerCase() : undefined;

const slugOf = (value: unknown): string | undefined =>
  typeof value === 'string' && isTermSlug(value) ? value : undefined;

const instantOf = (value: unknown): string | undefined =>
  typeof value === 'string' && ISO_INSTANT.test(value) && !Number.isNaN(Date.parse(value))
    ? value
    : undefined;

const countOf = (value: unknown): number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0;

const httpsOf = (value: unknown): string | undefined => {
  if (typeof value !== 'string' || value.length > 500) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.username === '' && url.password === ''
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
};

/** A category or tag reference of a card, or undefined. */
export function termOf(value: unknown): BlogTerm | undefined {
  if (!isObject(value)) return undefined;
  const id = idOf(value.id);
  const slug = slugOf(value.slug);
  const name = textOf(value.name, 80);
  return id === undefined || slug === undefined || name === undefined
    ? undefined
    : { id, slug, name: name.trim() };
}

/** The event details of a card, or undefined when any needed field is missing or wrong. */
export function eventOf(value: unknown): BlogEvent | undefined {
  if (!isObject(value)) return undefined;
  const startsAt = instantOf(value.startsAt);
  const endsAt = instantOf(value.endsAt);
  const timeZone = isTimeZone(value.timeZone) ? value.timeZone : undefined;
  const attendance = (ATTENDANCES as readonly unknown[]).includes(value.attendance)
    ? (value.attendance as BlogAttendance)
    : undefined;
  const status = (EVENT_STATUSES as readonly unknown[]).includes(value.eventStatus)
    ? (value.eventStatus as BlogEventStatus)
    : undefined;
  if (
    startsAt === undefined ||
    endsAt === undefined ||
    timeZone === undefined ||
    attendance === undefined ||
    status === undefined ||
    Date.parse(endsAt) < Date.parse(startsAt)
  )
    return undefined;
  const venueName = textOf(value.venueName, 160);
  const address = textOf(value.address, 300);
  const registrationUrl = httpsOf(value.registrationUrl);
  const statusMessage = textOf(value.statusMessage, 300);
  return {
    startsAt,
    endsAt,
    timeZone,
    attendance,
    status,
    ...(venueName === undefined ? {} : { venueName }),
    ...(address === undefined ? {} : { address }),
    ...(registrationUrl === undefined ? {} : { registrationUrl }),
    ...(statusMessage === undefined ? {} : { statusMessage }),
  };
}

/** One card of a list answer, or undefined when it has no id, kind, slug or title. */
export function cardOf(value: unknown): BlogCard | undefined {
  if (!isObject(value)) return undefined;
  const id = idOf(value.id);
  const kind = (BLOG_KINDS as readonly unknown[]).includes(value.kind)
    ? (value.kind as BlogKind)
    : undefined;
  const slug = typeof value.slug === 'string' && isPostSlug(value.slug) ? value.slug : undefined;
  const title = textOf(value.title, 200);
  if (id === undefined || kind === undefined || slug === undefined || title === undefined)
    return undefined;
  const coverImageId = idOf(value.coverImageId);
  const category = termOf(value.category);
  const tags: BlogTerm[] = [];
  if (Array.isArray(value.tags)) {
    for (const raw of value.tags as unknown[]) {
      const tag = termOf(raw);
      if (tag !== undefined && !tags.some((t) => t.id === tag.id)) tags.push(tag);
      if (tags.length === 30) break;
    }
  }
  const fromSeller = typeof value.sellerId === 'string';
  const author = fromSeller ? undefined : textOf(value.authorDisplay, 80);
  const publishedAt = instantOf(value.publishedAt);
  const event = kind === 'event' ? eventOf(value.event) : undefined;
  return {
    id,
    kind,
    slug,
    title: title.trim(),
    excerpt: (textOf(value.excerpt, 400) ?? '').trim(),
    ...(coverImageId === undefined
      ? {}
      : { cover: { imageId: coverImageId, alt: (textOf(value.coverAlt, 200) ?? '').trim() } }),
    ...(category === undefined ? {} : { category }),
    tags,
    ...(author === undefined ? {} : { author: author.trim() }),
    fromSeller,
    featured: value.featured === true,
    ...(publishedAt === undefined ? {} : { publishedAt }),
    ...(event === undefined ? {} : { event }),
  };
}

/** The list answer `{ items, page, hasMore }`; null when it is not one. */
export function blogPageOf(body: unknown): BlogPage | null {
  if (!isObject(body) || !Array.isArray(body.items)) return null;
  const items: BlogCard[] = [];
  for (const raw of body.items as unknown[]) {
    const card = cardOf(raw);
    if (card !== undefined && !items.some((c) => c.id === card.id)) items.push(card);
  }
  const page =
    typeof body.page === 'number' && Number.isInteger(body.page) && body.page >= 1 ? body.page : 1;
  return { items, page, hasMore: body.hasMore === true };
}

const MAX_BLOCKS = 200;
const MAX_LIST_ITEMS = 50;
/** The most product cards one post shows; the rest stay off the page (each is one read). */
export const MAX_POST_PRODUCTS = 24;

/** One body block, or undefined for a block the site does not draw (or a malformed one). */
export function blockOf(value: unknown): BlogBlock | undefined {
  if (!isObject(value)) return undefined;
  switch (value.type) {
    case 'paragraph': {
      const text = textOf(value.text, 5000);
      return text === undefined ? undefined : { type: 'paragraph', text };
    }
    case 'heading': {
      const text = textOf(value.text, 200);
      const level = value.level === 3 ? 3 : value.level === 2 ? 2 : undefined;
      return text === undefined || level === undefined
        ? undefined
        : { type: 'heading', level, text };
    }
    case 'list': {
      if (!Array.isArray(value.items)) return undefined;
      const items = (value.items as unknown[])
        .map((item) => textOf(item, 500))
        .filter((item): item is string => item !== undefined)
        .slice(0, MAX_LIST_ITEMS);
      return items.length === 0
        ? undefined
        : { type: 'list', ordered: value.ordered === true, items };
    }
    case 'image': {
      const imageId = idOf(value.imageId);
      if (imageId === undefined) return undefined;
      const caption = textOf(value.caption, 300);
      return {
        type: 'image',
        imageId,
        alt: (textOf(value.alt, 200) ?? '').trim(),
        ...(caption === undefined ? {} : { caption }),
      };
    }
    case 'quote': {
      const text = textOf(value.text, 1000);
      const attribution = textOf(value.attribution, 120);
      return text === undefined
        ? undefined
        : { type: 'quote', text, ...(attribution === undefined ? {} : { attribution }) };
    }
    case 'tip': {
      const text = textOf(value.text, 1000);
      const title = textOf(value.title, 120);
      return text === undefined
        ? undefined
        : { type: 'tip', text, ...(title === undefined ? {} : { title }) };
    }
    case 'product_cards': {
      if (!Array.isArray(value.productIds)) return undefined;
      const ids: string[] = [];
      for (const raw of value.productIds as unknown[]) {
        const id = idOf(raw);
        if (id !== undefined && !ids.includes(id)) ids.push(id);
      }
      return ids.length === 0 ? undefined : { type: 'product_cards', productIds: ids.slice(0, 12) };
    }
    default:
      // `seller_card` waits for a public store read by id (registered for later); anything
      // newer than this site is skipped.
      return undefined;
  }
}

/** The answer of `blog/posts/:slug`: the post, or the address it moved to. */
export function postAnswerOf(body: unknown): BySlug<BlogPost> {
  if (!isObject(body)) return { kind: 'missing' };
  if (body.kind === 'redirect') {
    return typeof body.slug === 'string' && isPostSlug(body.slug)
      ? { kind: 'redirect', slug: body.slug }
      : { kind: 'missing' };
  }
  if (body.kind !== 'post' || !isObject(body.post)) return { kind: 'missing' };
  const card = cardOf(body.post);
  if (card === undefined) return { kind: 'missing' };
  const raw = body.post;
  const blocks: BlogBlock[] = [];
  if (Array.isArray(raw.body)) {
    for (const entry of (raw.body as unknown[]).slice(0, MAX_BLOCKS)) {
      const block = blockOf(entry);
      if (block !== undefined) blocks.push(block);
    }
  }
  const seoTitle = textOf(raw.seoTitle, 120);
  const seoDescription = textOf(raw.seoDescription, 300);
  return {
    kind: 'found',
    value: {
      ...card,
      body: blocks,
      ...(seoTitle === undefined ? {} : { seoTitle }),
      ...(seoDescription === undefined ? {} : { seoDescription }),
    },
  };
}

/** One category of a taxonomy or category answer, or undefined. */
export function chipOf(value: unknown): BlogCategoryChip | undefined {
  const term = termOf(value);
  if (term === undefined || !isObject(value)) return undefined;
  const parentId = idOf(value.parentId);
  return {
    ...term,
    ...(parentId === undefined ? {} : { parentId }),
    posts: countOf(value.postsWithSubcategories ?? value.posts),
  };
}

/** Every category of `blog/taxonomy` that holds a live post, both levels, in the API's order. */
export function categoriesOf(body: unknown): BlogCategoryChip[] {
  if (!isObject(body) || !Array.isArray(body.categories)) return [];
  const chips: BlogCategoryChip[] = [];
  for (const raw of body.categories as unknown[]) {
    const chip = chipOf(raw);
    if (chip !== undefined && chip.posts > 0) chips.push(chip);
  }
  return chips;
}

/** The top-level categories of `blog/taxonomy` that hold a live post, in the API's order. */
export function topCategoriesOf(body: unknown): BlogCategoryChip[] {
  return categoriesOf(body).filter((chip) => chip.parentId === undefined);
}

/** The subcategories of one category among the taxonomy's chips, in the API's order. */
export function subcategoriesOf(
  all: readonly BlogCategoryChip[],
  parentId: string,
): BlogCategoryChip[] {
  return all.filter((chip) => chip.parentId === parentId);
}

/** The answer of `blog/categories/:slug`. */
export function categoryAnswerOf(body: unknown): BySlug<BlogCategory> {
  if (!isObject(body)) return { kind: 'missing' };
  if (body.kind === 'redirect') {
    const slug = slugOf(body.slug);
    return slug === undefined ? { kind: 'missing' } : { kind: 'redirect', slug };
  }
  if (body.kind !== 'category' || !isObject(body.category)) return { kind: 'missing' };
  const raw = body.category;
  const term = termOf(raw);
  if (term === undefined) return { kind: 'missing' };
  const parent = termOf(raw.parent);
  const subcategories: BlogCategoryChip[] = [];
  if (Array.isArray(raw.subcategories)) {
    for (const entry of raw.subcategories as unknown[]) {
      const chip = chipOf(entry);
      if (chip !== undefined && chip.posts > 0) subcategories.push(chip);
    }
  }
  const description = textOf(raw.description, 300);
  const seoTitle = textOf(raw.seoTitle, 70);
  const seoDescription = textOf(raw.seoDescription, 160);
  const coverImageId = idOf(raw.coverImageId);
  return {
    kind: 'found',
    value: {
      ...term,
      ...(description === undefined ? {} : { description }),
      ...(seoTitle === undefined ? {} : { seoTitle }),
      ...(seoDescription === undefined ? {} : { seoDescription }),
      ...(coverImageId === undefined ? {} : { coverImageId }),
      ...(parent === undefined ? {} : { parent }),
      subcategories,
      posts: countOf(raw.postsWithSubcategories ?? raw.posts),
    },
  };
}

/** The answer of `blog/tags/:slug`. */
export function tagAnswerOf(body: unknown): BySlug<BlogTag> {
  if (!isObject(body)) return { kind: 'missing' };
  if (body.kind === 'redirect') {
    const slug = slugOf(body.slug);
    return slug === undefined ? { kind: 'missing' } : { kind: 'redirect', slug };
  }
  if (body.kind !== 'tag' || !isObject(body.tag)) return { kind: 'missing' };
  const term = termOf(body.tag);
  if (term === undefined) return { kind: 'missing' };
  const description = textOf(body.tag.description, 300);
  return {
    kind: 'found',
    value: {
      ...term,
      ...(description === undefined ? {} : { description }),
      posts: countOf(body.tag.posts),
    },
  };
}

/** Words a reader reads in a minute, for the "N min read" line. */
const WORDS_PER_MINUTE = 200;

/** The minutes a post takes to read: its title, excerpt and text blocks; at least one. */
export function readingMinutes(post: Pick<BlogPost, 'title' | 'excerpt' | 'body'>): number {
  const texts: string[] = [post.title, post.excerpt];
  for (const block of post.body) {
    if (block.type === 'list') texts.push(...block.items);
    else if (block.type === 'tip') texts.push(block.title ?? '', block.text);
    else if (block.type === 'image') texts.push(block.caption ?? '');
    else if (block.type !== 'product_cards') texts.push(block.text);
  }
  const words = texts
    .join(' ')
    .split(/\s+/u)
    .filter((word) => word !== '').length;
  return Math.max(1, Math.round(words / WORDS_PER_MINUTE));
}

/** The product ids of a post's card blocks, in order, each once, at most {@link MAX_POST_PRODUCTS}. */
export function postProductIds(body: readonly BlogBlock[]): string[] {
  const ids: string[] = [];
  for (const block of body) {
    if (block.type !== 'product_cards') continue;
    for (const id of block.productIds) {
      if (!ids.includes(id)) ids.push(id);
      if (ids.length === MAX_POST_PRODUCTS) return ids;
    }
  }
  return ids;
}
