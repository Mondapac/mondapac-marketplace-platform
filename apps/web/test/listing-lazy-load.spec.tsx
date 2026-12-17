// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import {
  FALLBACK_LISTING_SETTINGS,
  isListingPageSize,
  listingSettingsOf,
  maxThroughOf,
  type ListingSettings,
} from '../src/catalog/listing-settings.ts';
import { NO_FILTERS, throughOf, type ListingState } from '../src/catalog/listing-state.ts';
import { loadMoreProducts } from '../src/catalog/load-more.ts';
import { ProductResults } from '../src/catalog/results.tsx';
import { StoreProvider } from '../src/shell/store-context.tsx';
import type { ProductPage } from '../src/storefront/catalog.ts';
import type { ShelfCard } from '../src/storefront/types.ts';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../src/catalog/load-more.ts', () => ({ loadMoreProducts: vi.fn() }));
const loadMore = vi.mocked(loadMoreProducts);

const START: ListingState = { filters: NO_FILTERS, sort: 'recommended', page: 1 };
const SIZE = 12;

const card = (n: number): ShelfCard => ({
  id: `item-${n}`,
  name: `Item ${n}`,
  category: 'pantry',
  sellerName: 'Seller',
  certifications: [],
  price: { amount: 1000 + n * 100, currency: 'AUD' },
});
const cards = (from: number, count = SIZE) =>
  Array.from({ length: count }, (_, i) => card(from + i));
const page = (from: number, over: Partial<ProductPage> = {}): ProductPage => ({
  items: cards(from),
  page: 1,
  pageSize: SIZE,
  hasMore: true,
  total: 100,
  ...over,
});

const settings = (over: Partial<ListingSettings> = {}): ListingSettings => ({
  style: 'auto',
  pageSize: SIZE,
  autoLoads: 2,
  maxProducts: 96,
  ...over,
});

const show = (config: ListingSettings, total = 100) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider>
        <ProductResults
          result={page(1, { total })}
          hrefFor={(n) => `/c/pantry?page=${n}`}
          empty={<p>empty</p>}
          loadMore={{
            scope: { category: 'pantry' },
            state: START,
            path: '/c/pantry',
            through: 1,
            settings: config,
          }}
        />
      </StoreProvider>
    </NextIntlClientProvider>,
  );

/** An IntersectionObserver the test fires by hand. */
let observers: { fire: () => void; live: boolean }[] = [];
beforeEach(() => {
  loadMore.mockReset();
  observers = [];
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      private readonly record: { fire: () => void; live: boolean };
      constructor(
        callback: (
          entries: { isIntersecting: boolean; boundingClientRect: { top: number } }[],
        ) => void,
      ) {
        this.record = {
          fire: () => callback([{ isIntersecting: true, boundingClientRect: { top: 0 } }]),
          live: true,
        };
        observers.push(this.record);
      }
      observe() {}
      disconnect() {
        this.record.live = false;
      }
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const fireLive = () =>
  act(() => {
    observers.filter((o) => o.live).forEach((o) => o.fire());
    return Promise.resolve();
  });

describe('listing settings', () => {
  it('reads a good answer and falls back, field by field, on a bad one', () => {
    expect(
      listingSettingsOf({ style: 'auto', pageSize: 36, autoLoads: 0, maxProducts: 480 }),
    ).toEqual({ style: 'auto', pageSize: 36, autoLoads: 0, maxProducts: 480 });
    expect(
      listingSettingsOf({ style: 'infinite', pageSize: 25, autoLoads: 11, maxProducts: 7 }),
    ).toEqual(FALLBACK_LISTING_SETTINGS);
    expect(listingSettingsOf(null)).toEqual(FALLBACK_LISTING_SETTINGS);
    expect(FALLBACK_LISTING_SETTINGS.style).toBe('numbered');
  });

  it('works out the last page a list may reach, and the sizes a request may ask for', () => {
    expect(maxThroughOf({ ...FALLBACK_LISTING_SETTINGS })).toBe(10);
    expect(maxThroughOf({ ...FALLBACK_LISTING_SETTINGS, pageSize: 60, maxProducts: 96 })).toBe(1);
    expect(isListingPageSize(48)).toBe(true);
    expect(isListingPageSize(50)).toBe(false);
  });

  it('ignores a through past the cap', () => {
    expect(throughOf({ through: '9' }, 1, 10)).toBe(9);
    expect(throughOf({ through: '11' }, 1, 10)).toBe(1);
    expect(throughOf({ through: '100' }, 1, 10)).toBe(1);
  });
});

describe('lazy load listing', () => {
  it('shows no load-more grid for numbered pages', () => {
    show(settings({ style: 'numbered' }));
    expect(document.querySelector('.lm-wrap')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it('loads the next batch by itself near the end, then offers the button after autoLoads', async () => {
    loadMore
      .mockResolvedValueOnce(page(13, { page: 2 }))
      .mockResolvedValueOnce(page(25, { page: 3 }));
    show(settings({ autoLoads: 2 }));
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
    await fireLive();
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(24));
    expect(loadMore).toHaveBeenLastCalledWith({
      scope: { category: 'pantry' },
      query: '',
      page: 2,
      pageSize: SIZE,
    });
    await fireLive();
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(36));
    // Two automatic loads are done: the button takes over and nothing loads by itself any more.
    expect(screen.getByRole('button', { name: 'Load more' })).toBeTruthy();
    await fireLive();
    expect(loadMore).toHaveBeenCalledTimes(2);
    expect(window.location.search).toBe('?through=3');
  });

  it('also loads after a jump past the end marker, which an observer does not report', async () => {
    loadMore.mockResolvedValueOnce(page(13, { page: 2 }));
    show(settings());
    const marker = document.querySelector('.lm-end-marker') as HTMLElement;
    marker.getBoundingClientRect = () => ({ top: -300 }) as DOMRect;
    fireEvent.scroll(window);
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(24));
  });

  it('stops after a failure, says so and retries by the button', async () => {
    loadMore.mockResolvedValueOnce(null).mockResolvedValueOnce(page(13, { page: 2 }));
    show(settings());
    await fireLive();
    expect((await screen.findByRole('alert')).textContent).toContain('could not load more');
    await fireLive();
    expect(loadMore).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(24));
  });

  it('never shows the button when autoLoads is 0, up to the cap, then a Next page link', async () => {
    // maxProducts 24 with 12 per load: the cap is page 2.
    loadMore.mockResolvedValueOnce(page(13, { page: 2 }));
    show(settings({ autoLoads: 0, maxProducts: 24 }));
    await fireLive();
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(24));
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Next page' }).getAttribute('href')).toBe(
      '/c/pantry?page=3',
    );
  });

  it('says it has shown everything at the end of the list', async () => {
    loadMore.mockResolvedValueOnce(
      page(13, { page: 2, hasMore: false, items: cards(13, 4), total: 16 }),
    );
    show(settings({ style: 'load-more' }), 16);
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    await screen.findByRole('button', { name: 'Back to top' });
    expect(document.querySelector('.lm-end')?.textContent).toContain("You've seen all 16 products");
    expect(screen.getByRole('button', { name: 'Back to top' })).toBeTruthy();
  });

  it('keeps the last opened card in the history entry and scrolls back to it', () => {
    window.history.replaceState(null, '', '/c/pantry?through=1');
    show(settings({ style: 'load-more' }));
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const links = document.querySelectorAll<HTMLElement>('.grid > * a');
    fireEvent.click(links[5] as HTMLElement);
    expect((window.history.state as { lm: { index: number } }).lm.index).toBe(5);
    cleanup();
    show(settings({ style: 'load-more' }));
    expect(scroll).toHaveBeenCalled();
  });
});
