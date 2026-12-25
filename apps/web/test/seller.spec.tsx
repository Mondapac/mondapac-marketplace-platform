// @vitest-environment jsdom
import { firstSentence } from '../src/seller/seller-head.tsx';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { openingOf, openingsOf } from './fixtures/store-hours.ts';
import { storeHoursAnswerOf } from '../src/store-hours/store-hours.ts';
import { heat } from '../src/seller/rings.tsx';
import { SellerPage } from '../src/seller/seller-page.tsx';
import { StoreProvider } from '../src/shell/store-context.tsx';
import { SELLER_RATINGS_SHOWN } from '../src/storefront/features.ts';
import { loadSeller } from '../src/storefront/source.ts';
import { storeOfferLinesOf } from '../src/storefront/store-offers.ts';
import type { CompleteSellerShop, SellerShop } from '../src/storefront/types.ts';

// The store read asks in the request's language.
vi.mock('next-intl/server', () => ({ getLocale: () => Promise.resolve('en') }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** A sample seller (no API is configured in tests, so every part is known). */
async function seller(slug: string): Promise<CompleteSellerShop> {
  const found = await loadSeller(slug);
  if (!found) throw new Error(`no sample seller ${slug}`);
  return found as CompleteSellerShop;
}

async function renderPage(slug = 'kedron', ratingsShown = false) {
  const shop = await seller(slug);
  return render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider>
        <SellerPage shop={shop} ratingsShown={ratingsShown} />
      </StoreProvider>
    </NextIntlClientProvider>,
  );
}

const count = () => document.querySelector('.shop-count')?.textContent;

const cardNames = () =>
  screen.queryAllByRole('heading', { level: 3 }).map((h) => h.textContent ?? '');

describe('seller sample source', () => {
  it('gives the seller its own products, their categories and its certificate', async () => {
    const kedron = await seller('kedron');
    expect(kedron.products).toHaveLength(6);
    expect(kedron.products.every((p) => p.sellerName === 'Kedron Halal Butchers')).toBe(true);
    expect(kedron.categories.map((c) => c.code)).toEqual(['meat', 'poultry']);
    expect(kedron.certificates.map((c) => [c.type, c.name])).toEqual([['halal', 'Halal']]);
    expect(kedron.minimumOrder).toEqual({ amount: 4000, currency: 'AUD' });
  });

  it('has a new seller without ratings or products, and no unknown sellers', async () => {
    const coorparoo = await seller('coorparoo');
    expect(coorparoo.ratings).toBeUndefined();
    expect(coorparoo.products).toEqual([]);
    expect(coorparoo.logo).toBeUndefined();
    expect(await loadSeller('no-such-seller')).toBeUndefined();
  });
});

describe('ring colour', () => {
  it('runs from red at 50 or less to dark green at 100, interpolated between the stops', () => {
    expect(heat(20)).toBe('rgb(198, 40, 40)');
    expect(heat(50)).toBe('rgb(198, 40, 40)');
    expect(heat(78)).toBe('rgb(242, 194, 0)');
    expect(heat(84)).toBe('rgb(183, 187, 33)');
    expect(heat(100)).toBe('rgb(27, 94, 32)');
  });
});

describe('first About sentence', () => {
  it('keeps the first sentence, in Latin and Persian punctuation, or the whole text', () => {
    expect(firstSentence('Family butcher since 1990. We deliver daily.')).toBe(
      'Family butcher since 1990.',
    );
    expect(firstSentence('  Fresh   meat\n today  ')).toBe('Fresh meat today');
    expect(firstSentence('قصابی خانوادگی. هر روز تحویل')).toBe('قصابی خانوادگی.');
    expect(firstSentence('Price is 3.5 kg')).toBe('Price is 3.5 kg');
    expect(firstSentence(undefined)).toBe('');
  });
});

describe('seller page header', () => {
  it('has one h1, no breadcrumb, and the facts as chips', async () => {
    await renderPage();
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual([
      'Kedron Halal Butchers',
    ]);
    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull();
    expect(screen.getByText('Kedron, Brisbane')).toBeTruthy();
    expect(screen.getByText('Selling since 2025')).toBeTruthy();
    const chips = document.querySelector<HTMLElement>('.shop-chips')!;
    expect(
      within(chips)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['Halal certificate checked', 'A$40.00 minimum order']);
  });

  it('keeps the performance rings off when the switch is off', async () => {
    expect(SELLER_RATINGS_SHOWN).toBe(true);
    await renderPage();
    expect(screen.queryByRole('group', { name: 'Seller performance' })).toBeNull();
  });

  it('shows the three rings with their values in words when the feature is on', async () => {
    await renderPage('kedron', true);
    const rings = screen.getByRole('group', { name: 'Seller performance' });
    expect(
      within(rings)
        .getAllByRole('img')
        .map((r) => r.getAttribute('aria-label')),
    ).toEqual(['Satisfaction: 96 percent', 'Arrived OK: 98 percent', 'As described: 99 percent']);
    expect(within(rings).getByText('96%')).toBeTruthy();
  });

  it('marks a new seller and shows no rings for it', async () => {
    await renderPage('coorparoo', true);
    expect(screen.queryByRole('group', { name: 'Seller performance' })).toBeNull();
    expect(screen.getByText('New seller')).toBeTruthy();
    expect(screen.getByText('No minimum order')).toBeTruthy();
    expect(screen.queryByText(/certificate checked/)).toBeNull();
  });
});

describe('share menu', () => {
  it('is drawn on <body>, outside the page layout, so no card button can cover it', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    const menu = screen.getByRole('menu', { name: 'Share this shop' });
    expect(menu.parentElement).toBe(document.body);
  });

  it('opens on the pill, offers the channels with the /s/ link, and Esc returns focus', async () => {
    await renderPage();
    const pill = screen.getByRole('button', { name: 'Share' });
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(pill);
    const menu = screen.getByRole('menu', { name: 'Share this shop' });
    const items = within(menu).getAllByRole('menuitem');
    expect(items.map((i) => i.textContent)).toEqual([
      'Download QR code',
      'Copy link',
      'WhatsApp',
      'Email',
    ]);
    expect(document.activeElement).toBe(items[0]);
    expect(items[2]!.getAttribute('href')).toContain(
      encodeURIComponent('http://localhost:3000/s/kedron'),
    );
    expect(items[3]!.getAttribute('href')).toMatch(/^mailto:\?subject=Kedron/);
    fireEvent.keyDown(items[0]!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(items[3]);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(pill);
  });

  it('shows a QR code of the shop address with a caption and no address text', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    const menu = screen.getByRole('menu', { name: 'Share this shop' });
    const qr = within(menu).getByRole('img', {
      name: 'QR code of the Kedron Halal Butchers shop page',
    });
    expect(qr.querySelector('path')!.getAttribute('d')!.length).toBeGreaterThan(100);
    expect(within(menu).getByText('Scan to open this shop')).toBeTruthy();
    expect(within(menu).queryByText(/localhost:3000/)).toBeNull();
  });

  it('copies the link and says so', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Copy link' }));
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith('http://localhost:3000/s/kedron');
    expect(screen.getByRole('menuitem', { name: 'Link copied' })).toBeTruthy();
  });

  it('offers the share sheet as More options where the browser has one', async () => {
    const share = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, share });
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'More options' }));
    expect(share).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'http://localhost:3000/s/kedron' }),
    );
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('returns focus to the pill after a channel is chosen', async () => {
    await renderPage();
    const pill = screen.getByRole('button', { name: 'Share' });
    fireEvent.click(pill);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Email' }));
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(pill);
  });

  it('closes on an outside click', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    fireEvent.click(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('seller page tabs', () => {
  it('moves between Products, About and Certificates with the arrow keys', async () => {
    await renderPage();
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['Products (6)', 'About', 'Certificates']);
    expect(tabs.map((t) => t.tabIndex)).toEqual([0, -1, -1]);
    fireEvent.keyDown(tabs[0]!, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'About' }).getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'About' }));
    const panel = screen.getByRole('tabpanel', { name: 'About' });
    expect(within(panel).getByText('ABN checked by Mondapac')).toBeTruthy();
    expect(within(panel).getByText('Greater Brisbane')).toBeTruthy();
    expect(within(panel).getByText(/Seller contact details are not shown/)).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    const certs = screen.getByRole('tabpanel', { name: 'Certificates' });
    expect(within(certs).getByRole('heading', { name: 'Halal certificate' })).toBeTruthy();
    expect(within(certs).getByText('Reviewed by our team and valid now')).toBeTruthy();
    expect(within(certs).getByText(/The store holds a certificate of this type/)).toBeTruthy();
    // About the store, not its products, and no certificate detail (number, certifier, date).
    expect(within(certs).getByText(/about the store, not about every product/)).toBeTruthy();
    expect(within(certs).queryByRole('definition')).toBeNull();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(screen.getByRole('tabpanel', { name: 'Products (6)' })).toBeTruthy();
  });

  it('has an Offers tab only for a store with offers: its lines, then the products on offer', async () => {
    const shop = await seller('kedron');
    const line = storeOfferLinesOf({
      timeZone: 'Etc/UTC',
      storeOffers: [
        {
          store: 'kedron',
          storeName: 'Kedron Halal Butchers',
          kind: 'multi-buy',
          reward: { kind: 'fixed', amount: { amount: '1000', currency: 'AUD' } },
          cap: null,
          minSpend: null,
          buyQty: null,
          getQty: null,
          groupQty: 3,
          maxShareBps: null,
          limitedUnits: false,
          usesPerCustomer: null,
          timesPerOrder: 2,
          combinable: true,
          endsAt: null,
          productCount: 0,
          products: [],
        },
      ],
    });
    const items = shop.products.slice(0, 1).map((product) => ({ ...product, onSpecial: true }));
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <StoreProvider>
          <SellerPage
            shop={{ ...shop, offers: { lines: line, items, hasMore: true } }}
            ratingsShown={false}
          />
        </StoreProvider>
      </NextIntlClientProvider>,
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Offers' }));
    const panel = within(screen.getByRole('tabpanel', { name: 'Offers' }));
    expect(panel.getByRole('heading', { name: 'Any 3 for A$10' })).toBeTruthy();
    expect(panel.getByText('Any product from this store')).toBeTruthy();
    expect(panel.getByText('Up to 2 times per order')).toBeTruthy();
    // On its own page the store is not named in each line.
    expect(panel.queryByText('Store:', { exact: false })).toBeNull();
    expect(panel.getAllByRole('article')).toHaveLength(1);
    expect(
      panel.getByRole('link', { name: 'See all offers of this store' }).getAttribute('href'),
    ).toBe('/offers?store=kedron');
  });

  it('says that a seller has no certificates, and makes no claim about its products', async () => {
    await renderPage('paddington');
    fireEvent.click(screen.getByRole('tab', { name: 'Certificates' }));
    expect(screen.getByText('Paddington Bakehouse has no certificates to show.')).toBeTruthy();
    expect(screen.getByRole('tabpanel').textContent).not.toMatch(/halal/i);
  });
});

describe('seller products', () => {
  it('searches in the shop, and Clear search brings every product back', async () => {
    await renderPage();
    const search = screen.getByRole('searchbox', { name: 'Search in Kedron Halal Butchers' });
    fireEvent.change(search, { target: { value: 'LAMB' } });
    expect(count()).toBe('3 products');
    fireEvent.change(search, { target: { value: 'tofu' } });
    expect(count()).toBe('0 products');
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(count()).toBe('6 products');
    expect(document.activeElement).toBe(search);
  });

  it('filters by category chip and sorts by price', async () => {
    await renderPage();
    const chips = screen.getByRole('group', { name: 'Category' });
    expect(
      within(chips)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['All', 'Meat', 'Poultry']);
    fireEvent.click(within(chips).getByRole('button', { name: 'Poultry' }));
    expect(cardNames()).toEqual(['Free-range chicken, whole']);
    fireEvent.click(within(chips).getByRole('button', { name: 'Meat' }));
    fireEvent.change(screen.getByLabelText('Sort by'), { target: { value: 'price-low' } });
    const names = cardNames();
    expect(names[0]).toBe('Beef sausages, 8 pack');
    expect(names[names.length - 1]).toBe('Beef brisket, 1 kg');
  });

  it('shows eight cards, then eight more with Show more', async () => {
    await renderPage('sunnybank');
    expect(cardNames()).toHaveLength(8);
    fireEvent.click(screen.getByRole('button', { name: 'Show more (1)' }));
    expect(cardNames()).toHaveLength(9);
    expect(screen.queryByRole('button', { name: /Show more/ })).toBeNull();
  });

  it('has no category chips for a one-category seller, and an empty state with no products', async () => {
    await renderPage('paddington');
    expect(screen.queryByRole('group', { name: 'Category' })).toBeNull();
    cleanup();
    await renderPage('coorparoo');
    expect(screen.getByRole('heading', { name: 'No products yet' })).toBeTruthy();
    expect(screen.queryByRole('searchbox')).toBeNull();
  });
});

describe('opening hours', () => {
  const SELLER = '0198a2c4-7d1e-7b3a-9c55-2f6e8a1b4d90';
  const show = async (hours: SellerShop['hours']) => {
    const shop: SellerShop = { ...(await seller('kedron')), sellerId: SELLER, hours };
    return render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <StoreProvider>
          <SellerPage shop={shop} ratingsShown={false} />
        </StoreProvider>
      </NextIntlClientProvider>,
    );
  };

  it('says in the header whether the store is open, and lists its hours under About', async () => {
    vi.stubGlobal('fetch', () => new Promise(() => undefined));
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2027-01-05T02:00:01Z'));
    await show(storeHoursAnswerOf(openingsOf(openingOf(SELLER))));
    expect(screen.getByText('Open now until 7:00 pm').closest('header')).not.toBeNull();
    expect(screen.queryByRole('heading', { name: 'Opening hours' })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'About' }));
    const box = screen.getByRole('heading', { name: 'Opening hours' }).closest('section')!;
    expect(within(box).getAllByText('10:00 am to 7:00 pm')).toHaveLength(7);
    vi.restoreAllMocks();
  });

  it('asks for the hours itself when the server could not read them in time', async () => {
    const fetch = vi.fn(() => Promise.resolve(Response.json(openingsOf(openingOf(SELLER)))));
    vi.stubGlobal('fetch', fetch);
    await show('failed');
    expect(await screen.findByText('Open now until 7:00 pm')).toBeTruthy();
    expect(fetch).toHaveBeenCalledWith(`/api/store-hours?ids=${SELLER}`, expect.anything());
  });

  it('shows and asks nothing while the Market does not use store hours', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await show(undefined);
    fireEvent.click(screen.getByRole('tab', { name: 'About' }));
    expect(document.querySelector('.sh-now, .sh-box')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});
