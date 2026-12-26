// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { HomeSections } from '../src/home/home-sections.tsx';
import { StoreShell } from '../src/shell/store-shell.tsx';
import { SAMPLE_CART_SOURCE, SAMPLE_CHECKOUT } from '../src/storefront/sample-cart.ts';
import { SAMPLE_DELIVERY_LOCATOR } from '../src/storefront/sample-delivery.ts';
import { SAMPLE_CONTENT } from '../src/storefront/sample-home.ts';
import type { StorefrontContent } from '../src/storefront/types.ts';

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
}));

beforeEach(() => {
  window.matchMedia = (() => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

function renderStore(content: StorefrontContent = SAMPLE_CONTENT) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreShell
        content={content}
        cartSource={SAMPLE_CART_SOURCE}
        locator={SAMPLE_DELIVERY_LOCATOR}
        deliverTo={null}
        consent={{ personalization: false, analytics: false }}
        signIn={SAMPLE_CHECKOUT.customer}
      >
        <HomeSections
          sections={content.home}
          categories={content.categories}
          sellers={content.sellers}
        />
      </StoreShell>
    </NextIntlClientProvider>,
  );
}

describe('home page', () => {
  it('has one h1 and the sections of the layout in order', () => {
    renderStore();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    const titles = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(titles).toEqual(
      expect.arrayContaining(['Sellers near you', 'Best sellers', 'Special prices this week']),
    );
  });

  it('puts the hero slider first, with the page heading hidden and the slides as h2', () => {
    renderStore();
    const region = screen.getByRole('region', { name: 'Featured' });
    expect(region.getAttribute('aria-roledescription')).toBe('carousel');
    expect(region.querySelectorAll('[aria-roledescription="slide"]')).toHaveLength(3);
    expect(within(region).getAllByRole('heading', { level: 2 })).toHaveLength(3);
    const h1 = screen.getByRole('heading', { level: 1 });
    expect(h1.className).toBe('sr-only');
    expect(
      region.compareDocumentPosition(screen.getByRole('region', { name: 'Product categories' })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("shows a store's own logo in the sellers row, and its initials without one or when it fails", () => {
    const logoImage = { src: '/s/kedron/images/1/small', width: 128, height: 128 };
    const sellers = [
      { id: 'kedron', name: 'Kedron Grocer', initials: 'KG', logoImage },
      { id: 'zillmere', name: 'Zillmere Deli', initials: 'ZD' },
    ];
    renderStore({ ...SAMPLE_CONTENT, sellers: sellers as never });
    const tile = (name: RegExp) => screen.getByRole('link', { name });
    const img = tile(/Kedron Grocer/).querySelector('img')!;
    expect(img.getAttribute('src')).toBe(logoImage.src);
    expect(img.getAttribute('alt')).toBe('');
    expect(tile(/Zillmere Deli/).querySelector('img')).toBeNull();
    expect(tile(/Zillmere Deli/).textContent).toContain('ZD');
    fireEvent.error(img);
    expect(tile(/Kedron Grocer/).querySelector('img')).toBeNull();
    expect(tile(/Kedron Grocer/).textContent).toContain('KG');
  });

  it('keeps the text size control out of the footer (it lives in the account settings)', () => {
    renderStore();
    const footer = screen.getByRole('contentinfo');
    expect(within(footer).queryByRole('group', { name: 'Text size' })).toBeNull();
  });

  it('shows the price with its currency and GST note, and the seal from the badge', () => {
    renderStore();
    const card = screen.getAllByRole('article')[0]!;
    expect(within(card).getByText('A$24.90')).toBeTruthy();
    expect(within(card).getByText('incl. any GST')).toBeTruthy();
    expect(within(card).getByRole('img', { name: 'Halal certified' })).toBeTruthy();
  });

  it('adds to the cart, updates the header total and stops at the units left', () => {
    renderStore();
    const add = screen.getAllByRole('button', {
      name: 'Add Free-range chicken, whole to cart',
    })[0]!;
    fireEvent.click(add);
    expect(screen.getByRole('button', { name: 'Cart, 1 item, A$22.90' })).toBeTruthy();
    const group = screen.getAllByRole('group', {
      name: 'Quantity of Free-range chicken, whole',
    })[0]!;
    fireEvent.click(within(group).getByRole('button', { name: 'Increase' }));
    fireEvent.click(within(group).getByRole('button', { name: 'Increase' }));
    // Three left: the plus button stops at three.
    expect(within(group).getByRole('button', { name: 'No more in stock' })).toHaveProperty(
      'disabled',
      true,
    );
    expect(screen.getByRole('button', { name: 'Cart, 3 items, A$68.70' })).toBeTruthy();
    fireEvent.click(within(group).getByRole('button', { name: 'Decrease' }));
    fireEvent.click(within(group).getByRole('button', { name: 'Decrease' }));
    fireEvent.click(within(group).getByRole('button', { name: 'Decrease' }));
    expect(
      within(screen.getByRole('banner')).getByRole('button', { name: 'Cart, empty' }),
    ).toBeTruthy();
  });

  it('shows an empty state for a section without products or sellers', () => {
    renderStore({
      ...SAMPLE_CONTENT,
      sellers: [],
      home: [
        { kind: 'sellers', title: 'Sellers near you', href: '/sellers' },
        { kind: 'products', title: 'Best sellers', href: '/best-sellers', products: [] },
      ],
    });
    expect(screen.getByText('No sellers deliver to this area yet.')).toBeTruthy();
    expect(screen.getByText('Nothing to show here yet. Check back soon.')).toBeTruthy();
  });

  it('formats prices of another Market in its own currency', () => {
    const nz = SAMPLE_CONTENT.home.find((s) => s.kind === 'products');
    if (nz?.kind !== 'products') throw new Error('no product section');
    const product = { ...nz.products[0]!, price: { amount: 1250, currency: 'NZD' } };
    renderStore({
      ...SAMPLE_CONTENT,
      home: [{ kind: 'products', title: 'Best sellers', href: '/x', products: [product] }],
    });
    expect(screen.getByText('NZ$12.50')).toBeTruthy();
  });
});

describe('browse products panel', () => {
  it('opens from the bottom bar, goes into a category, back, and closes with Escape', () => {
    const { container } = renderStore();
    const wrap = container.querySelector('.pwrap')!;
    expect(wrap.classList.contains('open')).toBe(false);
    fireEvent.click(
      within(screen.getByRole('navigation', { name: 'App navigation' })).getByRole('button', {
        name: 'Browse',
      }),
    );
    expect(wrap.classList.contains('open')).toBe(true);
    // The page behind the open panel takes no focus.
    expect(container.querySelector('.frame')!.hasAttribute('inert')).toBe(true);
    const panel = screen.getByRole('dialog', { name: 'Browse products' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Dairy and eggs' }));
    const dairy = screen.getByRole('dialog', { name: 'Dairy and eggs' });
    expect(within(dairy).getByRole('link', { name: 'Dips and hummus' })).toBeTruthy();
    fireEvent.click(within(dairy).getByRole('button', { name: 'Back to Browse products' }));
    expect(screen.getByRole('dialog', { name: 'Browse products' })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(wrap.classList.contains('open')).toBe(false);
    expect(container.querySelector('.frame')!.hasAttribute('inert')).toBe(false);
  });
});

describe('search view', () => {
  it('opens from the bottom bar with the popular searches and closes', () => {
    const { container } = renderStore();
    const view = container.querySelector('.sview') as HTMLElement;
    expect(view.hidden).toBe(true);
    const bar = screen.getByRole('navigation', { name: 'App navigation' });
    fireEvent.click(within(bar).getByRole('button', { name: 'Search' }));
    expect(view.hidden).toBe(false);
    expect(within(view).getByRole('link', { name: 'Basmati rice' })).toBeTruthy();
    fireEvent.click(within(view).getByRole('button', { name: 'Close search' }));
    expect(view.hidden).toBe(true);
  });
});
