import 'server-only';
import { plainText } from '../seo/defaults.ts';
import {
  breadcrumbStructuredData,
  collectionPageStructuredData,
  type BreadcrumbStep,
  type JsonLdNode,
} from '../seo/structured-data.ts';
import type {
  BlogAttendance,
  BlogCategory,
  BlogEvent,
  BlogEventStatus,
  BlogImageUrl,
  BlogPost,
} from './blog-model.ts';

// Structured data of the blog (blog upgrade PR 4.4, spec section 8): a post is a BlogPosting, a
// news post a NewsArticle, an event post an Event; each with the BreadcrumbList of its visible
// crumbs. Pure builders over the same checked read the page draws, so the markup never says more
// than the page. Given only on a listed host (an origin is known); the page decides.

const SCHEMA = 'https://schema.org';

/** Google shows at most 110 characters of a headline. */
const HEADLINE_MAX = 110;
/** Google reads at most this many characters of a description. */
const DESCRIPTION_MAX = 5000;
/** The most keywords (tag names) a post node names. */
const MAX_KEYWORDS = 30;

const cut = (text: string, max: number): string =>
  Array.from(plainText(text)).slice(0, max).join('');

const EVENT_STATUS: Readonly<Record<BlogEventStatus, string>> = {
  scheduled: 'EventScheduled',
  postponed: 'EventPostponed',
  rescheduled: 'EventRescheduled',
  cancelled: 'EventCancelled',
};

const ATTENDANCE: Readonly<Record<BlogAttendance, string>> = {
  offline: 'OfflineEventAttendanceMode',
  online: 'OnlineEventAttendanceMode',
  mixed: 'MixedEventAttendanceMode',
};

/** What a post node needs besides the post. */
export interface BlogPostContext {
  /** The listed host's origin. */
  readonly origin: string;
  /** The post's absolute canonical URL. */
  readonly url: string;
  /** The store's name (the publisher and an event's organiser). */
  readonly store: string;
  readonly images: BlogImageUrl | null;
  /** The visible crumbs, in order, the post's own title last. */
  readonly crumbs: readonly BreadcrumbStep[];
}

/** The cover's large picture as an absolute https URL; none without one. */
function coverUrl(post: BlogPost, images: BlogImageUrl | null): string | undefined {
  if (post.cover === undefined || images === null) return undefined;
  const url = images(post.cover.imageId, 'large');
  return url?.startsWith('https://') === true ? url : undefined;
}

/**
 * Where an event happens: a Place for a venue, a VirtualLocation for an online event (its
 * Register link, else the post), both for a mixed one. Undefined for an event in person with no
 * venue and no address: Google refuses an Event without a location, so the post is then an
 * article.
 */
function locationOf(event: BlogEvent, url: string): JsonLdNode | JsonLdNode[] | undefined {
  const virtual: JsonLdNode = { '@type': 'VirtualLocation', url: event.registrationUrl ?? url };
  const name = event.venueName === undefined ? '' : plainText(event.venueName);
  const address = event.address === undefined ? '' : plainText(event.address);
  const place: JsonLdNode | undefined =
    name === '' && address === ''
      ? undefined
      : {
          '@type': 'Place',
          ...(name === '' ? {} : { name }),
          ...(address === '' ? {} : { address }),
        };
  if (event.attendance === 'online') return virtual;
  if (place === undefined) return event.attendance === 'mixed' ? virtual : undefined;
  return event.attendance === 'mixed' ? [place, virtual] : place;
}

/** The Event node of an event post, or null when it cannot name a location. */
function eventNode(
  post: BlogPost,
  event: BlogEvent,
  context: BlogPostContext,
  image: string | undefined,
  description: string,
): JsonLdNode | null {
  const location = locationOf(event, context.url);
  if (location === undefined) return null;
  return {
    '@type': 'Event',
    name: cut(post.title, DESCRIPTION_MAX),
    url: context.url,
    startDate: event.startsAt,
    endDate: event.endsAt,
    eventStatus: `${SCHEMA}/${EVENT_STATUS[event.status]}`,
    eventAttendanceMode: `${SCHEMA}/${ATTENDANCE[event.attendance]}`,
    location,
    ...(image === undefined ? {} : { image: [image] }),
    ...(description === '' ? {} : { description }),
    organizer: { '@type': 'Organization', name: context.store, url: `${context.origin}/` },
  };
}

/** The article node of a post: NewsArticle for news, BlogPosting for the rest. */
function articleNode(
  post: BlogPost,
  context: BlogPostContext,
  image: string | undefined,
  description: string,
): JsonLdNode {
  const keywords = post.tags
    .map((tag) => plainText(tag.name))
    .filter((name) => name !== '')
    .slice(0, MAX_KEYWORDS);
  const publisher = { '@type': 'Organization', name: context.store, url: `${context.origin}/` };
  return {
    '@type': post.kind === 'news' ? 'NewsArticle' : 'BlogPosting',
    headline: cut(post.title, HEADLINE_MAX),
    url: context.url,
    mainEntityOfPage: { '@type': 'WebPage', '@id': context.url },
    ...(image === undefined ? {} : { image: [image] }),
    ...(description === '' ? {} : { description }),
    ...(post.publishedAt === undefined ? {} : { datePublished: post.publishedAt }),
    // The byline the page shows; a seller's post shows none, so it names only the publisher.
    ...(post.author === undefined || plainText(post.author) === ''
      ? {}
      : { author: { '@type': 'Person', name: plainText(post.author) } }),
    publisher,
    ...(post.category === undefined ? {} : { articleSection: plainText(post.category.name) }),
    ...(keywords.length === 0 ? {} : { keywords }),
  };
}

/**
 * A post page's nodes: the post (Event, NewsArticle or BlogPosting) and its BreadcrumbList. An
 * event post whose location cannot be named is a BlogPosting.
 */
export function blogPostStructuredData(post: BlogPost, context: BlogPostContext): JsonLdNode[] {
  const image = coverUrl(post, context.images);
  const description = cut(post.seoDescription ?? post.excerpt, DESCRIPTION_MAX);
  const event =
    post.kind === 'event' && post.event !== undefined
      ? eventNode(post, post.event, context, image, description)
      : null;
  const node = event ?? articleNode(post, context, image, description);
  const trail = breadcrumbStructuredData(context.crumbs, context.origin);
  return trail === null ? [node] : [node, trail];
}

/**
 * A category page's nodes: a CollectionPage (name, canonical URL, description) and the
 * BreadcrumbList of its visible crumbs.
 */
export function blogCategoryStructuredData(
  category: BlogCategory,
  description: string,
  crumbs: readonly BreadcrumbStep[],
  origin: string,
  url: string,
): JsonLdNode[] {
  const node = collectionPageStructuredData({ name: category.name, description, url });
  const trail = breadcrumbStructuredData(crumbs, origin);
  return trail === null ? [node] : [node, trail];
}
