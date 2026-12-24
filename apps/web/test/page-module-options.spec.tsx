// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { HomeSections } from '../src/home/home-sections.tsx';
import { homeFrom } from '../src/storefront/home-source.ts';
import { tallPictureOf, widePictureOf } from '../src/storefront/module-pictures.ts';
import { tilesOf } from '../src/storefront/tiles-source.ts';
import type { ApiRead } from '../src/storefront/api.ts';

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
}));
afterEach(cleanup);

// Page editor PR 2.4: module layout options, the Tiles module and pictures of the library.
const MEDIA = 'https://media.example.test';
const ID = '01990000-0000-7000-8000-0000000000a1';
const OTHER = '01990000-0000-7000-8000-0000000000b2';
const path = (id: string, size: string) => `/storefront/slide-images/AU/${id}/${size}`;
const library = (id = ID, extra: Record<string, unknown> = {}) => ({
  ref: id,
  alt: 'Dates in a bowl',
  desktopUrl: path(id, 'desktop'),
  desktopSmallUrl: path(id, 'desktop-small'),
  mobileUrl: path(id, 'mobile'),
  mobileSmallUrl: path(id, 'mobile-small'),
  ...extra,
});

describe('pictures of the library', () => {
  it('draws a wide picture from the desktop sizes and gives phones the tall one', () => {
    const picture = widePictureOf(library(), MEDIA)!;
    expect(picture.src).toBe(`${MEDIA}${path(ID, 'desktop')}`);
    expect(picture.set?.sources.map((s) => s.type)).toEqual(['image/avif', 'image/webp']);
    expect(picture.phone?.src).toBe(`${MEDIA}${path(ID, 'mobile')}`);
    expect(picture.phone?.set?.srcSet).toContain('mobile-small 400w');
  });

  it('draws a tall picture from the 4:5 sizes', () => {
    expect(tallPictureOf(library(), MEDIA)?.src).toBe(`${MEDIA}${path(ID, 'mobile')}`);
    const wideOnly = { ...library(), mobileUrl: undefined, mobileSmallUrl: undefined };
    expect(tallPictureOf(wideOnly, MEDIA)?.src).toBe(`${MEDIA}${path(ID, 'desktop')}`);
  });

  it('refuses a path that is not exactly the size of that picture, and any other origin', () => {
    expect(
      widePictureOf(library(ID, { desktopUrl: path(OTHER, 'desktop') }), MEDIA),
    ).toBeUndefined();
    expect(
      widePictureOf(library(ID, { desktopUrl: 'https://evil.test/x/desktop' }), MEDIA),
    ).toBeUndefined();
    expect(
      widePictureOf(library(ID, { desktopUrl: `${path(ID, 'desktop')}?x=1` }), MEDIA),
    ).toBeUndefined();
    expect(widePictureOf(library(), null)).toBeUndefined();
    expect(widePictureOf({ ...library(), alt: '' }, MEDIA)).toBeUndefined();
  });

  it('still draws a ready-made picture by its key', () => {
    expect(widePictureOf({ ref: 'watermelon', alt: 'Produce' }, null)?.src).toBe(
      '/placeholders/watermelon.jpg',
    );
    expect(tallPictureOf({ ref: 'watermelon', alt: 'Produce' }, null)?.set).toBeUndefined();
    expect(tallPictureOf({ ref: 'no-such-key', alt: 'Produce' }, null)).toBeUndefined();
  });
});

describe('the Tiles module', () => {
  const item = (n: number, extra: Record<string, unknown> = {}) => ({
    title: `Tile ${n}`,
    href: `/c/tile-${n}`,
    image: library(),
    ...extra,
  });

  it('reads a row of up to twelve and a grid of up to four, and drops what fails a check', () => {
    const many = Array.from({ length: 14 }, (_, i) => item(i + 1));
    expect(tilesOf({ items: many }, MEDIA)?.tiles).toHaveLength(12);
    expect(tilesOf({ view: 'grid', items: many }, MEDIA)?.tiles).toHaveLength(4);
    const mixed = [
      item(1),
      item(2, { href: 'javascript:alert(1)' }),
      item(3, { title: '' }),
      item(4),
    ];
    expect(tilesOf({ items: mixed }, MEDIA)?.tiles.map((t) => t.title)).toEqual([
      'Tile 1',
      'Tile 4',
    ]);
    expect(tilesOf({ items: [item(1)] }, MEDIA)).toBeNull();
  });

  function show(config: Record<string, unknown>) {
    const read: ApiRead<unknown> = {
      kind: 'ok',
      body: {
        kind: 'page',
        page: {
          linked: null,
          slots: [
            { key: 'main', kind: 'modules', modules: [{ id: 't1', module: 'tiles', config }] },
          ],
        },
      },
    };
    const content = homeFrom(
      { page: read, tree: { kind: 'ok', body: { categories: [] } }, shelves: new Map() },
      null,
      MEDIA,
    );
    return render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <HomeSections sections={content.sections} categories={[]} sellers={[]} heading="Page" />
      </NextIntlClientProvider>,
    );
  }

  it('draws each tile as one link with its picture, and the row with previous and next', () => {
    show({ items: [item(1), item(2, { image: undefined, tone: 'brand' })] });
    const region = screen.getByRole('region', { name: 'Featured links' });
    const links = within(region).getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/c/tile-1', '/c/tile-2']);
    expect(region.querySelector('img')?.getAttribute('src')).toBe(`${MEDIA}${path(ID, 'mobile')}`);
    expect(region.querySelectorAll('.tile-brand')).toHaveLength(1);
    expect(within(region).getByRole('button', { name: 'Previous' })).toHaveProperty(
      'disabled',
      true,
    );
    expect(within(region).getByRole('button', { name: 'Next' })).toBeTruthy();
  });

  it('draws the grid with no buttons', () => {
    show({ view: 'grid', items: [item(1), item(2), item(3), item(4)] });
    const region = screen.getByRole('region', { name: 'Featured links' });
    expect(region.querySelector('.tiles-grid')).not.toBeNull();
    expect(within(region).queryByRole('button')).toBeNull();
  });
});

describe('module layout options', () => {
  function render1(module: string, config: Record<string, unknown>) {
    const read: ApiRead<unknown> = {
      kind: 'ok',
      body: {
        kind: 'page',
        page: {
          linked: null,
          slots: [{ key: 'main', kind: 'modules', modules: [{ id: 'm1', module, config }] }],
        },
      },
    };
    const content = homeFrom(
      { page: read, tree: { kind: 'ok', body: { categories: [] } }, shelves: new Map() },
      null,
      MEDIA,
      undefined,
      { firstBannerIsHero: false },
    );
    return render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <HomeSections sections={content.sections} categories={[]} sellers={[]} heading="Page" />
      </NextIntlClientProvider>,
    );
  }

  it('draws a banner with an uploaded picture, text beside it, centred and tall', () => {
    const { container } = render1('banner', {
      title: 'Ramadan',
      image: library(),
      textPlacement: 'beside',
      textAlign: 'center',
      height: 'high',
    });
    const promo = container.querySelector('.promo')!;
    expect(promo.className).toContain('has-pic');
    expect(promo.className).toContain('promo-beside');
    expect(promo.className).toContain('promo-center');
    expect(promo.className).toContain('promo-h-high');
    const sources = [...promo.querySelectorAll('source')].map((s) => s.getAttribute('media'));
    expect(sources).toContain('(max-width: 699.98px)');
    expect(promo.querySelector('img')?.getAttribute('alt')).toBe('Dates in a bowl');
  });

  it('draws an old banner exactly as before', () => {
    const { container } = render1('banner', { title: 'Sale', image: { ref: 'hero-1', alt: 'x' } });
    expect(container.querySelector('.promo')?.className).toBe('promo secondary');
  });

  it('draws the info strip as a grid, the questions in two columns, and centred text with a button', () => {
    const strip = render1('info-strip', { view: 'grid', items: [{ icon: 'tax' }] });
    expect(strip.container.querySelector('.strip-grid')).not.toBeNull();
    cleanup();
    const faq = render1('faq', { columns: 2, items: [{ question: 'Q', answer: [{ text: 'A' }] }] });
    expect(faq.container.querySelector('.faq-two')).not.toBeNull();
    cleanup();
    const body = render1('text-block', {
      align: 'center',
      ctaLabel: 'Read more',
      href: '/help',
      blocks: [{ type: 'paragraph', spans: [{ text: 'Hello' }] }],
    });
    expect(body.container.querySelector('.info-center')).not.toBeNull();
    expect(screen.getByRole('link', { name: 'Read more' }).getAttribute('href')).toBe('/help');
  });

  it('gives image and text a third of the width and a tall uploaded picture', () => {
    const { container } = render1('image-text', {
      heading: 'About',
      body: [{ text: 'Story' }],
      image: library(),
      imageShare: 'third',
    });
    expect(container.querySelector('.info-media.third')).not.toBeNull();
    expect(container.querySelector('.info-media img')?.getAttribute('src')).toBe(
      `${MEDIA}${path(ID, 'mobile')}`,
    );
  });
});

describe('category circles with the pictures of the panel (panel-site links PR 5)', () => {
  it('draws the category picture, and the illustration for a category without one', () => {
    const picture = `/catalog/category-images/AU/${ID}`;
    const row = (id: string, slug: string, imageUrl: string | null) => ({
      id,
      parentId: null,
      slug,
      name: slug,
      imageUrl,
    });
    const content = homeFrom(
      {
        page: {
          kind: 'ok',
          body: {
            kind: 'page',
            page: {
              linked: null,
              slots: [
                {
                  key: 'main',
                  kind: 'modules',
                  modules: [{ id: 'c1', module: 'category-circles', config: {} }],
                },
              ],
            },
          },
        },
        tree: {
          kind: 'ok',
          body: { categories: [row(ID, 'meat', `${picture}/medium`), row(OTHER, 'bakery', null)] },
        },
        shelves: new Map(),
      },
      null,
      MEDIA,
    );
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <HomeSections
          sections={content.sections}
          categories={content.categories}
          sellers={[]}
          heading="Page"
        />
      </NextIntlClientProvider>,
    );

    const [meat, bakery] = screen.getAllByRole('link');
    expect(meat?.querySelector('img')?.getAttribute('src')).toBe(`${MEDIA}${picture}/thumb`);
    expect(meat?.querySelector('svg')).toBeNull();
    expect(bakery?.querySelector('img')).toBeNull();
    expect(bakery?.querySelector('svg.vec')).not.toBeNull();
  });
});
