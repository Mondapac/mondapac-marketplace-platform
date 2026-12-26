// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { ShowcaseSection, sharedEnd } from '../src/home/showcase-section.tsx';
import { StoreProvider } from '../src/shell/store-context.tsx';
import type { ShowcaseCard, ShowcaseView } from '../src/storefront/types.ts';

const refresh = vi.fn();
const router = { push: () => undefined, replace: () => undefined, refresh };
vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => router,
}));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-28T09:00:00Z'));
});
afterEach(() => {
  cleanup();
  refresh.mockReset();
  vi.useRealTimers();
});

const card = (n: number, over: Partial<ShowcaseCard> = {}): ShowcaseCard => ({
  id: `p${n}`,
  name: `Product ${n}`,
  sellerName: 'Green Acre',
  category: 'meat',
  certifications: [],
  price: { amount: 1890, currency: 'AUD' },
  ...over,
});
const view = (over: Partial<ShowcaseView> = {}): ShowcaseView => ({
  id: 'v1',
  content: 'product',
  layout: 'carousel',
  title: 'Deals on groceries',
  rows: 1,
  colour: { preset: 'plain' },
  compact: false,
  devices: 'all',
  card: { discountBadge: true, timeLeft: true, rating: true, addToCart: true },
  items: [card(1), card(2)],
  tiles: [],
  ...over,
});
function show(v: ShowcaseView) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider live={false}>
        <ShowcaseSection view={v} />
      </StoreProvider>
    </NextIntlClientProvider>,
  );
}

describe('showcase section', () => {
  it('names the section by its heading and links Show all', () => {
    show(view({ href: '/offers', subtitle: 'This week only' }));
    expect(screen.getByRole('heading', { level: 2, name: 'Deals on groceries' })).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Show all: Deals on groceries' }).getAttribute('href'),
    ).toBe('/offers');
    expect(screen.getByText('This week only')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Deals on groceries' })).toBeTruthy();
  });

  it('draws a carousel as a named group of products', () => {
    show(view());
    const group = screen.getByRole('group', { name: 'Deals on groceries' });
    expect(within(group).getAllByRole('article')).toHaveLength(2);
  });

  it('draws a ranked list as a real ordered list with the rank of each place', () => {
    const { container } = show(
      view({
        layout: 'ranked-list',
        items: [card(1, { rank: 1 }), card(2, { rank: 2 })],
      }),
    );
    const list = screen.getByRole('list');
    expect(list.tagName).toBe('OL');
    expect(container.querySelectorAll('.sc-n')).toHaveLength(2);
    expect(container.querySelector('.sc-n')?.getAttribute('aria-hidden')).toBe('true');
    // Price with "incl. any GST" stays in the ranked list.
    expect(container.querySelector('.gst')?.textContent).toBe('incl. any GST');
  });

  it('draws a plain list, not numbered, when no place is a rank (fallback)', () => {
    show(view({ layout: 'ranked-list' }));
    expect(screen.getByRole('list').tagName).toBe('UL');
  });

  it('says the end date more than a day ahead and counts down in the last day', () => {
    const endsAt = '2026-12-29T09:00:01Z';
    const { container } = show(
      view({ items: [card(1, { specialEndsAt: endsAt, onSpecial: true })] }),
    );
    act(() => undefined);
    expect(container.querySelector('.sc-time')?.textContent).toMatch(/^Ends 29 Dec/u);
    cleanup();
    const near = '2026-12-28T11:32:00Z';
    const second = show(view({ items: [card(1, { specialEndsAt: near, onSpecial: true })] }));
    act(() => undefined);
    expect(second.container.querySelector('.sc-time [aria-hidden]')?.textContent).toBe(
      '2h 32m left',
    );
  });

  it('shows no time when the card switch is off', () => {
    const { container } = show(
      view({
        card: { discountBadge: true, timeLeft: false, rating: true, addToCart: true },
        items: [card(1, { specialEndsAt: '2026-12-28T11:32:00Z', onSpecial: true })],
      }),
    );
    expect(container.querySelector('.sc-time')).toBeNull();
  });

  it('leaves the timer and asks for fresh prices when the special ends', () => {
    const { container } = show(
      view({ items: [card(1, { specialEndsAt: '2026-12-28T09:00:30Z', onSpecial: true })] }),
    );
    act(() => undefined);
    expect(container.querySelector('.sc-time')?.textContent).toContain('left');
    act(() => {
      vi.advanceTimersByTime(31_000);
    });
    expect(container.querySelector('.sc-time')?.textContent).toBe('');
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('shows the percent off only when the card carries a regular price, and the switch is on', () => {
    const items = [
      card(1, {
        price: { amount: 1890, currency: 'AUD' },
        wasPrice: { amount: 2400, currency: 'AUD' },
        onSpecial: true,
      }),
      card(2, { onSpecial: true }),
    ];
    const { container } = show(view({ items }));
    const badges = [...container.querySelectorAll('.badge')].map((b) => b.textContent);
    expect(badges).toEqual(['21% off', 'Special price']);
    cleanup();
    const off = show(
      view({
        items,
        card: { discountBadge: false, timeLeft: true, rating: true, addToCart: true },
      }),
    );
    expect(off.container.querySelectorAll('.badge')).toHaveLength(0);
  });

  it('hides the add button and the rating as the switches say', () => {
    const items = [card(1, { rating: { average: 4.7, count: 38 } })];
    show(view({ items }));
    expect(screen.getByRole('button', { name: 'Add Product 1 to cart' })).toBeTruthy();
    expect(screen.getByText('4.7 (38)')).toBeTruthy();
    cleanup();
    show(
      view({
        items,
        card: { discountBadge: true, timeLeft: true, rating: false, addToCart: false },
      }),
    );
    expect(screen.queryByRole('button', { name: 'Add Product 1 to cart' })).toBeNull();
    expect(screen.queryByText('4.7 (38)')).toBeNull();
  });

  it('puts one shared time on a deal band only when every special ends together', () => {
    const same = '2026-12-28T11:32:00Z';
    expect(sharedEnd([card(1, { specialEndsAt: same }), card(2, { specialEndsAt: same })])).toBe(
      same,
    );
    expect(
      sharedEnd([
        card(1, { specialEndsAt: same }),
        card(2, { specialEndsAt: '2026-12-28T12:00:00Z' }),
      ]),
    ).toBeUndefined();
    expect(sharedEnd([card(1, { specialEndsAt: same }), card(2)])).toBeUndefined();
    const { container } = show(
      view({
        layout: 'deal-band',
        colour: { preset: 'deal' },
        items: [
          card(1, { specialEndsAt: same, onSpecial: true }),
          card(2, { specialEndsAt: same, onSpecial: true }),
        ],
      }),
    );
    act(() => undefined);
    expect(container.querySelectorAll('.sc-time')).toHaveLength(1);
  });

  it('sets a checked custom colour as variables, and marks where the showcase shows', () => {
    const { container } = show(
      view({
        colour: { preset: 'custom', background: '#5B2A86', text: '#FFFFFF' },
        devices: 'desktop',
      }),
    );
    const section = container.querySelector('section') as HTMLElement;
    expect(section.style.getPropertyValue('--sc-bg')).toBe('#5B2A86');
    expect(section.className).toContain('sc-only-desktop');
  });

  it('counts on the server clock, not the device clock', () => {
    // The device clock says 09:00; the server said 10:30 when the page was drawn.
    const serverNow = Date.parse('2026-12-28T10:30:00Z');
    const card1 = card(1, { specialEndsAt: '2026-12-28T12:00:00Z', onSpecial: true });
    const { container } = show(
      view({
        items: [card1],
        card: { discountBadge: true, timeLeft: true, rating: true, addToCart: true, serverNow },
      }),
    );
    act(() => undefined);
    expect(container.querySelector('.sc-time [aria-hidden]')?.textContent).toBe('1h 30m left');
  });

  it('writes the end date in the Market zone', () => {
    const { container } = show(
      view({
        items: [card(1, { specialEndsAt: '2026-12-30T23:30:00Z', onSpecial: true })],
        card: {
          discountBadge: true,
          timeLeft: true,
          rating: true,
          addToCart: true,
          timeZone: 'Australia/Brisbane',
        },
      }),
    );
    act(() => undefined);
    expect(container.querySelector('.sc-time [aria-hidden]')?.textContent).toBe('Ends 31 Dec');
  });

  it('writes the automatic title from the site texts, and the admin title as written', () => {
    show(view({ title: 'Special prices', titleKey: 'specials' }));
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(messages.browse.specials);
    cleanup();
    show(view({ title: 'Weekend deals' }));
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Weekend deals');
  });

  it('keeps the focus on an arrow that has nothing more to show (aria-disabled, not disabled)', () => {
    const rect = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(1000);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
    show(view());
    const previous = screen.getByRole('button', { name: /Previous products/u });
    expect(previous.getAttribute('aria-disabled')).toBe('true');
    expect(previous.hasAttribute('disabled')).toBe(false);
    rect.mockRestore();
  });

  it('draws a brand Tile row as links with a logo or the monogram, and the name always', () => {
    show(
      view({
        content: 'brand',
        layout: 'tile-row',
        title: 'Shop by brand',
        items: [],
        tiles: [
          {
            id: 'b1',
            name: 'Saffron Co',
            href: '/brands/saffron-co',
            logo: { src: 'https://img.test/l.webp', width: 256, height: 256, alt: 'Saffron logo' },
          },
          { id: 'b2', name: 'Green Acre', href: '/brands/green-acre' },
        ],
      }),
    );
    const group = screen.getByRole('group', { name: 'Shop by brand' });
    const links = within(group).getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/brands/saffron-co',
      '/brands/green-acre',
    ]);
    expect(within(links[0]!).getByText('Saffron Co')).toBeTruthy();
    expect(screen.getByAltText('Saffron logo')).toBeTruthy();
    expect(within(links[1]!).getByText('GA')).toBeTruthy();
  });

  it('draws category tiles in a Tile row and in a Grid, with the built-in art when no picture', () => {
    const tiles = [
      { id: 'c1', name: 'Fresh meat', href: '/c/fresh-meat', code: 'fresh-meat' },
      { id: 'c2', name: 'Bakery', href: '/c/bakery', code: 'bakery', imageUrl: '/x/bakery.webp' },
    ];
    const { container, unmount } = show(
      view({ content: 'category', layout: 'tile-row', items: [], tiles }),
    );
    expect(container.querySelector('.sc-row-tiles')).not.toBeNull();
    expect(container.querySelector('img[src="/x/bakery.webp"]')).not.toBeNull();
    unmount();
    const grid = show(view({ content: 'category', layout: 'grid', rows: 2, items: [], tiles }));
    expect(grid.container.querySelector('ul.sc-grid.sc-tiles.sc-rows-2')).not.toBeNull();
    expect(screen.getByRole('link', { name: /Fresh meat/u }).getAttribute('href')).toBe(
      '/c/fresh-meat',
    );
  });

  it('writes the automatic titles of brand and category showcases from the site texts', () => {
    show(
      view({
        content: 'brand',
        layout: 'tile-row',
        titleKey: 'brands',
        title: 'x',
        items: [],
        tiles: [{ id: 'b', name: 'A', href: '/brands/a' }],
      }),
    );
    expect(screen.getByRole('heading', { name: 'Shop by brand' })).toBeTruthy();
  });
});
