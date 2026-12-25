// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { CartPage } from '../src/cart/cart-page.tsx';
import { viewCart, type Cart, type CartView } from '../src/cart/cart.ts';
import { withSummary } from '../src/checkout/live-summary.ts';
import { SellerGroups } from '../src/checkout/seller-groups.tsx';
import { ProductCard } from '../src/home/product-card.tsx';
import { StoreProvider } from '../src/shell/store-context.tsx';
import { linePackDatesOf, packDateOf } from '../src/storefront/pack-date.ts';
import { cardOf } from '../src/storefront/home-source.ts';
import { SAMPLE_CART_SOURCE } from '../src/storefront/sample-cart.ts';

// Near-expiry sale (marketing PR 2.4): the buyer sees the date on the pack with the sale price, and
// on the line in the cart and at checkout, before paying. The date is always the server's.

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
  priced.view = null;
});
globalThis.fetch = () =>
  Promise.resolve(
    new Response('{}', { status: 401, headers: { 'content-type': 'application/json' } }),
  );

const id = (n: number) => `0190a000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const OFFER = id(1);
const VARIANT = id(2);
const KEY = `${OFFER}:${VARIANT}`;
const USE_BY = { kind: 'USE_BY', date: '2026-12-31' } as const;
const SOURCE = {
  ...SAMPLE_CART_SOURCE,
  items: { ...SAMPLE_CART_SOURCE.items, [KEY]: SAMPLE_CART_SOURCE.items['brisket']! },
};
const CART: Cart = {
  [KEY]: { quantity: 3, unitPrice: SAMPLE_CART_SOURCE.items['brisket']!.price, limit: 12 },
  sourdough: { quantity: 1, unitPrice: SAMPLE_CART_SOURCE.items['sourdough']!.price, limit: 12 },
};
const BASE = viewCart(CART, SOURCE)!;
const dated = (units: number): CartView => ({
  ...BASE,
  packDates: [{ offerId: OFFER, variantId: VARIANT, units, ...USE_BY }],
});
const show = (node: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider cartSource={SOURCE} initialCart={CART}>
        {node}
      </StoreProvider>
    </NextIntlClientProvider>,
  );

describe('the date on the pack', () => {
  it('is read only as a real day of a kind the page knows', () => {
    expect(packDateOf({ ...USE_BY, more: 1 })).toEqual(USE_BY);
    for (const bad of [
      null,
      'x',
      { kind: 'PACKED_ON', date: '2026-12-31' },
      { kind: 'USE_BY', date: '31/12/2026' },
      { kind: 'USE_BY', date: '2026-13-31' },
      { kind: 'USE_BY', date: '2026-02-30' },
      { kind: 'USE_BY' },
    ])
      expect(packDateOf(bad)).toBeUndefined();
  });

  it('shows with the sale price on a card, and only with it', () => {
    const aud = (amount: string) => ({ amount, currency: 'AUD' });
    const item = { productId: id(3), name: 'Lamb mince 500 g', price: aud('1250') };
    const card = (from: string, packDate: unknown = USE_BY) =>
      cardOf(
        { ...item, sale: { from: aud(from), varies: false, was: null, packDate } },
        new Map(),
      )!;
    expect(card('1000').packDate).toEqual(USE_BY);
    // Not a lower price, so no sale: the date is not said of ordinary stock.
    expect(card('1250')).not.toHaveProperty('packDate');
    // A date that does not read: the ordinary price, never the sale price on its own.
    expect(card('1000', { kind: 'USE_BY', date: 'soon' }).price?.amount).toBe(1250);
    show(<ProductCard product={card('1000')} />);
    expect(screen.getByText('Use by Dec 31, 2026')).toBeTruthy();
  });

  it('is on its line of the cart, and no other', () => {
    priced.view = dated(3);
    show(<CartPage />);
    const line = screen.getByText('Use by Dec 31, 2026').closest('li')!;
    expect(within(line).getByText(BASE.groups[0]!.lines[0]!.item.name)).toBeTruthy();
    expect(screen.getAllByText(/use by/iu)).toHaveLength(1);
  });

  it('says how many units have it when not all do, at checkout too', () => {
    show(<SellerGroups view={dated(2)} delivery photos={false} />);
    expect(screen.getByText('2 of 3: use by Dec 31, 2026')).toBeTruthy();
  });
});

describe('the dates of the summary', () => {
  it('are read per line; a line without a usable one is left out', () => {
    const line = { offerId: OFFER, variantId: VARIANT };
    const packDates = linePackDatesOf([
      { ...line, packDate: { ...USE_BY, units: 2 } },
      { ...line, packDate: null },
      { ...line, packDate: { ...USE_BY, units: 0 } },
      { packDate: { ...USE_BY, units: 1 } },
      null,
    ]);
    expect(packDates).toEqual([{ ...line, ...USE_BY, units: 2 }]);
    expect(linePackDatesOf(undefined)).toEqual([]);
    expect(
      withSummary(BASE, {
        ...BASE,
        packDates,
        code: null,
        codesOn: false,
        coupons: [],
        credit: null,
        tax: BASE.total,
      }).packDates,
    ).toEqual(packDates);
  });
});
