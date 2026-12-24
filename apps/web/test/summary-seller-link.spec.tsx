// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetCsrfToken, readCartSummary } from '../src/account/customer-api.ts';
import messages from '../messages/en.json';
import { CartPage } from '../src/cart/cart-page.tsx';
import { viewCart, type Cart } from '../src/cart/cart.ts';
import { liveCartOf } from '../src/cart/live-cart.ts';
import { draftOf, readDraft, writeDraft } from '../src/checkout/checkout-draft.ts';
import { SellerGroups } from '../src/checkout/seller-groups.tsx';
import { SellerPage } from '../src/seller/seller-page.tsx';
import { StoreProvider, useStore } from '../src/shell/store-context.tsx';
import { SAMPLE_CART_SOURCE } from '../src/storefront/sample-cart.ts';
import { loadSeller } from '../src/storefront/source.ts';
import type { CompleteSellerShop, FreeDelivery } from '../src/storefront/types.ts';

// The store read asks in the request's language.
vi.mock('next-intl/server', () => ({ getLocale: () => Promise.resolve('en') }));

// The seller link, the free-delivery card and the way back in the order summary and the cart
// (design summary-seller-link v6): what is shown, where it points, and what is kept in the tab.

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

beforeEach(() => window.sessionStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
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

const withFree = (cart: Cart, freeDelivery: FreeDelivery | null) => ({
  ...viewCart(cart, SAMPLE_CART_SOURCE)!,
  freeDelivery,
});

describe('free-delivery card', () => {
  it('shows what is left to add, from the server numbers, and fills the bar', () => {
    const view = withFree(TWO, {
      threshold: aud(8000),
      remaining: aud(1070),
      reached: false,
    });
    const { container } = render(wrap(<SellerGroups view={view} delivery photos={false} />, TWO));
    const card = screen.getByRole('status');
    expect(within(card).getByText('A$10.70 to free delivery')).toBeTruthy();
    expect(within(card).getByText('Add from any seller in this order')).toBeTruthy();
    expect(container.querySelector<HTMLElement>('.fdc i')!.style.getPropertyValue('--v')).toBe(
      '87%',
    );
  });

  it('turns to the reached state, and is absent when the server says nothing', () => {
    const reached = withFree(TWO, { threshold: aud(8000), remaining: aud(0), reached: true });
    const first = render(wrap(<SellerGroups view={reached} delivery photos={false} />, TWO));
    expect(screen.getByText('You get free delivery')).toBeTruthy();
    expect(first.container.querySelector('.fdc.on')).not.toBeNull();
    cleanup();
    render(wrap(<SellerGroups view={withFree(TWO, null)} delivery photos={false} />, TWO));
    expect(screen.queryByText(/free delivery/i)).toBeNull();
  });
});

describe('seller link in the checkout summary', () => {
  it('makes the whole seller header one link to the store page, from checkout', () => {
    const view = withFree(TWO, null);
    render(wrap(<SellerGroups view={view} delivery photos={false} />, TWO));
    const link = screen.getByRole('link', { name: 'Shop more from Kedron Halal Butchers' });
    expect(link.getAttribute('href')).toBe('/s/kedron?from=checkout');
    expect(within(link).getByText('Kedron Halal Butchers')).toBeTruthy();
    expect(within(link).getByText('1 item')).toBeTruthy();
    fireEvent.click(link);
    // The total the buyer saw is kept in this tab, to say after the return if it changed.
    expect(readDraft().leftWith).toEqual(view.total);
  });

  it('leaves the header plain text for a seller with no published store page', () => {
    const source = {
      ...SAMPLE_CART_SOURCE,
      sellers: {
        ...SAMPLE_CART_SOURCE.sellers,
        kedron: { ...SAMPLE_CART_SOURCE.sellers.kedron!, storeSlug: undefined } as never,
      },
    };
    const view = viewCart(TWO, source)!;
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <StoreProvider cartSource={source} initialCart={TWO}>
          <SellerGroups view={view} delivery photos={false} />
        </StoreProvider>
      </NextIntlClientProvider>,
    );
    expect(screen.queryByRole('link', { name: /Kedron/ })).toBeNull();
    expect(screen.getByRole('link', { name: 'Shop more from Paddington Bakehouse' })).toBeTruthy();
  });
});

describe('seller button in the cart', () => {
  it('goes amber and says how much to add below the minimum, and drops the old link', () => {
    render(wrap(<CartPage />, SHORT));
    const kedron = screen.getByRole('region', { name: 'Kedron Halal Butchers' });
    const button = within(kedron).getByRole('link', {
      name: 'Add A$17.10 from Kedron Halal Butchers to reach its minimum order',
    });
    expect(button.getAttribute('href')).toBe('/s/kedron');
    expect(button.className).toContain('warn');
    expect(within(button).getByText('Add A$17.10')).toBeTruthy();
    const paddington = screen.getByRole('region', { name: 'Paddington Bakehouse' });
    const more = within(paddington).getByRole('link', {
      name: 'Shop more from Paddington Bakehouse',
    });
    expect(more.className).not.toContain('warn');
    expect(screen.queryByText(/^Go to /)).toBeNull();
  });
});

describe('way back to checkout on the store page', () => {
  const render_ = async (backToCheckout: boolean) => {
    const shop = (await loadSeller('kedron')) as CompleteSellerShop;
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <StoreProvider>
          <SellerPage shop={shop} ratingsShown={false} backToCheckout={backToCheckout} />
        </StoreProvider>
      </NextIntlClientProvider>,
    );
  };

  it('offers a link to /checkout only when opened from checkout', async () => {
    await render_(true);
    expect(screen.getByRole('link', { name: 'Back to checkout' }).getAttribute('href')).toBe(
      '/checkout',
    );
    cleanup();
    await render_(false);
    expect(screen.queryByRole('link', { name: 'Back to checkout' })).toBeNull();
  });
});

describe('checkout draft kept in the tab', () => {
  it('keeps the picks, notes, code and the total left with, and nothing else', () => {
    writeDraft({
      notes: { kedron: 'Ring the bell' },
      deliveryWish: { kedron: { method: 'scheduled', day: '2026-12-12', windowStart: '10:00' } },
      discount: { code: 'WELCOME10', percentOff: 10 },
      leftWith: aud(5490),
    });
    expect(readDraft()).toEqual({
      notes: { kedron: 'Ring the bell' },
      deliveryWish: { kedron: { method: 'scheduled', day: '2026-12-12', windowStart: '10:00' } },
      discount: { code: 'WELCOME10', percentOff: 10 },
      leftWith: aud(5490),
    });
    expect(window.sessionStorage.getItem('sf-checkout-draft')).not.toMatch(/email/i);
  });

  it('removes the entry when everything is empty, and drops what is not as written', () => {
    writeDraft({ notes: { a: 'x' }, deliveryWish: {}, discount: null, leftWith: null });
    writeDraft({ notes: {}, deliveryWish: {}, discount: null, leftWith: null });
    expect(window.sessionStorage.getItem('sf-checkout-draft')).toBeNull();
    const bad = draftOf(
      JSON.stringify({
        v: 1,
        notes: { 'bad id!': 'x', ok: 7, fine: 'y' },
        deliveryWish: { a: { method: 'teleport' }, b: { method: 'pickup' } },
        discount: { code: 5 },
        leftWith: { amount: 1.5, currency: 'AUD' },
      }),
    );
    expect(bad).toEqual({
      notes: { fine: 'y' },
      deliveryWish: { b: { method: 'pickup' } },
      discount: null,
      leftWith: null,
    });
    expect(draftOf('not json').notes).toEqual({});
    expect(draftOf(JSON.stringify({ v: 2, notes: { a: 'x' } })).notes).toEqual({});
  });
});

describe('the tab draft in the store', () => {
  function Picks() {
    const { notes, deliveryWish, setNote } = useStore();
    return (
      <>
        <output data-testid="note">{notes.kedron ?? '-'}</output>
        <output data-testid="wish">{deliveryWish.kedron?.method ?? '-'}</output>
        <button type="button" onClick={() => setNote('kedron', 'Side door')}>
          write
        </button>
      </>
    );
  }

  it('restores the picks after a visit elsewhere, and keeps writing them', () => {
    writeDraft({
      notes: { kedron: 'Ring the bell' },
      deliveryWish: { kedron: { method: 'pickup' } },
      discount: null,
      leftWith: null,
    });
    render(wrap(<Picks />, TWO));
    expect(screen.getByTestId('note').textContent).toBe('Ring the bell');
    expect(screen.getByTestId('wish').textContent).toBe('pickup');
    fireEvent.click(screen.getByRole('button', { name: 'write' }));
    expect(readDraft().notes).toEqual({ kedron: 'Side door' });
  });

  it('starts empty, and writes nothing, when no draft was kept', () => {
    render(wrap(<Picks />, TWO));
    expect(screen.getByTestId('note').textContent).toBe('-');
    expect(window.sessionStorage.getItem('sf-checkout-draft')).toBeNull();
  });
});

describe('the real cart and summary bodies', () => {
  const SELLER = '886313e1-3b8a-5372-9b90-0c9aee199e5d';
  const body = (storeSlug: unknown) => ({
    groups: [
      {
        sellerId: SELLER,
        sellerName: 'Halal Corner',
        storeSlug,
        minimumOrder: { state: 'none', minimum: null },
        lines: [
          {
            lineId: '6ec0bd7f-11c0-43da-975e-2a8ad9ebae0b',
            offerId: '0f8fad5b-d9cb-469f-a165-70867728950e',
            variantId: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
            quantity: 1,
            state: 'buyable',
            unitPrice: { amount: '1250', currency: 'AUD' },
            availability: { status: 'in-stock', onlyLeft: null },
            display: {
              productId: '9b2d3a0e-3c1f-4a55-8f3e-2c1d0e9f8a7b',
              productName: 'Lamb mince',
              variantLabel: null,
              imageId: null,
              categoryId: null,
            },
          },
        ],
      },
    ],
  });

  it('takes a published store address, and ignores one that is not a slug', () => {
    expect(liveCartOf(body('halal-corner'), null)!.source.sellers[SELLER]!.storeSlug).toBe(
      'halal-corner',
    );
    for (const bad of [null, 5, '', 'Has Space', '../x', 'a'.repeat(51)]) {
      expect(liveCartOf(body(bad), null)!.source.sellers[SELLER]).not.toHaveProperty('storeSlug');
    }
  });

  const sent: unknown[] = [];
  const answer = (summary: object) => {
    sent.length = 0;
    forgetCsrfToken();
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) => {
        if (typeof init?.body === 'string') sent.push(JSON.parse(init.body));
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
  const money = (amount: string) => ({ amount, currency: 'AUD' });
  const summary = (freeDelivery: unknown) => ({
    items: money('2000'),
    itemDiscount: money('0'),
    delivery: money('0'),
    deliveryDiscount: money('0'),
    tax: money('182'),
    total: money('2000'),
    lines: [],
    freeDelivery,
  });

  it('reads the free-delivery answer, sends only the Deliver-to postcode, and shows nothing for a bad one', async () => {
    answer(summary({ threshold: money('8000'), remaining: money('6000'), reached: false }));
    const ok = await readCartSummary('4031');
    expect(sent).toEqual([{ postcode: '4031' }]);
    expect(ok).toMatchObject({
      kind: 'ok',
      value: {
        freeDelivery: { threshold: aud(8000), remaining: aud(6000), reached: false },
      },
    });
    answer(summary(null));
    expect(await readCartSummary()).toMatchObject({ kind: 'ok', value: { freeDelivery: null } });
    expect(sent).toEqual([{}]);
    answer(summary({ threshold: money('8000'), remaining: money('9000'), reached: false }));
    expect(await readCartSummary('4031')).toMatchObject({
      kind: 'ok',
      value: { freeDelivery: null },
    });
  });
});
