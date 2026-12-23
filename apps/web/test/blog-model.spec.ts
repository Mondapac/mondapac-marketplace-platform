import { describe, expect, it } from 'vitest';
import { calendarFile, eventEnded, eventWhen } from '../src/blog/blog-event.ts';
import {
  blockOf,
  blogCategoryHref,
  blogImageBuilder,
  blogPageNumber,
  blogPageOf,
  cardOf,
  categoryAnswerOf,
  isPostSlug,
  isTermSlug,
  postAnswerOf,
  postProductIds,
  readingMinutes,
  tagAnswerOf,
  topCategoriesOf,
  categoriesOf,
  subcategoriesOf,
  type BlogEvent,
} from '../src/blog/blog-model.ts';

// The checks on what the public blog reads answer (blog upgrade PR 4.3): every field is untrusted,
// a malformed one is dropped on its own, and nothing becomes markup or a foreign URL.

const ID = (n: number) => `0199aaaa-0000-7000-8000-${String(n).padStart(12, '0')}`;
const term = (n: number, slug: string, name: string) => ({ id: ID(n), slug, name });

const card = (over: Record<string, unknown> = {}) => ({
  id: ID(1),
  kind: 'product',
  slug: 'slow-roast-lamb',
  title: 'Slow-roast lamb shoulder for Eid',
  excerpt: 'A five-hour roast.',
  coverImageId: ID(9),
  coverAlt: 'Lamb on a tray',
  categoryId: ID(2),
  category: term(2, 'recipes', 'Recipes'),
  tagIds: [ID(3)],
  tags: [term(3, 'eid', 'Eid')],
  authorDisplay: 'Mondapac team',
  sellerId: null,
  featured: true,
  publishedAt: '2026-12-21T08:00:00.000Z',
  event: null,
  ...over,
});

const EVENT = {
  startsAt: '2027-03-07T08:00:00Z',
  endsAt: '2027-03-07T13:00:00Z',
  timeZone: 'Australia/Brisbane',
  attendance: 'offline',
  venueName: 'Sunnybank Plaza car park',
  address: 'Sunnybank, QLD',
  registrationUrl: 'https://tickets.example/night-market',
  eventStatus: 'postponed',
  statusMessage: 'New date to follow.',
};

describe('slugs and page numbers', () => {
  it('accepts lower-case words joined by hyphens, and refuses the route words for posts', () => {
    expect(isTermSlug('recipes')).toBe(true);
    expect(isTermSlug('Recipes')).toBe(false);
    expect(isTermSlug('a--b')).toBe(false);
    expect(isTermSlug('x'.repeat(81))).toBe(false);
    expect(isPostSlug('slow-roast-lamb')).toBe(true);
    expect(isPostSlug('ab')).toBe(false);
    for (const word of ['category', 'tag', 'events', 'rss', 'feed', 'search', 'page'])
      expect(isPostSlug(word)).toBe(false);
  });

  it('reads a page number from 1 to 100; anything else is page 1', () => {
    expect(blogPageNumber('3')).toBe(3);
    expect(blogPageNumber(['2', '5'])).toBe(2);
    expect(blogPageNumber('0')).toBe(1);
    expect(blogPageNumber('-1')).toBe(1);
    expect(blogPageNumber('1e3')).toBe(1);
    expect(blogPageNumber('999')).toBe(100);
    expect(blogPageNumber(undefined)).toBe(1);
  });

  it('keeps page 1 out of the address', () => {
    expect(blogCategoryHref('recipes')).toBe('/blog/category/recipes');
    expect(blogCategoryHref('recipes', 2)).toBe('/blog/category/recipes?page=2');
  });
});

describe('blog picture URLs', () => {
  it('builds the public blog picture route of the Market, for a UUID only', () => {
    const url = blogImageBuilder('https://img.example', 'AU')!;
    expect(url(ID(9).toUpperCase(), 'large')).toBe(
      `https://img.example/blog/public-images/AU/${ID(9)}/large`,
    );
    expect(url('../../secret', 'thumb')).toBeUndefined();
  });

  it('is off without an origin or with a malformed Market', () => {
    expect(blogImageBuilder(null, 'AU')).toBeNull();
    expect(blogImageBuilder('https://img.example', 'au')).toBeNull();
    expect(blogImageBuilder('https://img.example', null)).toBeNull();
  });
});

describe('cards', () => {
  it('reads a card field by field', () => {
    expect(cardOf(card())).toEqual({
      id: ID(1),
      kind: 'product',
      slug: 'slow-roast-lamb',
      title: 'Slow-roast lamb shoulder for Eid',
      excerpt: 'A five-hour roast.',
      cover: { imageId: ID(9), alt: 'Lamb on a tray' },
      category: { id: ID(2), slug: 'recipes', name: 'Recipes' },
      tags: [{ id: ID(3), slug: 'eid', name: 'Eid' }],
      author: 'Mondapac team',
      fromSeller: false,
      featured: true,
      publishedAt: '2026-12-21T08:00:00.000Z',
    });
  });

  it('leaves out a card without its id, kind, slug or title', () => {
    expect(cardOf(card({ id: 'x' }))).toBeUndefined();
    expect(cardOf(card({ kind: 'recipe' }))).toBeUndefined();
    expect(cardOf(card({ slug: 'Bad Slug' }))).toBeUndefined();
    expect(cardOf(card({ slug: 'tag' }))).toBeUndefined();
    expect(cardOf(card({ title: '  ' }))).toBeUndefined();
  });

  it('drops a malformed field on its own', () => {
    const read = cardOf(
      card({
        coverImageId: 'https://evil.example/x.jpg',
        category: { id: ID(2), slug: 'Bad', name: 'Recipes' },
        tags: [term(3, 'eid', 'Eid'), term(3, 'eid', 'Eid'), { id: 'x' }],
        publishedAt: 'yesterday',
      }),
    )!;
    expect(read.cover).toBeUndefined();
    expect(read.category).toBeUndefined();
    expect(read.tags).toEqual([{ id: ID(3), slug: 'eid', name: 'Eid' }]);
    expect(read.publishedAt).toBeUndefined();
  });

  it('marks a seller post and never shows a byline for it', () => {
    const read = cardOf(card({ sellerId: ID(7), authorDisplay: 'Someone' }))!;
    expect(read.fromSeller).toBe(true);
    expect(read.author).toBeUndefined();
  });

  it('reads an event of an event post; a broken event or another kind has none', () => {
    const read = cardOf(card({ kind: 'event', event: EVENT }))!;
    expect(read.event).toEqual({
      startsAt: EVENT.startsAt,
      endsAt: EVENT.endsAt,
      timeZone: 'Australia/Brisbane',
      attendance: 'offline',
      status: 'postponed',
      venueName: 'Sunnybank Plaza car park',
      address: 'Sunnybank, QLD',
      registrationUrl: 'https://tickets.example/night-market',
      statusMessage: 'New date to follow.',
    });
    expect(cardOf(card({ kind: 'news', event: EVENT }))!.event).toBeUndefined();
    expect(
      cardOf(card({ kind: 'event', event: { ...EVENT, timeZone: 'Mars/Base' } }))!.event,
    ).toBeUndefined();
    expect(
      cardOf(card({ kind: 'event', event: { ...EVENT, endsAt: '2027-03-06T13:00:00Z' } }))!.event,
    ).toBeUndefined();
    // Only an https registration link without credentials.
    for (const url of ['http://x.example', 'javascript:alert(1)', 'https://u:p@x.example']) {
      expect(
        cardOf(card({ kind: 'event', event: { ...EVENT, registrationUrl: url } }))!.event
          ?.registrationUrl,
      ).toBeUndefined();
    }
  });

  it('reads a list page and drops repeats', () => {
    expect(
      blogPageOf({ items: [card(), card(), card({ id: 'x' })], page: 2, hasMore: true }),
    ).toMatchObject({ page: 2, hasMore: true, items: [{ id: ID(1) }] });
    expect(blogPageOf({ items: 'x' })).toBeNull();
    expect(blogPageOf(null)).toBeNull();
  });
});

describe('the post body', () => {
  it('reads every block the site draws, as text', () => {
    expect(blockOf({ type: 'paragraph', text: '<b>x</b>' })).toEqual({
      type: 'paragraph',
      text: '<b>x</b>',
    });
    expect(blockOf({ type: 'heading', level: 3, text: 'Why' })).toEqual({
      type: 'heading',
      level: 3,
      text: 'Why',
    });
    expect(blockOf({ type: 'heading', level: 1, text: 'Why' })).toBeUndefined();
    expect(blockOf({ type: 'list', ordered: true, items: ['a', 3, 'b'] })).toEqual({
      type: 'list',
      ordered: true,
      items: ['a', 'b'],
    });
    expect(blockOf({ type: 'image', imageId: ID(5), alt: 'A bowl', caption: 'Dinner' })).toEqual({
      type: 'image',
      imageId: ID(5),
      alt: 'A bowl',
      caption: 'Dinner',
    });
    expect(blockOf({ type: 'image', imageId: 'x', alt: 'A bowl' })).toBeUndefined();
    expect(blockOf({ type: 'quote', text: 'Nice', attribution: null })).toEqual({
      type: 'quote',
      text: 'Nice',
    });
    expect(blockOf({ type: 'tip', title: null, text: 'Soak first' })).toEqual({
      type: 'tip',
      text: 'Soak first',
    });
    expect(blockOf({ type: 'product_cards', productIds: [ID(1), ID(1), 'x', ID(2)] })).toEqual({
      type: 'product_cards',
      productIds: [ID(1), ID(2)],
    });
  });

  it('skips a seller card, an unknown type and an embed', () => {
    expect(blockOf({ type: 'seller_card', sellerId: ID(1) })).toBeUndefined();
    expect(blockOf({ type: 'html', text: '<script>' })).toBeUndefined();
    expect(blockOf({ type: 'embed', url: 'https://x.example' })).toBeUndefined();
  });

  it('reads a post answer, a redirect, and anything else as missing', () => {
    const post = postAnswerOf({
      kind: 'post',
      post: {
        ...card(),
        body: [{ type: 'paragraph', text: 'Hello' }, { type: 'nope' }],
        seoTitle: 'Lamb for Eid',
        seoDescription: null,
        links: [],
      },
    });
    expect(post).toMatchObject({
      kind: 'found',
      value: { body: [{ type: 'paragraph', text: 'Hello' }], seoTitle: 'Lamb for Eid' },
    });
    expect(postAnswerOf({ kind: 'redirect', slug: 'new-lamb' })).toEqual({
      kind: 'redirect',
      slug: 'new-lamb',
    });
    expect(postAnswerOf({ kind: 'redirect', slug: '//evil.example' })).toEqual({ kind: 'missing' });
    expect(postAnswerOf({ kind: 'post', post: { id: 'x' } })).toEqual({ kind: 'missing' });
  });

  it('counts reading minutes from the words, one at least', () => {
    const words = (n: number) => Array.from({ length: n }, () => 'word').join(' ');
    expect(readingMinutes({ title: 'T', excerpt: '', body: [] })).toBe(1);
    expect(
      readingMinutes({
        title: 'T',
        excerpt: '',
        body: [
          { type: 'paragraph', text: words(399) },
          { type: 'list', ordered: false, items: [words(200)] },
        ],
      }),
    ).toBe(3);
  });

  it('gathers the product ids of the card blocks once each, at most 24', () => {
    const many = Array.from({ length: 12 }, (_, i) => ID(100 + i));
    const more = Array.from({ length: 12 }, (_, i) => ID(200 + i));
    expect(
      postProductIds([
        { type: 'product_cards', productIds: [ID(1), ID(2)] },
        { type: 'paragraph', text: 'x' },
        { type: 'product_cards', productIds: [ID(2), ID(3)] },
      ]),
    ).toEqual([ID(1), ID(2), ID(3)]);
    expect(
      postProductIds([
        { type: 'product_cards', productIds: many },
        { type: 'product_cards', productIds: more },
        { type: 'product_cards', productIds: [ID(999)] },
      ]),
    ).toHaveLength(24);
  });
});

describe('categories and tags', () => {
  it('keeps the top-level categories with a live post, in order', () => {
    expect(
      topCategoriesOf({
        categories: [
          { ...term(1, 'recipes', 'Recipes'), parentId: null, posts: 2, postsWithSubcategories: 9 },
          { ...term(2, 'ramadan', 'Ramadan'), parentId: ID(1), posts: 7 },
          { ...term(3, 'news', 'News'), parentId: null, posts: 0, postsWithSubcategories: 0 },
        ],
      }),
    ).toEqual([{ ...term(1, 'recipes', 'Recipes'), posts: 9 }]);
  });

  it('keeps both levels for the sibling row and the breadcrumb, with each one’s parent', () => {
    const all = categoriesOf({
      categories: [
        { ...term(1, 'recipes', 'Recipes'), parentId: null, posts: 2, postsWithSubcategories: 9 },
        { ...term(2, 'ramadan', 'Ramadan'), parentId: ID(1), posts: 7 },
        { ...term(4, 'eid', 'Eid'), parentId: ID(1), posts: 0 },
        { ...term(3, 'news', 'News'), parentId: null, posts: 1 },
      ],
    });
    expect(all.map((chip) => chip.slug)).toEqual(['recipes', 'ramadan', 'news']);
    expect(subcategoriesOf(all, ID(1))).toEqual([
      { ...term(2, 'ramadan', 'Ramadan'), parentId: ID(1), posts: 7 },
    ]);
  });

  it('reads a category with its parent and subcategories, and a redirect', () => {
    const read = categoryAnswerOf({
      kind: 'category',
      category: {
        ...term(2, 'ramadan', 'Ramadan'),
        parentId: ID(1),
        posts: 3,
        postsWithSubcategories: 3,
        description: 'Iftar ideas.',
        seoTitle: null,
        seoDescription: null,
        coverImageId: ID(8),
        parent: term(1, 'recipes', 'Recipes'),
        subcategories: [],
      },
    });
    expect(read).toEqual({
      kind: 'found',
      value: {
        ...term(2, 'ramadan', 'Ramadan'),
        description: 'Iftar ideas.',
        coverImageId: ID(8),
        parent: term(1, 'recipes', 'Recipes'),
        subcategories: [],
        posts: 3,
      },
    });
    expect(categoryAnswerOf({ kind: 'redirect', slug: 'recipes' })).toEqual({
      kind: 'redirect',
      slug: 'recipes',
    });
  });

  it('reads a tag and a redirect', () => {
    expect(
      tagAnswerOf({ kind: 'tag', tag: { ...term(3, 'lamb', 'Lamb'), posts: 14, noindex: true } }),
    ).toEqual({ kind: 'found', value: { ...term(3, 'lamb', 'Lamb'), posts: 14 } });
    expect(tagAnswerOf({ kind: 'redirect', slug: 'lamb' })).toEqual({
      kind: 'redirect',
      slug: 'lamb',
    });
    expect(tagAnswerOf({ kind: 'tag', tag: { id: ID(3) } })).toEqual({ kind: 'missing' });
  });
});

describe('event time and calendar file', () => {
  const event: BlogEvent = {
    startsAt: '2027-03-07T08:00:00Z',
    endsAt: '2027-03-07T13:00:00Z',
    timeZone: 'Australia/Brisbane',
    attendance: 'offline',
    venueName: 'Sunnybank Plaza; car park',
    address: 'Sunnybank, QLD',
    status: 'scheduled',
  };

  it('shows the time in the organiser’s zone', () => {
    const text = eventWhen(event, 'en');
    expect(text).toMatch(/Mar 7, 2027|7 Mar 2027/u);
    expect(text).toMatch(/6:00/u);
    expect(text).toMatch(/11:00/u);
  });

  it('knows when the event is over', () => {
    expect(eventEnded(event, Date.parse('2027-03-07T12:59:59Z'))).toBe(false);
    expect(eventEnded(event, Date.parse('2027-03-07T13:00:00Z'))).toBe(true);
  });

  it('writes one escaped, folded VEVENT in UTC', () => {
    const file = calendarFile({
      id: ID(1),
      title: 'Night market, Sunnybank',
      excerpt: `Sweets\nand tea ${'x'.repeat(100)}`,
      event,
      url: 'https://www.mondapac.example/blog/night-market',
      host: 'www.mondapac.example',
      now: '2027-01-01T00:00:00.000Z',
    });
    expect(file.endsWith('\r\n')).toBe(true);
    expect(file).toContain(`UID:${ID(1)}@www.mondapac.example`);
    expect(file).toContain('DTSTART:20270307T080000Z');
    expect(file).toContain('DTEND:20270307T130000Z');
    expect(file).toContain('SUMMARY:Night market\\, Sunnybank');
    expect(file).toContain('LOCATION:Sunnybank Plaza\\; car park\\, Sunnybank\\, QLD');
    expect(file).toContain('DESCRIPTION:Sweets\\nand tea');
    expect(file).toContain('STATUS:CONFIRMED');
    for (const line of file.split('\r\n'))
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  });
});
