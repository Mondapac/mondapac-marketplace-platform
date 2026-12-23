// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import messages from '../messages/en.json';
import { blogImageBuilder, linkedQuery, type BlogCard } from '../src/blog/blog-model.ts';
import { FromTheBlogView } from '../src/blog/from-the-blog-view.tsx';

// "From the blog" on a product and a brand page (blog upgrade PR 4.6): the section for the posts
// read, nothing when there are none, the cards' links, and the query each target asks with. The
// read itself (never throwing, at most three, the short wait) is in blog-source.spec.ts.

afterEach(cleanup);

function renderIn(ui: ReactNode, locale = 'en') {
  return render(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      {ui}
    </NextIntlClientProvider>,
  );
}

const ID = (n: number) => `0199aaaa-0000-7000-8000-${String(n).padStart(12, '0')}`;
const images = blogImageBuilder('https://img.example', 'AU');

const card = (n: number, over: Partial<BlogCard> = {}): BlogCard => ({
  id: ID(n),
  kind: 'news',
  slug: `post-${n}`,
  title: `Post ${n}`,
  excerpt: `About ${n}`,
  fromSeller: false,
  author: 'Mondapac team',
  publishedAt: '2026-12-21T08:00:00.000Z',
  featured: false,
  tags: [],
  ...over,
});

describe('From the blog', () => {
  it('draws the posts under a heading with All posts, each title a link to its post', () => {
    renderIn(
      <FromTheBlogView
        posts={[card(1, { cover: { imageId: ID(9), alt: 'x' } }), card(2, { fromSeller: true })]}
        images={images}
        nowMs={Date.parse('2026-12-23T00:00:00Z')}
        headingId="h"
      />,
    );
    const section = screen.getByRole('region', { name: 'From the blog' });
    expect(within(section).getByRole('link', { name: 'All posts' }).getAttribute('href')).toBe(
      '/blog',
    );
    const titles = within(section).getAllByRole('heading', { level: 3 });
    expect(titles.map((h) => h.textContent)).toEqual(['Post 1', 'Post 2']);
    expect(within(section).getByRole('link', { name: 'Post 1' }).getAttribute('href')).toBe(
      '/blog/post-1',
    );
    // A seller's post says so, with no byline.
    expect(within(section).getByText('From the seller')).toBeTruthy();
    expect(within(section).getAllByRole('listitem')).toHaveLength(2);
  });

  it('draws nothing when no post links the page', () => {
    const { container } = renderIn(
      <FromTheBlogView posts={[]} images={images} nowMs={0} headingId="h" />,
    );
    expect(container.innerHTML).toBe('');
  });

  it('keeps a Persian title in its own direction on a right-to-left page', () => {
    renderIn(
      <div dir="rtl">
        <FromTheBlogView
          posts={[card(1, { title: 'کباب برای عید' })]}
          images={null}
          nowMs={0}
          headingId="h"
        />
      </div>,
      'fa',
    );
    const title = screen.getByRole('link', { name: 'کباب برای عید' });
    expect(title.querySelector('bdi')).not.toBeNull();
  });

  it('asks a product by its id and a brand by its address, and nothing for a bad target', () => {
    expect(linkedQuery({ kind: 'product', id: ID(1).toUpperCase() })).toBe(`product=${ID(1)}`);
    expect(linkedQuery({ kind: 'brand', slug: 'acme-tea' })).toBe('brand=acme-tea');
    expect(linkedQuery({ kind: 'product', id: 'abc' })).toBeUndefined();
    expect(linkedQuery({ kind: 'brand', slug: 'Acme Tea' })).toBeUndefined();
  });
});
