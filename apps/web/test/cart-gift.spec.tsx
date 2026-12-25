// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { forgetCsrfToken, readCartSummary } from '../src/account/customer-api.ts';
import { CartPage } from '../src/cart/cart-page.tsx';
import { SummaryTotals } from '../src/cart/cart-parts.tsx';
import { viewCart, type Cart, type CartView } from '../src/cart/cart.ts';
import { SellerGroups } from '../src/checkout/seller-groups.tsx';
import { StoreProvider } from '../src/shell/store-context.tsx';
import { SAMPLE_CART_SOURCE } from '../src/storefront/sample-cart.ts';
import type { CartGift } from '../src/storefront/types.ts';

// Gift with purchase (marketing PR 2.3): under its store's name the cart says that the gift is free,
// that it is earned and only has to be added, or how much more to spend. All of it is the server's.

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
const priced: { view: CartView | null } = { view: null };
vi.mock('../src/cart/cart-pricing.ts', () => ({
  useServerPricedView: () => priced.view,
  useCartTotal: () => ({ count: 0, total: null }),
  CART_PRICE_DELAY_MS: 0,
}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  priced.view = null;
});
globalThis.fetch = () =>
  Promise.resolve(
    new Response('{}', { status: 401, headers: { 'content-type': 'application/json' } }),
  );

const aud = (amount: number) => ({ amount, currency: 'AUD' });
const line = (id: string): Cart => ({
  [id]: { quantity: 1, unitPrice: SAMPLE_CART_SOURCE.items[id]!.price, limit: 12 },
});
const TWO: Cart = { ...line('brisket'), ...line('sourdough') };
const BASE = viewCart(TWO, SAMPLE_CART_SOURCE)!;
const KEDRON = BASE.groups.find((g) => g.seller.name === 'Kedron Halal Butchers')!.seller.id;
const DATES = '0190a000-0000-7000-8000-000000000009';
const gift = (over: Partial<CartGift> = {}): CartGift => ({
  sellerId: KEDRON,
  productId: DATES,
  productName: 'Medjool dates 500 g',
  state: 'given',
  units: 1,
  remaining: null,
  maxPrice: aud(1200),
  selectedGoods: false,
  ...over,
});
const show = (node: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider cartSource={SAMPLE_CART_SOURCE} initialCart={TWO}>
        {node}
      </StoreProvider>
    </NextIntlClientProvider>,
  );
const cartWith = (gifts: readonly CartGift[]) => {
  priced.view = { ...BASE, gifts };
  show(<CartPage />);
  return within(screen.getByRole('region', { name: 'Kedron Halal Butchers' }));
};

describe('the gift of a store in the cart', () => {
  it('is free, with what a return refunds', () => {
    const store = cartWith([gift()]);
    expect(store.getByText('Medjool dates 500 g is free with this order')).toBeTruthy();
    expect(store.getByText(/If you return any of them, you get back what you paid/)).toBeTruthy();
    // Only under its own store.
    expect(screen.getAllByText(/is free with this order/)).toHaveLength(1);
  });

  it('is earned: a link opens its product page at this store', () => {
    const store = cartWith([gift({ state: 'earned', units: 2 })]);
    expect(store.getByText('You can have 2 × Medjool dates 500 g for free')).toBeTruthy();
    expect(store.getByText('Free only if each one costs A$12.00 or less.')).toBeTruthy();
    const link = store.getByRole('link', { name: 'View and add the gift' });
    expect(link.getAttribute('href')).toBe(`/p/medjool-dates-500-g-${DATES}?s=${KEDRON}`);
  });

  it('says how much more to spend, with nothing to press', () => {
    const store = cartWith([gift({ state: 'spend-more', remaining: aud(600) })]);
    expect(
      store.getByText('Add A$6.00 from this seller to get Medjool dates 500 g free'),
    ).toBeTruthy();
    expect(store.queryByRole('link', { name: 'View and add the gift' })).toBeNull();
  });

  it('says when only some products count', () => {
    const store = cartWith([
      gift({ state: 'spend-more', remaining: aud(600), selectedGoods: true }),
    ]);
    expect(store.getByText(/^Add A\$6\.00 of selected products from this seller/)).toBeTruthy();
  });

  it('shows at checkout too, and as its own line of the totals', () => {
    const view: CartView = {
      ...BASE,
      gifts: [gift()],
      discount: aud(1000),
      discountLines: [{ kind: 'gift', sellerId: KEDRON, amount: aud(1000) }],
    };
    show(
      <>
        <SellerGroups view={view} delivery photos={false} />
        <SummaryTotals view={view} />
      </>,
    );
    expect(screen.getByText('Medjool dates 500 g is free with this order')).toBeTruthy();
    expect(screen.getByText('Free gift from Kedron Halal Butchers')).toBeTruthy();
  });
});

describe('the gifts of the summary', () => {
  it('are read as the server sent them; an entry that is not one is left out', async () => {
    forgetCsrfToken();
    const money = (amount: string, currency = 'AUD') => ({ amount, currency });
    const sent = {
      sellerId: KEDRON,
      productId: DATES,
      productName: 'Medjool dates 500 g',
      units: 1,
      maxPrice: money('1200'),
      selectedGoods: true,
    };
    const body = {
      items: money('2000'),
      itemDiscount: money('500'),
      delivery: money('0'),
      deliveryDiscount: money('0'),
      tax: money('136'),
      total: money('1500'),
      lines: [],
      discounts: [{ kind: 'gift', sellerId: KEDRON, amount: money('500') }],
      gifts: [
        { ...sent, state: 'given', remaining: null },
        { ...sent, state: 'spend-more', remaining: money('600') },
        { ...sent, state: 'spend-more', remaining: money('600', 'NZD') },
        { ...sent, state: 'spend-more', remaining: null },
        { ...sent, state: 'lost', remaining: null },
        { ...sent, state: 'earned', remaining: null, units: 0 },
      ],
    };
    vi.stubGlobal('fetch', (url: string) =>
      Promise.resolve(
        new Response(
          JSON.stringify(
            url.endsWith('identity/customer/session') ? { email: 'e', csrfToken: 't' } : body,
          ),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      ),
    );
    const result = await readCartSummary();
    expect(result).toMatchObject({
      kind: 'ok',
      value: {
        discountLines: [{ kind: 'gift', sellerId: KEDRON, amount: aud(500) }],
        gifts: [
          { state: 'given', remaining: null, maxPrice: aud(1200), selectedGoods: true },
          { state: 'spend-more', remaining: aud(600) },
        ],
      },
    });
    expect(result.kind === 'ok' && result.value.gifts).toHaveLength(2);
  });
});
