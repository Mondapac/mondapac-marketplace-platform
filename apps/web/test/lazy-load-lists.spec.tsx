// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { BrandPage } from '../src/brands/brand-page.tsx';
import type { ListingSettings } from '../src/catalog/listing-settings.ts';
import { loadMoreProducts } from '../src/catalog/load-more.ts';
import { SellerPage } from '../src/seller/seller-page.tsx';
import { StoreProvider } from '../src/shell/store-context.tsx';
import type { ShelfCard, SellerShop, StoreProducts } from '../src/storefront/types.ts';

// Storefront lazy load, phase 4: the brand page's full list and a store's Products tab load more
// by the Market's setting, like a category; "numbered" keeps the pages they always had.

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../src/catalog/load-more.ts', () => ({ loadMoreProducts: vi.fn() }));
const loadMore = vi.mocked(loadMoreProducts);

beforeEach(() => {
  loadMore.mockReset();
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const card = (n: number): ShelfCard => ({
  id: `item-${n}`,
  name: `Item ${n}`,
  category: 'pantry',
  sellerName: 'Seller',
  certifications: [],
  price: { amount: 1000 + n, currency: 'AUD' },
});
const cards = (from: number, count = 12) => Array.from({ length: count }, (_, i) => card(from + i));

const settings = (over: Partial<ListingSettings> = {}): ListingSettings => ({
  style: 'load-more',
  pageSize: 12,
  autoLoads: 3,
  maxProducts: 96,
  ...over,
});

const products = (hasMore = true): StoreProducts => ({
  kind: 'ok',
  items: cards(1),
  page: 1,
  hasMore,
});

const wrap = (ui: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider>{ui}</StoreProvider>
    </NextIntlClientProvider>,
  );

const brand = (all: boolean) =>
  ({
    brand: { slug: 'acme', name: 'Acme', productCount: 40 },
    products: products(),
    all,
  }) as const;

describe('the brand page full list', () => {
  it('loads more of the brand with a Load more button', async () => {
    loadMore.mockResolvedValue({ items: cards(13), page: 2, pageSize: 12, hasMore: false });
    wrap(<BrandPage page={brand(true)} listing={{ settings: settings(), through: 1 }} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));

    await waitFor(() => expect(screen.getByText('Item 13')).toBeTruthy());
    expect(loadMore).toHaveBeenCalledWith(
      expect.objectContaining({ scope: { brand: 'acme' }, page: 2, pageSize: 12 }),
    );
    expect(document.querySelectorAll('.shop-grid > *')).toHaveLength(24);
  });

  it('keeps numbered pages when the setting says so', () => {
    wrap(
      <BrandPage
        page={brand(true)}
        listing={{ settings: settings({ style: 'numbered' }), through: 1 }}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Next page' })).toBeTruthy();
  });

  it('never loads more under the short list on the brand page', () => {
    wrap(<BrandPage page={brand(false)} listing={{ settings: settings(), through: 1 }} />);
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
    expect(screen.getByRole('link', { name: /See all 40/ })).toBeTruthy();
  });
});

describe('a store Products tab', () => {
  const shop = (list: StoreProducts): SellerShop => ({
    id: 'kedron-halal',
    sellerId: '01990000-0000-7000-8000-000000005001',
    name: 'Kedron Halal Meats',
    location: 'Greater Brisbane',
    sellingSince: 2026,
    storeProducts: list,
  });

  it('loads more of the store, its cards still opening on its own offers', async () => {
    loadMore.mockResolvedValue({ items: cards(13), page: 2, pageSize: 12, hasMore: false });
    wrap(
      <SellerPage
        shop={shop(products())}
        ratingsShown={false}
        listing={{ settings: settings(), through: 1 }}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));

    // The wait looks for the text: a by-role query names every link of the page, too slow to repeat.
    await screen.findByText('Item 13');
    expect(screen.getByRole('link', { name: 'Item 13' })).toBeTruthy();
    expect(loadMore).toHaveBeenCalledWith(
      expect.objectContaining({ scope: { store: 'kedron-halal' }, page: 2 }),
    );
    expect(screen.getByRole('link', { name: 'Item 1' }).getAttribute('href')).toContain(
      '?s=01990000-0000-7000-8000-000000005001',
    );
  });

  it('shows its numbered pager when no setting is given (a test, an old page)', () => {
    wrap(<SellerPage shop={shop(products())} ratingsShown={false} />);
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
    expect(screen.getByRole('navigation', { name: 'Product pages' })).toBeTruthy();
  });
});
