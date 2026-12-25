// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetCsrfToken, readCartSummary } from '../src/account/customer-api.ts';
import messages from '../messages/en.json';
import { CartPage } from '../src/cart/cart-page.tsx';
import { viewCart, type Cart, type CartView, type DeliveryChoice } from '../src/cart/cart.ts';
import { withSummary } from '../src/checkout/live-summary.ts';
import { SellerGroups } from '../src/checkout/seller-groups.tsx';
import { SummaryTotals } from '../src/cart/cart-parts.tsx';
import { StoreProvider } from '../src/shell/store-context.tsx';
import { SAMPLE_CART_SOURCE } from '../src/storefront/sample-cart.ts';
import type { SellerFreeDelivery } from '../src/storefront/types.ts';

// The per-seller free-delivery mode in the order summary and the cart (design summary-seller-link
// v6, section 3): the card counts the sellers that deliver for free, each seller has its own bar,
// and in the cart a seller shows one bar at a time (its minimum order first).

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

// The cart page's view comes from the test, as the server's summary would make it.
const priced: { view: CartView | null } = { view: null };
vi.mock('../src/cart/cart-pricing.ts', () => ({
  useServerPricedView: () => priced.view,
  useCartTotal: () => ({ count: 0, total: null }),
  CART_PRICE_DELAY_MS: 0,
}));

beforeEach(() => window.sessionStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  priced.view = null;
});

const aud = (amount: number) => ({ amount, currency: 'AUD' });
const line = (id: string, quantity: number): Cart => {
  const item = SAMPLE_CART_SOURCE.items[id]!;
  return { [id]: { quantity, unitPrice: item.price, limit: 12 } };
};
const TWO: Cart = { ...line('brisket', 1), ...line('sourdough', 1) };
const SHORT: Cart = { ...line('whole-chicken', 1), ...line('sourdough', 2) };

const wrap = (node: ReactNode, cart: Cart) => (
  <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    <StoreProvider cartSource={SAMPLE_CART_SOURCE} initialCart={cart}>
      {node}
    </StoreProvider>
  </NextIntlClientProvider>
);

const idOf = (cart: Cart, name: string) =>
  viewCart(cart, SAMPLE_CART_SOURCE)!.groups.find((g) => g.seller.name === name)!.seller.id;
const entry = (sellerId: string, threshold: number, remaining: number): SellerFreeDelivery => ({
  sellerId,
  threshold: aud(threshold),
  remaining: aud(remaining),
  reached: remaining === 0,
});
const perSeller = (
  cart: Cart,
  entries: readonly SellerFreeDelivery[],
  delivery: Readonly<Record<string, DeliveryChoice>> = {},
): CartView => ({
  ...viewCart(cart, SAMPLE_CART_SOURCE, null, delivery)!,
  sellerFreeDelivery: entries,
});
const instant = (amount: number): DeliveryChoice => ({
  method: 'INSTANT' as DeliveryChoice['method'],
  quoteId: null,
  total: aud(amount),
  tax: aud(0),
  window: null,
});

describe('per-seller card and bars in the checkout summary', () => {
  it('counts the free sellers, with a dot each, and gives each seller its own bar', () => {
    const kedron = idOf(TWO, 'Kedron Halal Butchers');
    const paddington = idOf(TWO, 'Paddington Bakehouse');
    const view = perSeller(TWO, [entry(kedron, 3000, 700), entry(paddington, 2000, 0)]);
    const { container } = render(wrap(<SellerGroups view={view} delivery photos={false} />, TWO));
    expect(screen.getByText('Free delivery: 1 of 2 sellers')).toBeTruthy();
    const dots = container.querySelectorAll('.fdd i');
    expect(dots).toHaveLength(2);
    expect(container.querySelectorAll('.fdd i.on')).toHaveLength(1);
    const kedronPart = screen.getByRole('region', { name: 'Kedron Halal Butchers' });
    expect(within(kedronPart).getByText('A$7.00 to free delivery')).toBeTruthy();
    expect(kedronPart.querySelector<HTMLElement>('.sfb i')!.style.getPropertyValue('--v')).toBe(
      '77%',
    );
    const paddingtonPart = screen.getByRole('region', { name: 'Paddington Bakehouse' });
    expect(within(paddingtonPart).getByText('Free delivery from this seller')).toBeTruthy();
    // No whole-cart wording in this mode.
    expect(screen.queryByText('Add from any seller in this order')).toBeNull();
  });

  it('strikes the delivery fee of a seller whose delivery is free, and only that one', () => {
    const kedron = idOf(TWO, 'Kedron Halal Butchers');
    const paddington = idOf(TWO, 'Paddington Bakehouse');
    const view = perSeller(TWO, [entry(kedron, 3000, 700), entry(paddington, 2000, 0)], {
      [kedron]: instant(1290),
      [paddington]: instant(1290),
    });
    render(wrap(<SellerGroups view={view} delivery photos={false} />, TWO));
    const free = screen.getByRole('region', { name: 'Paddington Bakehouse' });
    expect(within(free).getByText('Free')).toBeTruthy();
    expect(free.querySelector('s')!.textContent).toBe('A$12.90');
    const paid = screen.getByRole('region', { name: 'Kedron Halal Butchers' });
    expect(within(paid).queryByText('Free')).toBeNull();
    expect(paid.querySelector('s')).toBeNull();
  });

  it('strikes the fee only as the server prices it: the total leaves the free delivery out', () => {
    // #1822: the summary's delivery is before discounts and the free delivery is a delivery
    // discount; the page shows the server's discount line and total, never a sum of its own.
    const kedron = idOf(TWO, 'Kedron Halal Butchers');
    const paddington = idOf(TWO, 'Paddington Bakehouse');
    const base = viewCart(TWO, SAMPLE_CART_SOURCE, null, {
      [kedron]: instant(1290),
      [paddington]: instant(1290),
    })!;
    const total = aud(base.items.amount + 2580 - 1290);
    const view = withSummary(base, {
      freeDelivery: null,
      discountLines: [],
      gifts: [],
      packDates: [],
      code: null,
      codesOn: false,
      coupons: [],
      credit: null,
      sellerFreeDelivery: [entry(kedron, 6000, 1310), entry(paddington, 2000, 0)],
      items: base.items,
      // Off the goods 0, off the delivery 12.90 (Paddington's free delivery).
      discount: aud(1290),
      delivery: aud(2580),
      tax: base.includedTax!,
      total,
    });
    render(
      wrap(
        <>
          <SellerGroups view={view} delivery photos={false} />
          <SummaryTotals view={view} />
        </>,
        TWO,
      ),
    );
    expect(
      within(screen.getByRole('region', { name: 'Paddington Bakehouse' })).getByText('Free'),
    ).toBeTruthy();
    expect(screen.getByText('−A$12.90')).toBeTruthy();
    // Items plus both fees, less the free one: the server's figure, shown as it is.
    expect(total.amount).toBe(base.items.amount + 1290);
    expect(screen.getAllByText('A$68.30').length).toBeGreaterThan(0);
  });

  it('turns green when every seller delivers for free', () => {
    const kedron = idOf(TWO, 'Kedron Halal Butchers');
    const paddington = idOf(TWO, 'Paddington Bakehouse');
    const view = perSeller(TWO, [entry(kedron, 3000, 0), entry(paddington, 2000, 0)]);
    const { container } = render(wrap(<SellerGroups view={view} delivery photos={false} />, TWO));
    expect(screen.getByText('Free delivery: 2 of 2 sellers')).toBeTruthy();
    expect(container.querySelector('.fdc.fds.on')).not.toBeNull();
  });

  it('with one seller, shows the full card in that seller’s words and no extra bar', () => {
    const cart = line('sourdough', 1);
    const view = perSeller(cart, [entry(idOf(cart, 'Paddington Bakehouse'), 2000, 650)]);
    const { container } = render(wrap(<SellerGroups view={view} delivery photos={false} />, cart));
    expect(screen.getByText('A$6.50 to free delivery')).toBeTruthy();
    expect(screen.getByText('Add more from this seller')).toBeTruthy();
    expect(container.querySelector('.sfb')).toBeNull();
  });

  it('keeps only the entries of this cart’s sellers from the server summary', () => {
    const kedron = idOf(TWO, 'Kedron Halal Butchers');
    const base = viewCart(TWO, SAMPLE_CART_SOURCE)!;
    const view = withSummary(base, {
      freeDelivery: null,
      discountLines: [],
      gifts: [],
      packDates: [],
      code: null,
      codesOn: false,
      coupons: [],
      credit: null,
      sellerFreeDelivery: [entry(kedron, 3000, 700), entry('someone-else', 2000, 0)],
      items: base.items,
      discount: base.discount,
      delivery: base.delivery,
      tax: base.includedTax!,
      total: base.total,
    });
    expect(view.sellerFreeDelivery!.map((e) => e.sellerId)).toEqual([kedron]);
  });
});

describe('per-seller bars in the cart', () => {
  it('shows the minimum order until it is met, and the free-delivery bar after', () => {
    const kedron = idOf(SHORT, 'Kedron Halal Butchers');
    const paddington = idOf(SHORT, 'Paddington Bakehouse');
    priced.view = perSeller(SHORT, [entry(kedron, 5000, 3000), entry(paddington, 2000, 700)]);
    render(wrap(<CartPage />, SHORT));
    const below = screen.getByRole('region', { name: 'Kedron Halal Butchers' });
    expect(within(below).getByText(/minimum order/)).toBeTruthy();
    expect(below.querySelector('.sfb')).toBeNull();
    const met = screen.getByRole('region', { name: 'Paddington Bakehouse' });
    expect(within(met).getByText('A$7.00 to free delivery')).toBeTruthy();
    expect(met.querySelector('.cmin')).toBeNull();
    expect(screen.getByText('Free delivery: 0 of 2 sellers')).toBeTruthy();
  });
});

describe('the summary body in the per-seller mode', () => {
  const answer = (summary: object) => {
    forgetCsrfToken();
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        const session = url.endsWith('identity/customer/session');
        return Promise.resolve(
          new Response(JSON.stringify(session ? { email: 'e', csrfToken: 't' } : summary), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }),
    );
  };
  const money = (amount: string, currency = 'AUD') => ({ amount, currency });
  const summary = (freeDelivery: unknown, sellerFreeDelivery: unknown) => ({
    items: money('2000'),
    itemDiscount: money('0'),
    delivery: money('0'),
    deliveryDiscount: money('0'),
    tax: money('182'),
    total: money('2000'),
    lines: [],
    freeDelivery,
    sellerFreeDelivery,
  });
  const good = (sellerId: string, remaining: string) => ({
    sellerId,
    threshold: money('3000'),
    remaining: money(remaining),
    reached: remaining === '0',
  });

  it('reads each seller’s progress and leaves out an entry that is not one', async () => {
    answer(
      summary(null, [
        good('a', '700'),
        good('b', '0'),
        { ...good('c', '100'), threshold: money('3000', 'NZD'), remaining: money('100', 'NZD') },
        { ...good('d', '4000') },
        { threshold: money('3000'), remaining: money('0'), reached: true },
        good('a', '100'),
      ]),
    );
    const result = await readCartSummary('4031');
    expect(result).toMatchObject({
      kind: 'ok',
      value: {
        freeDelivery: null,
        sellerFreeDelivery: [
          { sellerId: 'a', threshold: aud(3000), remaining: aud(700), reached: false },
          { sellerId: 'b', threshold: aud(3000), remaining: aud(0), reached: true },
        ],
      },
    });
  });

  it('shows the whole-cart card only when an answer has both, and nothing for an empty list', async () => {
    answer(
      summary({ threshold: money('8000'), remaining: money('100'), reached: false }, [
        good('a', '0'),
      ]),
    );
    expect(await readCartSummary()).toMatchObject({
      kind: 'ok',
      value: { sellerFreeDelivery: null, freeDelivery: { remaining: aud(100) } },
    });
    answer(summary(null, []));
    expect(await readCartSummary()).toMatchObject({
      kind: 'ok',
      value: { sellerFreeDelivery: null, freeDelivery: null },
    });
  });
});
