// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { CartPage } from '../src/cart/cart-page.tsx';
import { CartDrawer } from '../src/cart/cart-drawer.tsx';
import { viewCart } from '../src/cart/cart.ts';
import { liveCartOf } from '../src/cart/live-cart.ts';
import { DeliverySection } from '../src/checkout/delivery-section.tsx';
import { SellerGroups } from '../src/checkout/seller-groups.tsx';
import { SellerBlock, SellerCards } from '../src/product/seller-card.tsx';
import { StoreProvider, useStore } from '../src/shell/store-context.tsx';
import { productDetailOf } from '../src/storefront/product-detail.ts';

// The seller's own logo beside its name on the product page, in the cart and in checkout; a seller
// without a logo keeps the store icon (owner decision 2026-12-31).

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

afterEach(cleanup);

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const LOGO = { id: uuid(99), width: 512, height: 512 };
const SRC = `/s/halal-corner/images/${LOGO.id}/small`;
const aud = (amount: string) => ({ amount, currency: 'AUD' });

const group = (n: number, extra: object) => ({
  sellerId: uuid(n),
  sellerName: `Store ${n}`,
  minimumOrder: { state: 'none', minimum: null },
  lines: [
    {
      lineId: uuid(n + 10),
      offerId: uuid(n + 20),
      variantId: uuid(n + 30),
      quantity: 1,
      state: 'buyable',
      unitPrice: aud('1000'),
      display: { productId: uuid(n + 40), productName: `Item ${n}` },
    },
  ],
  ...extra,
});
/** Two sellers: the first with a logo, the second with none. */
const live = liveCartOf(
  { groups: [group(1, { storeSlug: 'halal-corner', logo: LOGO }), group(2, { logo: null })] },
  null,
)!;

const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    <StoreProvider cartSource={live.source} initialCart={live.cart}>
      {node}
    </StoreProvider>
  </NextIntlClientProvider>
);
const tiles = (selector: string) => [...document.querySelectorAll(`${selector} .lg`)];
const isIcon = (tile: Element | undefined) =>
  tile?.querySelector('svg.lgv') !== null && tile?.querySelector('img') === null;

describe("the seller's logo", () => {
  it('stands in the cart, and the store icon for a seller without one', () => {
    render(wrap(<CartPage />));
    const [first, second] = tiles('.cgh');
    expect(first?.querySelector('img')?.getAttribute('src')).toBe(SRC);
    expect(isIcon(second)).toBe(true);
  });

  it('stands in the order summary of checkout, and falls back when it does not load', () => {
    const view = viewCart(live.cart, live.source)!;
    render(wrap(<SellerGroups view={view} delivery={false} photos={false} />));
    const [first, second] = tiles('.sgh');
    const picture = first?.querySelector('img');
    expect(picture?.getAttribute('src')).toBe(SRC);
    expect(isIcon(second)).toBe(true);
    fireEvent.error(picture!);
    expect(isIcon(tiles('.sgh')[0])).toBe(true);
  });

  it('stands in the cart drawer and beside the delivery choices of checkout', () => {
    const view = viewCart(live.cart, live.source)!;
    function Open() {
      const { setCartOpen } = useStore();
      return <button onClick={() => setCartOpen(true)}>open</button>;
    }
    render(
      wrap(
        <>
          <Open />
          <CartDrawer />
          <DeliverySection view={view} states={{}} onRetry={() => undefined} />
        </>,
      ),
    );
    fireEvent.click(document.querySelector('button')!);
    for (const place of ['.dgh', '.dcard > header']) {
      const [first, second] = tiles(place);
      expect(first?.querySelector('img')?.getAttribute('src')).toBe(SRC);
      expect(isIcon(second)).toBe(true);
    }
  });

  const offerWith = (seller: object) =>
    productDetailOf(
      {
        productId: uuid(50),
        name: 'Ribs',
        shortDescription: null,
        description: null,
        categoryIds: [],
        offers: [
          {
            offerId: uuid(51),
            sellerId: uuid(1),
            seller: { storeName: 'Store 1', ...seller },
            units: [
              {
                variantId: uuid(52),
                label: null,
                price: aud('1790'),
                taxInclusive: true,
                special: null,
                stock: { status: 'in-stock', onlyLeft: null },
              },
            ],
          },
        ],
      },
      'en',
      { minimum: (amount) => amount, noMinimum: 'No minimum' },
    )!.offers[0];

  it.each([
    ['a logo', { storeSlug: 'halal-corner', logo: LOGO }, SRC],
    ['no logo', { storeSlug: 'halal-corner' }, undefined],
    ['a logo but no public page', { logo: LOGO }, undefined],
    ['a malformed logo', { storeSlug: 'halal-corner', logo: { id: '../x' } }, undefined],
  ])('on the product page with %s', (_name, seller, src) => {
    render(
      wrap(
        <SellerCards>
          <SellerBlock offer={offerWith(seller)} placement="box" />
        </SellerCards>,
      ),
    );
    const [tile] = tiles('.sline');
    expect(tile?.querySelector('img')?.getAttribute('src')).toBe(src);
    expect(isIcon(tile)).toBe(src === undefined);
  });

  it('shows the logo of the next seller after one that did not load', () => {
    const next = { id: uuid(98), width: 512, height: 512 };
    const block = (seller: object) =>
      wrap(
        <SellerCards>
          <SellerBlock offer={offerWith(seller)} placement="box" />
        </SellerCards>,
      );
    const page = render(block({ storeSlug: 'halal-corner', logo: LOGO }));
    fireEvent.error(tiles('.sline')[0]!.querySelector('img')!);
    expect(isIcon(tiles('.sline')[0])).toBe(true);
    page.rerender(block({ storeSlug: 'corner-two', logo: next }));
    expect(tiles('.sline')[0]?.querySelector('img')?.getAttribute('src')).toBe(
      `/s/corner-two/images/${next.id}/small`,
    );
  });
});
