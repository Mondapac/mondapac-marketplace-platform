// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { BlogNotFound } from '../src/blog/blog-not-found.tsx';
import {
  BlogCategoryPage,
  BlogEvents,
  BlogFailed,
  BlogIndex,
  BlogTagPage,
} from '../src/blog/blog-lists.tsx';
import {
  blogImageBuilder,
  type BlogCard,
  type BlogCategoryChip,
  type BlogPost,
} from '../src/blog/blog-model.ts';
import { BlogPostPage } from '../src/blog/post-page.tsx';
import { StoreProvider } from '../src/shell/store-context.tsx';
import type { ShelfCard } from '../src/storefront/types.ts';

// The blog pages of the buyer site (blog upgrade PR 4.3, spec samples 8, 9 and 9b): the list with
// its featured post, chips, upcoming events and pager; the empty states; a category with its
// subcategories; a tag; a post with its blocks, event box and live product cards.

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/blog',
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(cleanup);

function renderIn(ui: ReactNode, locale = 'en') {
  return render(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      <StoreProvider>{ui}</StoreProvider>
    </NextIntlClientProvider>,
  );
}

const ID = (n: number) => `0199aaaa-0000-7000-8000-${String(n).padStart(12, '0')}`;
const images = blogImageBuilder('https://img.example', 'AU');

const card = (n: number, over: Partial<BlogCard> = {}): BlogCard => ({
  id: ID(n),
  kind: 'product',
  slug: `post-${n}`,
  title: `Post ${n}`,
  excerpt: `About post ${n}.`,
  cover: { imageId: ID(900 + n), alt: '' },
  category: { id: ID(2), slug: 'recipes', name: 'Recipes' },
  tags: [],
  author: 'Mondapac team',
  fromSeller: false,
  featured: false,
  publishedAt: '2026-12-21T08:00:00.000Z',
  ...over,
});

const chips: BlogCategoryChip[] = [
  { id: ID(2), slug: 'recipes', name: 'Recipes', posts: 9 },
  { id: ID(4), slug: 'news', name: 'News', posts: 3 },
];

const EVENT = {
  startsAt: '2027-03-07T08:00:00Z',
  endsAt: '2027-03-07T13:00:00Z',
  timeZone: 'Australia/Brisbane',
  attendance: 'offline' as const,
  venueName: 'Sunnybank Plaza car park',
  status: 'postponed' as const,
  statusMessage: 'New date to follow.',
  registrationUrl: 'https://tickets.example/night-market',
};

describe('/blog', () => {
  it('shows the featured post first, the chips with All current, and the upcoming events', () => {
    renderIn(
      <BlogIndex
        list={{
          items: [card(1, { featured: true }), card(2), card(3, { cover: undefined })],
          page: 1,
          hasMore: true,
        }}
        chips={chips}
        images={images}
        upcoming={[card(7, { kind: 'event', event: EVENT })]}
      />,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Blog' })).toBeTruthy();
    const nav = screen.getByRole('navigation', { name: 'Blog categories' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((a) => a.textContent)).toEqual(['All', 'Recipes', 'News', 'Events']);
    expect(links[0]!.getAttribute('aria-current')).toBe('page');
    expect(links[1]!.getAttribute('href')).toBe('/blog/category/recipes');
    // The featured card leads, outside the grid, and loads its cover first.
    const featured = document.querySelector('.bl-card.featured')!;
    expect(featured.textContent).toContain('Featured');
    expect(featured.querySelector('img')!.getAttribute('loading')).toBe('eager');
    expect(featured.querySelector('img')!.getAttribute('src')).toBe(
      `https://img.example/blog/public-images/AU/${ID(901)}/large`,
    );
    // A post without a cover is its title and excerpt only.
    const plain = screen.getByRole('link', { name: 'Post 3' }).closest('article')!;
    expect(plain.classList.contains('plain')).toBe(true);
    expect(plain.querySelector('img')).toBeNull();
    const aside = screen.getByRole('complementary', { name: 'Upcoming events' });
    expect(within(aside).getByRole('link', { name: 'Post 7' }).getAttribute('href')).toBe(
      '/blog/post-7',
    );
    expect(aside.textContent).toContain('Postponed');
    const pager = screen.getByRole('navigation', { name: 'Pages of posts' });
    expect(within(pager).getByRole('link', { name: 'Next page' }).getAttribute('href')).toBe(
      '/blog?page=2',
    );
  });

  it('shows the empty state of a blog with nothing published', () => {
    renderIn(
      <BlogIndex
        list={{ items: [], page: 1, hasMore: false }}
        chips={[]}
        images={null}
        upcoming={[]}
      />,
    );
    expect(screen.getByRole('heading', { name: 'No posts yet' })).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Pages of posts' })).toBeNull();
  });

  it('offers the first page past the end of the list', () => {
    renderIn(
      <BlogIndex
        list={{ items: [], page: 4, hasMore: false }}
        chips={[]}
        images={null}
        upcoming={[]}
      />,
    );
    expect(screen.getByRole('heading', { name: 'There are no more posts' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to the first page' }).getAttribute('href')).toBe(
      '/blog',
    );
  });

  it('marks a seller’s post and never shows a byline for it', () => {
    renderIn(
      <BlogIndex
        list={{
          items: [card(1, { fromSeller: true, author: undefined })],
          page: 1,
          hasMore: false,
        }}
        chips={[]}
        images={null}
        upcoming={[]}
      />,
    );
    expect(screen.getByText('From the seller')).toBeTruthy();
    expect(screen.queryByText('Mondapac team')).toBeNull();
  });
});

describe('/blog/events, category and tag', () => {
  it('marks Events current and shows its own empty state', () => {
    renderIn(
      <BlogEvents list={{ items: [], page: 1, hasMore: false }} chips={chips} images={null} />,
    );
    const nav = screen.getByRole('navigation', { name: 'Blog categories' });
    expect(within(nav).getByRole('link', { name: 'Events' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(screen.getByRole('heading', { name: 'No events yet' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'All posts' }).getAttribute('href')).toBe('/blog');
  });

  it('shows a category with its description, cover, subcategories and pager', () => {
    renderIn(
      <BlogCategoryPage
        category={{
          id: ID(2),
          slug: 'recipes',
          name: 'Recipes',
          description: 'Everyday and festive cooking.',
          coverImageId: ID(8),
          subcategories: [
            { id: ID(5), slug: 'ramadan', name: 'Ramadan', parentId: ID(2), posts: 4 },
          ],
          posts: 9,
        }}
        list={{ items: [card(1)], page: 2, hasMore: false }}
        chips={chips}
        images={images}
      />,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Recipes' })).toBeTruthy();
    expect(screen.getByText('Everyday and festive cooking.')).toBeTruthy();
    const top = screen.getByRole('navigation', { name: 'Blog categories' });
    expect(within(top).getByRole('link', { name: 'Recipes' }).getAttribute('aria-current')).toBe(
      'page',
    );
    const sub = screen.getByRole('navigation', { name: 'In Recipes' });
    expect(within(sub).getByRole('link', { name: 'Ramadan' }).getAttribute('href')).toBe(
      '/blog/category/ramadan',
    );
    const pager = screen.getByRole('navigation', { name: 'Pages of posts' });
    expect(within(pager).getByRole('link', { name: 'Previous page' }).getAttribute('href')).toBe(
      '/blog/category/recipes',
    );
    // Page 2 has no featured lead: every card sits in the grid.
    expect(document.querySelector('.bl-card.featured')).toBeNull();
  });

  it('shows a subcategory with its parent’s row, the parent chip current but not the page', () => {
    renderIn(
      <BlogCategoryPage
        category={{
          id: ID(5),
          slug: 'ramadan',
          name: 'Ramadan',
          parent: { id: ID(2), slug: 'recipes', name: 'Recipes' },
          subcategories: [],
          posts: 0,
        }}
        siblings={[
          { id: ID(5), slug: 'ramadan', name: 'Ramadan', parentId: ID(2), posts: 2 },
          { id: ID(6), slug: 'eid', name: 'Eid', parentId: ID(2), posts: 1 },
        ]}
        list={{ items: [], page: 1, hasMore: false }}
        chips={chips}
        images={null}
      />,
    );
    const row = screen.getByRole('navigation', { name: 'In Recipes' });
    const all = within(row).getByRole('link', { name: 'All Recipes' });
    expect(all.getAttribute('href')).toBe('/blog/category/recipes');
    expect(all.getAttribute('aria-current')).toBeNull();
    expect(within(row).getByRole('link', { name: 'Ramadan' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(within(row).getByRole('link', { name: 'Eid' }).getAttribute('href')).toBe(
      '/blog/category/eid',
    );
    cleanup();
    // A subcategory with no live post is not in the taxonomy's row; its own page still shows it.
    renderIn(
      <BlogCategoryPage
        category={{
          id: ID(7),
          slug: 'quick-dinners',
          name: 'Quick dinners',
          parent: { id: ID(2), slug: 'recipes', name: 'Recipes' },
          subcategories: [],
          posts: 0,
        }}
        siblings={[{ id: ID(5), slug: 'ramadan', name: 'Ramadan', parentId: ID(2), posts: 2 }]}
        list={{ items: [], page: 1, hasMore: false }}
        chips={chips}
        images={null}
      />,
    );
    const own = within(screen.getByRole('navigation', { name: 'In Recipes' }));
    expect(own.getByRole('link', { name: 'Quick dinners' }).getAttribute('aria-current')).toBe(
      'page',
    );
    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(crumbs).getByRole('link', { name: 'Recipes' }).getAttribute('href')).toBe(
      '/blog/category/recipes',
    );
    const top = screen.getByRole('navigation', { name: 'Blog categories' });
    expect(within(top).getByRole('link', { name: 'Recipes' }).getAttribute('aria-current')).toBe(
      'true',
    );
    expect(screen.getByRole('heading', { name: 'No posts here yet' })).toBeTruthy();
  });

  it('shows a tag page with no chip current', () => {
    renderIn(
      <BlogTagPage
        tag={{ id: ID(3), slug: 'lamb', name: 'Lamb', posts: 1 }}
        list={{ items: [card(1)], page: 1, hasMore: false }}
        chips={chips}
        images={null}
      />,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Tagged Lamb' })).toBeTruthy();
    const nav = screen.getByRole('navigation', { name: 'Blog categories' });
    expect(nav.querySelector('[aria-current]')).toBeNull();
  });

  it('reads right to left in Persian, with the team’s texts in their own direction', () => {
    renderIn(
      <BlogIndex
        list={{ items: [card(1, { title: 'شانهٔ بره برای عید' })], page: 1, hasMore: false }}
        chips={chips}
        images={null}
        upcoming={[]}
      />,
      'fa',
    );
    // The card follows the page's alignment; the title keeps its own direction inside a bdi.
    const link = screen.getByRole('link', { name: 'شانهٔ بره برای عید' });
    expect(link.getAttribute('dir')).toBeNull();
    expect(link.querySelector('bdi')?.textContent).toBe('شانهٔ بره برای عید');
    expect(document.querySelector('[dir="auto"]')).toBeNull();
  });

  it('marks a past event Ended on its card', () => {
    renderIn(
      <BlogEvents
        list={{
          items: [card(1, { kind: 'event', event: { ...EVENT, status: 'scheduled' } })],
          page: 1,
          hasMore: false,
        }}
        chips={chips}
        images={null}
        nowMs={Date.parse('2027-03-08T00:00:00Z')}
      />,
    );
    expect(screen.getByText('Ended')).toBeTruthy();
  });
});

const lamb: ShelfCard = {
  id: ID(30),
  name: 'Lamb shoulder',
  sellerName: 'Hilal Butchers',
  category: 'meat',
  price: { amount: 1890, currency: 'AUD' },
  certifications: [],
  unit: { offerId: ID(31), variantId: ID(32) },
  sellerId: ID(33),
};

const post = (over: Partial<BlogPost> = {}): BlogPost => ({
  ...card(1),
  cover: { imageId: ID(9), alt: 'Lamb on a tray' },
  tags: [{ id: ID(3), slug: 'eid', name: 'Eid' }],
  body: [
    { type: 'paragraph', text: 'Eid lunch is the one meal <b>everyone</b> remembers.' },
    { type: 'heading', level: 2, text: 'What to order' },
    { type: 'product_cards', productIds: [ID(30), ID(40)] },
    { type: 'list', ordered: true, items: ['Rub', 'Roast'] },
    { type: 'image', imageId: ID(10), alt: 'Rice', caption: 'Saffron rice' },
    { type: 'quote', text: 'Worth the wait.', attribution: 'Sam' },
    { type: 'tip', text: 'Order early.' },
  ],
  ...over,
});

describe('a post', () => {
  it('draws the blocks as text, with live product cards and the tags', () => {
    renderIn(
      <BlogPostPage
        post={post()}
        images={images}
        products={new Map([[ID(30), lamb]])}
        more={[card(2)]}
        nowMs={Date.parse('2026-12-23T00:00:00Z')}
      />,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Post 1' })).toBeTruthy();
    // Markup in a text is text.
    expect(screen.getByText('Eid lunch is the one meal <b>everyone</b> remembers.')).toBeTruthy();
    expect(document.querySelector('.bl-body > p > b')).toBeNull();
    expect(screen.getByText('1 min read')).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Lamb on a tray' })).toBeTruthy();
    expect(screen.getByText('Saffron rice')).toBeTruthy();
    expect(screen.getByText('Tip')).toBeTruthy();
    // One card: the product that cannot be sold now (ID 40) has none.
    const products = screen.getByRole('region', { name: 'Products in this post' });
    expect(within(products).getAllByRole('article')).toHaveLength(1);
    expect(within(products).getByRole('button', { name: /Lamb shoulder/u })).toBeTruthy();
    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' });
    // Blog, then the category (the BreadcrumbList of the JSON-LD names the same steps).
    expect(
      within(crumbs)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual(['/blog', '/blog/category/recipes']);
    expect(screen.getByRole('link', { name: 'Eid' }).getAttribute('href')).toBe('/blog/tag/eid');
    expect(screen.getByRole('heading', { name: 'More in Recipes' })).toBeTruthy();
  });

  it('shows an event with its details, Register and Add to calendar', () => {
    renderIn(
      <BlogPostPage
        post={post({
          kind: 'event',
          slug: 'night-market',
          event: {
            startsAt: EVENT.startsAt,
            endsAt: EVENT.endsAt,
            timeZone: EVENT.timeZone,
            attendance: EVENT.attendance,
            venueName: EVENT.venueName,
            status: 'scheduled',
            registrationUrl: EVENT.registrationUrl,
          },
          body: [],
        })}
        images={null}
        products={new Map()}
        more={[]}
        nowMs={Date.parse('2026-12-23T00:00:00Z')}
      />,
    );
    expect(screen.getByRole('region', { name: 'Event details' })).toBeTruthy();
    const register = screen.getByRole('link', { name: 'Register for Post 1 (opens another site)' });
    expect(register.getAttribute('href')).toBe('https://tickets.example/night-market');
    expect(register.getAttribute('rel')).toBe('noopener noreferrer nofollow');
    expect(screen.getByRole('link', { name: 'Add to calendar' }).getAttribute('href')).toBe(
      '/blog/night-market/event.ics',
    );
  });

  it('keeps Register but not Add to calendar while an event is postponed', () => {
    renderIn(
      <BlogPostPage
        post={post({ kind: 'event', slug: 'night-market', event: EVENT, body: [] })}
        images={null}
        products={new Map()}
        more={[]}
        nowMs={Date.parse('2026-12-23T00:00:00Z')}
      />,
    );
    expect(screen.getByText('Postponed')).toBeTruthy();
    expect(screen.getByText('New date to follow.')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Register for Post 1/u })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Add to calendar' })).toBeNull();
  });

  it('leaves Add to calendar out of a preview, whose calendar file exists only when live', () => {
    renderIn(
      <BlogPostPage
        post={post({
          kind: 'event',
          slug: 'night-market',
          event: { ...EVENT, status: 'scheduled' },
          body: [],
        })}
        images={null}
        products={new Map()}
        more={[]}
        nowMs={Date.parse('2026-12-23T00:00:00Z')}
        preview
      />,
    );
    expect(screen.getByRole('link', { name: /Register for Post 1/u })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Add to calendar' })).toBeNull();
  });

  it('puts the parent category in the breadcrumb of a post in a subcategory', () => {
    renderIn(
      <BlogPostPage
        post={post({ category: { id: ID(5), slug: 'ramadan', name: 'Ramadan' } })}
        images={null}
        products={new Map()}
        more={[]}
        nowMs={0}
        categoryParent={{ id: ID(2), slug: 'recipes', name: 'Recipes' }}
      />,
    );
    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(
      within(crumbs)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Blog', 'Recipes', 'Ramadan']);
  });

  it('drops Register and Add to calendar once the event is over or cancelled', () => {
    renderIn(
      <BlogPostPage
        post={post({ kind: 'event', slug: 'night-market', event: EVENT, body: [] })}
        images={null}
        products={new Map()}
        more={[]}
        nowMs={Date.parse('2027-03-08T00:00:00Z')}
      />,
    );
    expect(screen.getByText('This event has ended.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Add to calendar' })).toBeNull();
    cleanup();
    renderIn(
      <BlogPostPage
        post={post({ kind: 'event', event: { ...EVENT, status: 'cancelled' }, body: [] })}
        images={null}
        products={new Map()}
        more={[]}
        nowMs={Date.parse('2026-12-23T00:00:00Z')}
      />,
    );
    expect(screen.getByText('Cancelled')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Register/u })).toBeNull();
  });

  it('labels a seller’s post', () => {
    renderIn(
      <BlogPostPage
        post={post({ fromSeller: true, author: undefined })}
        images={null}
        products={new Map()}
        more={[]}
        nowMs={0}
      />,
    );
    expect(screen.getByText('From the seller')).toBeTruthy();
  });
});

describe('errors', () => {
  it('has one not-found message for a post, a category and a tag', () => {
    renderIn(<BlogNotFound />);
    expect(
      screen.getByRole('heading', { name: 'We could not find this page of the blog' }),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'All posts' }).getAttribute('href')).toBe('/blog');
  });

  it('offers Try again when a read failed', () => {
    const retry = vi.fn();
    renderIn(<BlogFailed onRetry={retry} />);
    screen.getByRole('button', { name: 'Try again' }).click();
    expect(retry).toHaveBeenCalled();
    cleanup();
    // A list page reads the same page again, not the whole blog.
    renderIn(<BlogFailed retry="/blog/category/recipes?page=2" />);
    expect(screen.getByRole('link', { name: 'Try again' }).getAttribute('href')).toBe(
      '/blog/category/recipes?page=2',
    );
  });
});
