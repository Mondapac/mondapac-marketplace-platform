// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { HomeSections } from '../src/home/home-sections.tsx';
import { InfoPage } from '../src/info/info-page.tsx';
import { homeFrom, placedModules } from '../src/storefront/home-source.ts';
import { infoPageOf } from '../src/storefront/info-page-source.ts';
import { pageLayoutOf, slotLayoutOf } from '../src/storefront/page-layout.ts';
import { slotBody } from '../src/storefront/page-sections.ts';
import type { ApiRead } from '../src/storefront/api.ts';

vi.mock('server-only', () => ({}));
vi.mock('next-intl/server', () => ({
  getLocale: () => Promise.resolve('en'),
  getTranslations: (ns: string) =>
    import('next-intl').then(({ createTranslator }) =>
      createTranslator({ locale: 'en', messages, namespace: ns as never }),
    ),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
}));
afterEach(cleanup);

// Page editor design v5, phase 2 (PR 2.2): the buyer site draws sections and columns.
const text = (id: string, words: string) => ({
  id,
  module: 'text-block',
  config: { blocks: [{ type: 'paragraph', spans: [{ text: words }] }] },
});
const strip = { id: 's1', module: 'info-strip', config: { items: [{ icon: 'tax' }] } };

const section = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  preset: 'one',
  width: 'content',
  background: 'none',
  spacing: 'normal',
  title: null,
  seeAll: null,
  showOn: 'all',
  onPhones: 'stack',
  columns: [{ modules: [] }],
  ...over,
});

const answer = (modules: unknown[], layout: unknown, slotKey = 'main'): ApiRead<unknown> => ({
  kind: 'ok',
  body: {
    kind: 'page',
    page: { linked: null, slots: [{ key: slotKey, kind: 'modules', modules }], layout },
  },
});

const tree: ApiRead<unknown> = { kind: 'ok', body: { categories: [] } };
const contentOf = (read: ApiRead<unknown>) => homeFrom({ page: read, tree, shelves: new Map() });

function show(read: ApiRead<unknown>) {
  const content = contentOf(read);
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <HomeSections
        sections={content.sections}
        categories={[]}
        sellers={[]}
        layout={content.layout}
        heading="Page"
      />
    </NextIntlClientProvider>,
  );
}

describe('reading the layout of a page answer', () => {
  const sound = {
    main: [section('a', { preset: 'halves', columns: [{ modules: ['t1'] }, { modules: ['t2'] }] })],
  };
  it('reads a sound layout and keeps the order of sections and columns', () => {
    const layout = slotLayoutOf(sound, 'main');
    expect(layout?.map((s) => s.columns)).toEqual([[['t1'], ['t2']]]);
  });
  it('is null for no layout, so the page stays as today', () => {
    expect(pageLayoutOf({ kind: 'page', page: { slots: [], layout: null } })).toBeNull();
    expect(pageLayoutOf({ kind: 'page', page: { slots: [] } })).toBeNull();
  });
  it.each([
    ['a column count the preset does not have', { preset: 'thirds' }],
    ['an unknown preset', { preset: 'fifths' }],
    [
      'narrow beside columns',
      { preset: 'halves', width: 'narrow', columns: [{ modules: [] }, { modules: [] }] },
    ],
    ['a background outside the palette', { background: '#ff0000' }],
    ['four modules in a column', { columns: [{ modules: ['a', 'b', 'c', 'd'] }] }],
    ['an odd placement id', { columns: [{ modules: ['<b>'] }] }],
  ])('refuses a section with %s and draws the slot in plain order', (_name, over) => {
    expect(slotLayoutOf({ main: [section('x', over)] }, 'main')).toBeNull();
  });
  it('refuses one placement in two columns', () => {
    const twice = {
      main: [
        section('a', { columns: [{ modules: ['t1'] }] }),
        section('b', { columns: [{ modules: ['t1'] }] }),
      ],
    };
    expect(slotLayoutOf(twice, 'main')).toBeNull();
  });
  it('keeps "See all" for an internal path with a title only', () => {
    const read = (seeAll: unknown, title: string | null) =>
      slotLayoutOf({ main: [section('a', { seeAll, title })] }, 'main')?.[0]?.seeAll;
    expect(read({ path: '/offers' }, 'Deals')).toBe('/offers');
    expect(read({ path: 'https://evil.example' }, 'Deals')).toBeNull();
    expect(read({ path: '//evil.example' }, 'Deals')).toBeNull();
    expect(read({ path: '/offers' }, null)).toBeNull();
  });
  it('turns the whole page to plain order when one slot with modules has no sound layout', () => {
    const body = {
      kind: 'page',
      page: {
        slots: [{ key: 'main', modules: [{ id: 't1' }] }],
        layout: { main: [section('a', { preset: 'bogus' })] },
      },
    };
    expect(pageLayoutOf(body)).toBeNull();
  });
});

describe('drawing sections and columns', () => {
  it('draws a page without a layout exactly as before (no section wrappers)', () => {
    const { container } = show(answer([text('t1', 'First'), strip], null));
    expect(container.querySelector('.pl-section')).toBeNull();
    expect(screen.getByText('First')).toBeTruthy();
  });

  it('draws the columns in the order written, with the title as a heading and See all', () => {
    const { container } = show(
      answer([text('t1', 'Left words'), text('t2', 'Right words'), text('t3', 'Below words')], {
        main: [
          section('a', {
            preset: 'two-thirds-one-third',
            title: 'Our story',
            seeAll: { path: '/about' },
            columns: [{ modules: ['t1'] }, { modules: ['t2'] }],
          }),
          section('b', { columns: [{ modules: ['t3'] }] }),
        ],
      }),
    );
    const words = [...container.querySelectorAll('.home-text')].map((el) => el.textContent);
    expect(words).toEqual(['Left words', 'Right words', 'Below words']);
    const first = container.querySelector('.pl-section') as HTMLElement;
    const heading = within(first).getByRole('heading', { level: 2, name: 'Our story' });
    expect(first.getAttribute('aria-labelledby')).toBe(heading.id);
    const link = within(first).getByRole('link', { name: 'Show all: Our story' });
    expect(link.getAttribute('href')).toBe('/about');
    expect(
      (first.querySelector('.pl-grid') as HTMLElement).style.getPropertyValue('--pl-tracks'),
    ).toBe('2fr 1fr');
  });

  it('leaves out a section and its title when none of its modules drew anything', () => {
    const { container } = show(
      answer(
        [text('t1', 'Shown words'), { id: 'e1', module: 'info-strip', config: { items: [] } }],
        {
          main: [
            section('a', { title: 'Empty one', columns: [{ modules: ['e1'] }] }),
            section('b', { columns: [{ modules: ['t1'] }] }),
          ],
        },
      ),
    );
    expect(container.querySelectorAll('.pl-section')).toHaveLength(1);
    expect(screen.queryByText('Empty one')).toBeNull();
  });

  it('gives an empty column no hole: the others share the width by their shares', () => {
    const { container } = show(
      answer([text('t1', 'Only words')], {
        main: [
          section('a', {
            preset: 'thirds',
            columns: [{ modules: ['t1'] }, { modules: ['gone'] }, { modules: [] }],
          }),
        ],
      }),
    );
    const grid = container.querySelector('.pl-grid') as HTMLElement;
    expect(grid.children).toHaveLength(1);
    expect(grid.dataset.columns).toBe('1');
  });

  it('keeps banners apart so each sits in its own column', () => {
    const banner = (id: string, title: string) => ({
      id,
      module: 'banner',
      config: { title, body: 'x' },
    });
    const content = contentOf(
      answer([banner('b0', 'Top'), banner('b1', 'One'), banner('b2', 'Two')], {
        main: [
          section('a', { columns: [{ modules: ['b0'] }] }),
          section('b', {
            preset: 'halves',
            columns: [{ modules: ['b1'] }, { modules: ['b2'] }],
          }),
        ],
      }),
    );
    expect(content.sections.filter((s) => s.kind === 'promos')).toHaveLength(2);
    expect(content.sections.every((s) => s.kind === 'hero' || s.placement !== undefined)).toBe(
      true,
    );
  });

  it('uses a swipe row only for more than one column, and offers Previous and Next', () => {
    const { container } = show(
      answer([text('t1', 'One words'), text('t2', 'Two words')], {
        main: [
          section('a', {
            preset: 'halves',
            onPhones: 'swipe',
            columns: [{ modules: ['t1'] }, { modules: ['t2'] }],
          }),
        ],
      }),
    );
    expect(container.querySelector('.pl-swipe-row')?.getAttribute('tabindex')).toBe('0');
    expect(screen.getByRole('button', { name: 'Previous' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Next' })).toBeTruthy();
  });

  it('marks what shows on desktop or phone only', () => {
    const { container } = show(
      answer([text('t1', 'Wide words')], {
        main: [section('a', { showOn: 'desktop', columns: [{ modules: ['t1'] }] })],
      }),
    );
    expect(container.querySelector('.pl-section')?.className).toContain('pl-show-desktop');
  });
});

describe('a slot of another page', () => {
  it('carries its own sections into the built content and keeps a moved row first', () => {
    const body = slotBody(
      {
        kind: 'ok',
        body: {
          kind: 'page',
          page: {
            slots: [{ key: 'after-list', modules: [text('t1', 'Slot words')] }],
            layout: { 'after-list': [section('a', { columns: [{ modules: ['t1'] }] })], other: [] },
          },
        },
      }.body,
      'after-list',
      [],
    );
    if (body.kind !== 'ok') throw new Error('expected a page');
    expect(pageLayoutOf(body.body)?.map((s) => s.id)).toEqual(['a']);
    expect(placedModules(body.body)?.map((m) => m.id)).toEqual(['t1']);
  });
});

describe('an information page with a layout', () => {
  const body = {
    kind: 'page',
    page: {
      versionNo: 3,
      publishedAt: '2026-12-01T00:00:00Z',
      slots: [
        { key: 'body', modules: [text('t1', 'About words'), text('t2', 'More words')] },
        {
          key: 'faq',
          modules: [
            {
              id: 'f1',
              module: 'faq',
              config: { items: [{ question: 'Q?', answer: [{ text: 'A.' }] }] },
            },
          ],
        },
      ],
      layout: {
        body: [
          section('a', { preset: 'halves', columns: [{ modules: ['t1'] }, { modules: ['t2'] }] }),
        ],
        faq: [section('b', { title: 'Questions', columns: [{ modules: ['f1'] }] })],
      },
    },
  };
  it('reads the layout and the questions placement', () => {
    const content = infoPageOf(body);
    expect(content?.layout?.map((s) => s.id)).toEqual(['a', 'b']);
    expect(content?.faqId).toBe('f1');
  });
  it('draws the sections in their columns', async () => {
    const content = infoPageOf(body)!;
    const ui = await InfoPage({ name: 'About', content, legal: false, showHelp: false });
    const { container } = render(
      <NextIntlClientProvider locale="en" messages={messages}>
        {ui}
      </NextIntlClientProvider>,
    );
    expect(container.querySelectorAll('.pl-section')).toHaveLength(2);
    expect(screen.getByText('About words')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'Questions' })).toBeTruthy();
    expect(screen.getByText('Q?')).toBeTruthy();
  });
});

describe('section backgrounds keep their contrast', () => {
  // The two coloured backgrounds are palette colours with their own text colour (globals.css
  // `.pl-bg-tint`, `.pl-bg-brand`); WCAG AA asks 4.5:1 for body text.
  const css = readFileSync(join(process.cwd(), 'app/globals.css'), 'utf8');
  const hex = (name: string): [number, number, number] => {
    const m = new RegExp(`--${name}:\\s*#([0-9a-f]{3,6})\\b`, 'iu').exec(css);
    if (m === null) throw new Error(`no --${name}`);
    const full = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join('') : m[1]!;
    const n = parseInt(full, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const mix = (a: [number, number, number], b: [number, number, number], aShare: number) =>
    a.map((v, i) => v * aShare + b[i]! * (1 - aShare)) as [number, number, number];
  const luminance = ([r, g, b]: [number, number, number]) => {
    const f = (v: number) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const contrast = (x: [number, number, number], y: [number, number, number]) => {
    const [hi, lo] = [luminance(x), luminance(y)].sort((p, q) => q - p) as [number, number];
    return (hi + 0.05) / (lo + 0.05);
  };
  it('tint (ink on soft mist) and brand (white on teal) pass 4.5:1', () => {
    const tint = mix(hex('sf-mist'), hex('sf-white'), 0.45);
    expect(contrast(hex('sf-ink'), tint)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(hex('sf-white'), hex('sf-teal'))).toBeGreaterThanOrEqual(4.5);
  });
  it('the css still sets those two pairs', () => {
    expect(css).toMatch(/\.pl-bg-tint\s*\{[^}]*var\(--sf-mist-soft\)[^}]*var\(--sf-ink\)/u);
    expect(css).toMatch(/\.pl-bg-brand\s*\{[^}]*var\(--sf-teal\)[^}]*var\(--sf-white\)/u);
  });
});

describe('the empty-search shelf', () => {
  it('is titled Popular right now unless the admin gave a title', () => {
    const shelf = (config: Record<string, unknown>) =>
      homeFrom(
        {
          page: answer([{ id: 'p1', module: 'product-shelf', config }], null),
          tree,
          shelves: new Map([
            [
              'search/bestsellers?limit=12',
              {
                kind: 'ok',
                body: { items: [{ offerId: 'o1', productId: 'p', name: 'Dates' }] },
              },
            ],
          ]),
        },
        null,
        null,
        undefined,
        { bestsellersTitle: 'Popular right now' },
      ).sections;
    const titles = (sections: ReturnType<typeof shelf>) =>
      sections.map((s) => (s.kind === 'products' || s.kind === 'failed' ? s.title : undefined));
    expect(titles(shelf({ source: { kind: 'bestsellers' }, limit: 12 }))).toContain(
      'Popular right now',
    );
    expect(titles(shelf({ source: { kind: 'bestsellers' }, limit: 12, title: 'Mine' }))).toContain(
      'Mine',
    );
  });
});
