import { plainText } from '../seo/defaults.ts';
import type { ApiRead } from '../storefront/api.ts';
import {
  blogListHref,
  blogPageOf,
  blogPostHref,
  MAX_BLOG_PAGE,
  type BlogCard,
} from './blog-model.ts';

// The blog's RSS feed and the reads it shares with the sitemap (blog upgrade PR 4.4). Only what
// the public list read answers is used, so only live posts (published, their live version) ever
// appear: drafts, posts in review, withdrawn posts and tag pages never do. The reads ask in the
// default language, the language of the canonical pages.

/** The feed's address; `rss` is a reserved word under /blog, never a post's slug. */
export const BLOG_FEED_PATH = '/blog/rss.xml';

/** Posts in the feed, newest first. */
export const FEED_ITEMS = 20;
/** Pages of the list read for the feed: featured posts come first, so a few more than one. */
export const FEED_PAGES = 5;

/** Reads one API path (the API's own `apiGet` in the app, a stub in tests). */
export type BlogReader = (path: string) => Promise<ApiRead<unknown>>;

/** A read failed: the feed or the sitemap answers 503 rather than say "no posts". */
export class BlogReadFailed extends Error {}

/** The posts of the list read, page by page, until `hasMore` is false or `maxPages` are read. */
export async function readBlogCards(
  read: BlogReader,
  maxPages: number,
  query = '',
): Promise<BlogCard[]> {
  const cards = new Map<string, BlogCard>();
  for (let page = 1; page <= Math.min(maxPages, MAX_BLOG_PAGE); page += 1) {
    const params = [query, page > 1 ? `page=${page}` : ''].filter((p) => p !== '').join('&');
    const answer = await read(params === '' ? 'blog/posts' : `blog/posts?${params}`);
    if (answer.kind === 'off') break;
    const list = answer.kind === 'ok' ? blogPageOf(answer.body) : null;
    if (list === null) throw new BlogReadFailed('blog posts');
    for (const card of list.items) if (!cards.has(card.id)) cards.set(card.id, card);
    if (!list.hasMore) break;
  }
  return [...cards.values()];
}

const time = (card: BlogCard): number =>
  card.publishedAt === undefined ? 0 : Date.parse(card.publishedAt);

/**
 * The newest {@link FEED_ITEMS} live posts. The list puts featured posts first and the rest newest
 * first, so reading until the non-featured posts alone fill the feed (or the list ends) is enough;
 * then everything read is ordered by publish time.
 */
export async function feedCards(read: BlogReader): Promise<BlogCard[]> {
  const cards: BlogCard[] = [];
  for (let page = 1; page <= FEED_PAGES; page += 1) {
    const answer = await read(page > 1 ? `blog/posts?page=${page}` : 'blog/posts');
    if (answer.kind === 'off') break;
    const list = answer.kind === 'ok' ? blogPageOf(answer.body) : null;
    if (list === null) throw new BlogReadFailed('blog posts');
    for (const card of list.items) if (!cards.some((c) => c.id === card.id)) cards.push(card);
    if (!list.hasMore || cards.filter((c) => !c.featured).length >= FEED_ITEMS) break;
  }
  return cards.sort((a, b) => time(b) - time(a)).slice(0, FEED_ITEMS);
}

/** Escapes XML text and drops what XML 1.0 cannot hold (controls, through plainText). */
const xml = (text: string): string =>
  plainText(text).replace(/[&<>"']/gu, (c) =>
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&apos;',
  );

/** An instant as RFC 822, as RSS 2.0 asks ("Mon, 21 Dec 2026 08:00:00 GMT"). */
const rfc822 = (iso: string): string => new Date(iso).toUTCString();

export interface FeedChannel {
  /** The listed host's origin. */
  readonly origin: string;
  readonly title: string;
  readonly description: string;
  /** A BCP 47 tag of the feed's language. */
  readonly language: string;
}

/** One post as an RSS item: title, link, a stable guid (its id), date, excerpt, category, byline. */
function itemXml(card: BlogCard, origin: string): string {
  const link = new URL(blogPostHref(card.slug), origin).href;
  const parts = [
    `<title>${xml(card.title)}</title>`,
    `<link>${xml(link)}</link>`,
    // The id, not the address: a post keeps its place in a reader when its slug changes.
    `<guid isPermaLink="false">urn:uuid:${card.id}</guid>`,
    card.publishedAt === undefined ? '' : `<pubDate>${rfc822(card.publishedAt)}</pubDate>`,
    card.excerpt === '' ? '' : `<description>${xml(card.excerpt)}</description>`,
    card.category === undefined ? '' : `<category>${xml(card.category.name)}</category>`,
    card.author === undefined ? '' : `<dc:creator>${xml(card.author)}</dc:creator>`,
  ];
  return `<item>${parts.join('')}</item>`;
}

/** The RSS 2.0 document of the blog. */
export function rssXml(channel: FeedChannel, cards: readonly BlogCard[]): string {
  const home = new URL(blogListHref(), channel.origin).href;
  const self = new URL(BLOG_FEED_PATH, channel.origin).href;
  const newest = cards.reduce<string | undefined>(
    (latest, card) =>
      card.publishedAt !== undefined && (latest === undefined || card.publishedAt > latest)
        ? card.publishedAt
        : latest,
    undefined,
  );
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"' +
    ' xmlns:dc="http://purl.org/dc/elements/1.1/"><channel>' +
    `<title>${xml(channel.title)}</title>` +
    `<link>${xml(home)}</link>` +
    `<description>${xml(channel.description)}</description>` +
    `<language>${xml(channel.language)}</language>` +
    `<atom:link href="${xml(self)}" rel="self" type="application/rss+xml"/>` +
    (newest === undefined ? '' : `<lastBuildDate>${rfc822(newest)}</lastBuildDate>`) +
    cards.map((card) => itemXml(card, channel.origin)).join('') +
    '</channel></rss>\n'
  );
}
