import { describe, expect, it } from 'vitest';
import { BLOG_FEED_PATH, feedCards, readBlogCards, rssXml } from '../src/blog/blog-feed.ts';
import { blogImageBuilder, type BlogCard, type BlogPost } from '../src/blog/blog-model.ts';
import {
  blogCategoryStructuredData,
  blogPostStructuredData,
  type BlogPostContext,
} from '../src/blog/blog-structured-data.ts';
import type { ApiRead } from '../src/storefront/api.ts';

// Blog upgrade PR 4.4: the structured data of a post and a category, and the RSS feed with the
// list reads it shares with the sitemap.

const ID = (n: number) => `0199aaaa-0000-7000-8000-${String(n).padStart(12, '0')}`;
const ORIGIN = 'https://shop.example';

const card = (n: number, over: Partial<BlogCard> = {}): BlogCard => ({
  id: ID(n),
  kind: 'product',
  slug: `post-${n}`,
  title: `Post ${n}`,
  excerpt: `About post ${n}.`,
  category: { id: ID(2), slug: 'recipes', name: 'Recipes' },
  tags: [],
  author: 'Mondapac team',
  fromSeller: false,
  featured: false,
  publishedAt: `2026-12-${String(n).padStart(2, '0')}T08:00:00.000Z`,
  ...over,
});

const post = (over: Partial<BlogPost> = {}): BlogPost => ({
  ...card(1),
  cover: { imageId: ID(901), alt: 'Lamb' },
  tags: [{ id: ID(7), slug: 'eid', name: 'Eid' }],
  body: [],
  ...over,
});

const context = (over: Partial<BlogPostContext> = {}): BlogPostContext => ({
  origin: ORIGIN,
  url: `${ORIGIN}/blog/post-1`,
  store: 'Mondapac',
  images: blogImageBuilder('https://img.example', 'AU'),
  crumbs: [
    { name: 'Home', path: '/' },
    { name: 'Blog', path: '/blog' },
    { name: 'Recipes', path: '/blog/category/recipes' },
    { name: 'Post 1' },
  ],
  ...over,
});

const EVENT = {
  startsAt: '2027-03-07T08:00:00Z',
  endsAt: '2027-03-07T13:00:00Z',
  timeZone: 'Australia/Brisbane',
  attendance: 'offline' as const,
  venueName: 'Sunnybank Plaza car park',
  address: '358 Mains Rd, Sunnybank QLD',
  status: 'postponed' as const,
};

describe('post structured data', () => {
  it('is a BlogPosting with its cover, byline, publisher, section, tags and crumbs', () => {
    const [node, trail] = blogPostStructuredData(post(), context());
    expect(node).toEqual({
      '@type': 'BlogPosting',
      headline: 'Post 1',
      url: `${ORIGIN}/blog/post-1`,
      mainEntityOfPage: { '@type': 'WebPage', '@id': `${ORIGIN}/blog/post-1` },
      image: [`https://img.example/blog/public-images/AU/${ID(901)}/large`],
      description: 'About post 1.',
      datePublished: '2026-12-01T08:00:00.000Z',
      author: { '@type': 'Person', name: 'Mondapac team' },
      publisher: { '@type': 'Organization', name: 'Mondapac', url: `${ORIGIN}/` },
      articleSection: 'Recipes',
      keywords: ['Eid'],
    });
    expect(trail).toEqual({
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${ORIGIN}/` },
        { '@type': 'ListItem', position: 2, name: 'Blog', item: `${ORIGIN}/blog` },
        {
          '@type': 'ListItem',
          position: 3,
          name: 'Recipes',
          item: `${ORIGIN}/blog/category/recipes`,
        },
        { '@type': 'ListItem', position: 4, name: 'Post 1' },
      ],
    });
  });

  it('is a NewsArticle for news, prefers the SEO description and cuts a long headline', () => {
    const [node] = blogPostStructuredData(
      post({ kind: 'news', title: 'A'.repeat(140), seoDescription: 'Search text' }),
      context(),
    );
    expect(node?.['@type']).toBe('NewsArticle');
    expect(node?.['headline']).toBe('A'.repeat(110));
    expect(node?.['description']).toBe('Search text');
  });

  it("names no author on a seller's post and no picture without a picture origin", () => {
    const [node] = blogPostStructuredData(
      post({ author: undefined, fromSeller: true }),
      context({ images: null }),
    );
    expect(node).not.toHaveProperty('author');
    expect(node).not.toHaveProperty('image');
    expect(node?.['publisher']).toEqual({
      '@type': 'Organization',
      name: 'Mondapac',
      url: `${ORIGIN}/`,
    });
  });

  it('never lists a picture that is not https', () => {
    const [node] = blogPostStructuredData(
      post(),
      context({ images: blogImageBuilder('http://localhost:3000', 'AU') }),
    );
    expect(node).not.toHaveProperty('image');
  });

  it('is an Event in person with its place and status', () => {
    const [node] = blogPostStructuredData(post({ kind: 'event', event: EVENT }), context());
    expect(node).toMatchObject({
      '@type': 'Event',
      name: 'Post 1',
      startDate: '2027-03-07T08:00:00Z',
      endDate: '2027-03-07T13:00:00Z',
      eventStatus: 'https://schema.org/EventPostponed',
      eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
      location: {
        '@type': 'Place',
        name: 'Sunnybank Plaza car park',
        address: '358 Mains Rd, Sunnybank QLD',
      },
    });
    // The page names no organiser, so the markup names none either.
    expect(node).not.toHaveProperty('organizer');
  });

  it('places an online event at its Register link, or the post, and a mixed one at both', () => {
    const online = {
      ...EVENT,
      attendance: 'online' as const,
      registrationUrl: 'https://t.example',
    };
    expect(
      blogPostStructuredData(post({ kind: 'event', event: online }), context())[0]?.['location'],
    ).toEqual({ '@type': 'VirtualLocation', url: 'https://t.example' });
    const mixed = { ...EVENT, attendance: 'mixed' as const };
    expect(
      blogPostStructuredData(post({ kind: 'event', event: mixed }), context())[0]?.['location'],
    ).toEqual([
      {
        '@type': 'Place',
        name: 'Sunnybank Plaza car park',
        address: '358 Mains Rd, Sunnybank QLD',
      },
      { '@type': 'VirtualLocation', url: `${ORIGIN}/blog/post-1` },
    ]);
  });

  it('keeps an event in person with no place as a BlogPosting (Google refuses it)', () => {
    const nowhere = { ...EVENT, venueName: undefined, address: undefined };
    const [node] = blogPostStructuredData(post({ kind: 'event', event: nowhere }), context());
    expect(node?.['@type']).toBe('BlogPosting');
  });

  it('maps every event status', () => {
    for (const [status, type] of [
      ['scheduled', 'EventScheduled'],
      ['rescheduled', 'EventRescheduled'],
      ['cancelled', 'EventCancelled'],
    ] as const) {
      const [node] = blogPostStructuredData(
        post({ kind: 'event', event: { ...EVENT, status } }),
        context(),
      );
      expect(node?.['eventStatus']).toBe(`https://schema.org/${type}`);
    }
  });
});

describe('category structured data', () => {
  it('is a CollectionPage with its crumbs', () => {
    const nodes = blogCategoryStructuredData(
      { id: ID(3), slug: 'quick', name: 'Quick', subcategories: [], posts: 2 },
      'Quick meals.',
      [
        { name: 'Home', path: '/' },
        { name: 'Blog', path: '/blog' },
        { name: 'Recipes', path: '/blog/category/recipes' },
        { name: 'Quick' },
      ],
      ORIGIN,
      `${ORIGIN}/blog/category/quick`,
    );
    expect(nodes[0]).toEqual({
      '@type': 'CollectionPage',
      name: 'Quick',
      url: `${ORIGIN}/blog/category/quick`,
      description: 'Quick meals.',
    });
    expect(nodes[1]?.['@type']).toBe('BreadcrumbList');
  });
});

/** The list read: `pages` of `cards`, featured first, as the API answers. */
function lists(pages: readonly (readonly BlogCard[])[]) {
  const reads: string[] = [];
  const read = (path: string): Promise<ApiRead<unknown>> => {
    reads.push(path);
    const page = Number(new URLSearchParams(path.split('?')[1]).get('page') ?? '1');
    const items = (pages[page - 1] ?? []).map((c) => ({
      id: c.id,
      kind: c.kind,
      slug: c.slug,
      title: c.title,
      excerpt: c.excerpt,
      category: c.category ?? null,
      tags: c.tags,
      authorDisplay: c.author ?? null,
      sellerId: c.fromSeller ? ID(99) : null,
      featured: c.featured,
      publishedAt: c.publishedAt ?? null,
    }));
    return Promise.resolve({
      kind: 'ok',
      body: { items, page, pageSize: 12, hasMore: page < pages.length },
    });
  };
  return { read, reads };
}

describe('the feed', () => {
  it('reads until the list ends and orders by publish time, featured or not', async () => {
    const { read, reads } = lists([[card(1, { featured: true }), card(9), card(8)], [card(7)]]);
    const cards = await feedCards(read);
    expect(cards.map((c) => c.slug)).toEqual(['post-9', 'post-8', 'post-7', 'post-1']);
    expect(reads).toEqual(['blog/posts', 'blog/posts?page=2']);
  });

  it('stops once the newest posts fill the feed', async () => {
    const page = (from: number) => Array.from({ length: 12 }, (_, i) => card(from + i));
    const { read, reads } = lists([page(1), page(13), page(25)]);
    expect(await feedCards(read)).toHaveLength(20);
    expect(reads).toHaveLength(2);
  });

  it('fails on a read fault rather than say there are no posts', async () => {
    await expect(feedCards(() => Promise.resolve({ kind: 'failed', status: 500 }))).rejects.toThrow(
      'blog posts',
    );
  });

  it('is an RSS 2.0 channel of escaped plain text with stable guids', () => {
    const xml = rssXml(
      {
        origin: ORIGIN,
        title: 'Mondapac blog',
        description: 'Recipes & news',
        language: 'en',
      },
      [
        card(3, { title: 'Lamb <b>& rice</b>', excerpt: 'Tip:\u0007 "hot"' }),
        card(2, { author: undefined }),
      ],
    );
    expect(xml).toContain('<rss version="2.0"');
    expect(xml).toContain('<title>Mondapac blog</title>');
    expect(xml).toContain(`<link>${ORIGIN}/blog</link>`);
    expect(xml).toContain('<description>Recipes &amp; news</description>');
    expect(xml).toContain(
      `<atom:link href="${ORIGIN}${BLOG_FEED_PATH}" rel="self" type="application/rss+xml"/>`,
    );
    expect(xml).toContain('<lastBuildDate>Thu, 03 Dec 2026 08:00:00 GMT</lastBuildDate>');
    expect(xml).toContain('<title>Lamb &lt;b&gt;&amp; rice&lt;/b&gt;</title>');
    expect(xml).toContain('<description>Tip: &quot;hot&quot;</description>');
    expect(xml).toContain(`<link>${ORIGIN}/blog/post-3</link>`);
    expect(xml).toContain(`<guid isPermaLink="false">urn:uuid:${ID(3)}</guid>`);
    expect(xml).toContain('<pubDate>Thu, 03 Dec 2026 08:00:00 GMT</pubDate>');
    expect(xml).toContain('<category>Recipes</category>');
    expect(xml).toContain('<dc:creator>Mondapac team</dc:creator>');
    expect(xml.match(/<dc:creator>/gu)).toHaveLength(1);
    expect(xml).not.toContain('<b>');
  });
});

describe('the list read of the sitemap', () => {
  it('walks every page, each post once, with the query', async () => {
    const { read, reads } = lists([
      [card(1), card(2)],
      [card(2), card(3)],
    ]);
    expect((await readBlogCards(read, 100, 'kind=event')).map((c) => c.slug)).toEqual([
      'post-1',
      'post-2',
      'post-3',
    ]);
    expect(reads).toEqual(['blog/posts?kind=event', 'blog/posts?kind=event&page=2']);
  });

  it('has no posts while the API is off', async () => {
    expect(await readBlogCards(() => Promise.resolve({ kind: 'off' }), 5)).toEqual([]);
  });
});
