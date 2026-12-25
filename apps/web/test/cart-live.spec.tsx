// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLOSED_NOW, openingOf, openingsOf } from './fixtures/store-hours.ts';
import messages from '../messages/en.json';
import { forgetCsrfToken } from '../src/account/customer-api.ts';
import { CartPage } from '../src/cart/cart-page.tsx';
import { Header } from '../src/shell/header.tsx';
import { liveCartOf, type LiveCart } from '../src/cart/live-cart.ts';
import { BuyControl } from '../src/product/buy-control.tsx';
import { StoreProvider } from '../src/shell/store-context.tsx';
import type { ProductOffer } from '../src/storefront/types.ts';

// The cart on real data (live mode): the screens show the API's cart, every change goes through
// the relay (`/api/cart...`) one at a time, and the cart is read again once nothing is waiting.

vi.mock('next/navigation', () => ({
  usePathname: () => '/cart',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
}));
vi.mock('../src/checkout/actions.ts', () => ({}));

const OFFER = '0f8fad5b-d9cb-469f-a165-70867728950e';
const VARIANT = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const OFFER_B = '16fd2706-8baf-433b-82eb-8c7fada847da';
const SELLER = '886313e1-3b8a-5372-9b90-0c9aee199e5d';
const LINE = '6ec0bd7f-11c0-43da-975e-2a8ad9ebae0b';
const LINE_B = 'a8098c1a-f86e-41a6-8c4b-2c4b3d5e6f70';
const SAVED = 'e02fd0e4-00fd-490a-9a3c-3f3d6c1b2a10';

interface Call {
  readonly method: string;
  readonly path: string;
  readonly headers: Record<string, string>;
  readonly body: unknown;
}
type Answer = { status: number; body?: unknown };
let answers: Record<string, Answer | (() => Answer)>;
let calls: Call[];
const fetchMock = vi.fn((url: string, init?: RequestInit) => {
  const method = init?.method ?? 'GET';
  const path = url.replace(/^\/api\//, '');
  calls.push({
    method,
    path,
    headers: (init?.headers ?? {}) as Record<string, string>,
    body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
  });
  const answer = answers[`${method} ${path}`] ?? { status: 404, body: { code: 'not-found' } };
  const { status, body } = typeof answer === 'function' ? answer() : answer;
  return Promise.resolve(
    new Response(JSON.stringify(body ?? {}), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );
});

const aud = (amount: string) => ({ amount, currency: 'AUD' });
const line = (quantity: number, extra: object = {}) => ({
  lineId: LINE,
  offerId: OFFER,
  variantId: VARIANT,
  quantity,
  state: 'buyable',
  reason: null,
  unitPrice: aud('1250'),
  previousPrice: null,
  availability: { status: 'in-stock', onlyLeft: null },
  display: { productId: null, productName: 'Lamb mince', variantLabel: '500 g', imageId: null },
  ...extra,
});
const cartBody = (...lines: object[]) => ({
  groups:
    lines.length === 0
      ? []
      : [
          {
            sellerId: SELLER,
            sellerName: 'Halal Corner',
            subtotal: aud('0'),
            minimumOrder: { state: 'none', minimum: null },
            lines,
          },
        ],
  lineCount: lines.length,
});
const ok = (body: object): Answer => ({ status: 200, body });
const signedOut: Answer = { status: 401, body: { code: 'access.unauthenticated' } };
const session: Answer = ok({ email: 'jo@example.com', displayName: 'Jo', csrfToken: 'csrf-1' });

beforeEach(() => {
  calls = [];
  answers = { 'GET identity/customer/session': signedOut };
  forgetCsrfToken();
  vi.stubGlobal('fetch', fetchMock);
  Element.prototype.scrollIntoView = () => undefined;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderLive(initial: LiveCart | null, children = <CartPage />) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider live initialLiveCart={initial}>
        <main>{children}</main>
      </StoreProvider>
    </NextIntlClientProvider>,
  );
}
const called = (method: string, path: string) =>
  calls.filter((c) => c.method === method && c.path === path);
const main = () => screen.getByRole('main');
const shownQuantity = () =>
  within(main())
    .getByRole('group', { name: 'Quantity for Lamb mince, 500 g' })
    .querySelector('output')?.textContent;

describe('the real cart', () => {
  it("shows the server's cart, without a code box for a guest", async () => {
    renderLive(liveCartOf(cartBody(line(2)), null));

    expect(await screen.findByRole('heading', { level: 2, name: 'Halal Corner' })).toBeTruthy();
    expect(within(main()).getByText('Lamb mince, 500 g')).toBeTruthy();
    expect(within(main()).queryByText('Have a discount code?')).toBeNull();
    expect(called('GET', 'cart')).toHaveLength(0);
  });

  it('says under the seller whether the store is open, only while store hours are used', async () => {
    renderLive(liveCartOf(cartBody(line(2)), null));
    await screen.findByRole('heading', { level: 2, name: 'Halal Corner' });
    expect(document.querySelector('.sh-now')).toBeNull();
    cleanup();
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
      url.startsWith('/api/store-hours')
        ? Promise.resolve(
            Response.json(
              openingsOf(
                openingOf(SELLER, { ...CLOSED_NOW, status: 'paused', takesOrdersForLater: true }),
              ),
            ),
          )
        : fetchMock(url, init),
    );
    renderLive(liveCartOf(cartBody(line(2)), null));
    expect(await within(main()).findByText('Back Wed 10:00 am')).toBeTruthy();
    expect(within(main()).getByText('You can still order for later.')).toBeTruthy();
  });

  describe("the server's discounts in the cart (BUG-054)", () => {
    const summary = (discount: string, total: string): Answer =>
      ok({
        items: aud('2500'),
        itemDiscount: aud(discount),
        delivery: aud('0'),
        deliveryDiscount: aud('0'),
        tax: aud('205'),
        total: aud(total),
        lines: [{ offerId: OFFER, variantId: VARIANT, discount: aud(discount) }],
      });

    it("shows a signed-in buyer's discount and total, asked for the goods only", async () => {
      answers['GET identity/customer/session'] = session;
      answers['GET customers/me/addresses'] = ok({ addresses: [], limit: 10 });
      answers['POST orders/summary'] = summary('250', '2250');
      renderLive(liveCartOf(cartBody(line(2)), null));

      expect(await within(main()).findByText('Discounts')).toBeTruthy();
      expect(within(main()).getAllByText('−A$2.50').length).toBeGreaterThan(0);
      expect(within(main()).getAllByText('A$22.50').length).toBeGreaterThan(0);
      // No address and no delivery choice: the server prices the goods only.
      expect(called('POST', 'orders/summary').at(-1)?.body).toEqual({});
    });

    it('asks once for quantities that change together, and again for the new quantity', async () => {
      answers['GET identity/customer/session'] = session;
      answers['GET customers/me/addresses'] = ok({ addresses: [], limit: 10 });
      answers['POST orders/summary'] = summary('250', '2250');
      answers['PUT cart/items/' + LINE] = ok({ lineId: LINE, quantity: 3, changed: true });
      answers['GET cart'] = ok(cartBody(line(3)));
      renderLive(liveCartOf(cartBody(line(2)), null));
      await within(main()).findByText('Discounts');
      const before = called('POST', 'orders/summary').length;

      fireEvent.click(await screen.findByRole('button', { name: 'Increase quantity' }));

      await waitFor(() => expect(shownQuantity()).toBe('3'));
      await waitFor(() => expect(called('POST', 'orders/summary').length).toBe(before + 1));
    });

    it("shows the server's total on the header cart button, the same as the cart", async () => {
      answers['GET identity/customer/session'] = session;
      answers['GET customers/me/addresses'] = ok({ addresses: [], limit: 10 });
      answers['POST orders/summary'] = summary('250', '2250');
      renderLive(
        liveCartOf(cartBody(line(2)), null),
        <>
          <Header delivery={{ label: 'Brisbane', postcode: '4000' } as never} />
          <CartPage />
        </>,
      );

      const pill = () => document.querySelector('.cartpill .ct')?.textContent;
      // Until the server answers the button shows the cart's own sum, then the discounted total.
      await waitFor(() => expect(pill()).toBe('A$22.50'));
    });

    it('keeps the header button at the undiscounted sum for a guest', async () => {
      renderLive(
        liveCartOf(cartBody(line(2)), null),
        <Header delivery={{ label: 'Brisbane', postcode: '4000' } as never} />,
      );

      await new Promise((resolve) => setTimeout(resolve, 600));
      expect(document.querySelector('.cartpill .ct')?.textContent).toBe('A$25.00');
      expect(called('POST', 'orders/summary')).toHaveLength(0);
    });

    it('gives a guest what the API takes off, in the cart and on the header button', async () => {
      const body = { ...cartBody(line(2)), discount: aud('500') };
      renderLive(
        liveCartOf(body, null),
        <>
          <Header delivery={{ label: 'Brisbane', postcode: '4000' } as never} />
          <CartPage />
        </>,
      );

      expect(await within(main()).findByText('Special offer')).toBeTruthy();
      expect(within(main()).getAllByText('−A$5.00').length).toBeGreaterThan(0);
      expect(within(main()).getAllByText('A$20.00').length).toBeGreaterThan(0);
      expect(document.querySelector('.cartpill .ct')?.textContent).toBe('A$20.00');
      expect(called('POST', 'orders/summary')).toHaveLength(0);
    });

    it('shows no discount for a guest and does not ask the server', async () => {
      renderLive(liveCartOf(cartBody(line(2)), null));

      expect(await screen.findByRole('heading', { level: 2, name: 'Halal Corner' })).toBeTruthy();
      await new Promise((resolve) => setTimeout(resolve, 600));
      expect(called('POST', 'orders/summary')).toHaveLength(0);
      expect(within(main()).queryByText('Discounts')).toBeNull();
    });

    it("keeps the cart's own price when the server cannot answer", async () => {
      answers['GET identity/customer/session'] = session;
      answers['GET customers/me/addresses'] = ok({ addresses: [], limit: 10 });
      answers['POST orders/summary'] = {
        status: 503,
        body: { code: 'ordering.check-unavailable' },
      };
      renderLive(liveCartOf(cartBody(line(2)), null));

      await waitFor(() => expect(called('POST', 'orders/summary').length).toBeGreaterThan(0));
      expect(within(main()).queryByText('Discounts')).toBeNull();
      expect(within(main()).getAllByText('A$25.00').length).toBeGreaterThan(0);
    });
  });

  describe('the GST line of a guest', () => {
    const withTax = (amount: string | null, quantity: number) => ({
      ...cartBody(line(quantity)),
      includedTax: amount === null ? null : aud(amount),
    });
    const gst = () => within(main()).queryByText('Includes GST')?.nextElementSibling ?? null;

    it("shows the server's figure, not a share of the total", () => {
      renderLive(liveCartOf(withTax('91', 2), null));
      expect(gst()?.textContent).toBe('A$0.91');
    });

    it('shows a zero for a cart of GST-free goods', () => {
      renderLive(liveCartOf(withTax('0', 2), null));
      expect(gst()?.textContent).toBe('A$0.00');
    });

    it('has no line when the server gives no figure, or is too old to send one', () => {
      renderLive(liveCartOf(withTax(null, 2), null));
      expect(gst()).toBeNull();
      cleanup();
      renderLive(liveCartOf(cartBody(line(2)), null));
      expect(gst()).toBeNull();
    });

    it('shows no old figure after a change: a placeholder, then the new one', async () => {
      let answer: () => void = () => undefined;
      const held = new Promise<void>((resolve) => (answer = resolve));
      answers['PUT cart/items/' + LINE] = ok({ lineId: LINE, quantity: 3, changed: true });
      answers['GET cart'] = ok(withTax('137', 3));
      renderLive(liveCartOf(withTax('91', 2), null));
      const send = fetchMock.getMockImplementation()!;
      fetchMock.mockImplementation(async (url, init) => {
        if (init?.method === 'PUT') await held;
        return send(url, init);
      });
      try {
        fireEvent.click(await screen.findByRole('button', { name: 'Increase quantity' }));
        await waitFor(() => expect(shownQuantity()).toBe('3'));
        expect(gst()?.textContent).toBe('');
        expect(gst()?.querySelector('.sk')).not.toBeNull();
        answer();
        await waitFor(() => expect(gst()?.textContent).toBe('A$1.37'));
      } finally {
        fetchMock.mockImplementation(send);
      }
    });

    it('drops the line when the changed cart cannot be read', async () => {
      answers['PUT cart/items/' + LINE] = ok({ lineId: LINE, quantity: 3, changed: true });
      answers['GET cart'] = { status: 503, body: { code: 'access.unavailable' } };
      renderLive(liveCartOf(withTax('91', 2), null));

      fireEvent.click(await screen.findByRole('button', { name: 'Increase quantity' }));

      await waitFor(() => expect(shownQuantity()).toBe('3'));
      await waitFor(() => expect(gst()).toBeNull());
    });
  });

  it('reads the cart in the browser when the server could not', async () => {
    answers['GET cart'] = ok(cartBody(line(1)));
    renderLive(null);

    expect(await within(main()).findByText('Lamb mince, 500 g')).toBeTruthy();
  });

  it('sends a quantity change for the line, as a guest without a token, then reads the cart', async () => {
    answers['PUT cart/items/' + LINE] = ok({ lineId: LINE, quantity: 3, changed: true });
    answers['GET cart'] = ok(cartBody(line(3)));
    renderLive(liveCartOf(cartBody(line(2)), null));

    fireEvent.click(await screen.findByRole('button', { name: 'Increase quantity' }));

    await waitFor(() => expect(called('GET', 'cart')).toHaveLength(1));
    const [put] = called('PUT', `cart/items/${LINE}`);
    expect(put?.body).toEqual({ quantity: 3 });
    expect(put?.headers['x-csrf-token']).toBeUndefined();
    expect(shownQuantity()).toBe('3');
  });

  it('removes the line when its last unit goes', async () => {
    answers['DELETE cart/items/' + LINE] = ok({ removed: true });
    answers['GET cart'] = ok(cartBody());
    renderLive(liveCartOf(cartBody(line(1)), null));

    fireEvent.click(await screen.findByRole('button', { name: 'Decrease quantity' }));

    await waitFor(() => expect(called('GET', 'cart')).toHaveLength(1));
    expect(called('DELETE', `cart/items/${LINE}`)).toHaveLength(1);
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Your cart is empty' }),
    ).toBeTruthy();
  });

  it('goes back to what the API holds when a change is refused', async () => {
    answers['PUT cart/items/' + LINE] = {
      status: 422,
      body: { code: 'cart.offer-not-purchasable' },
    };
    answers['GET cart'] = ok(cartBody(line(2)));
    renderLive(liveCartOf(cartBody(line(2)), null));

    fireEvent.click(await screen.findByRole('button', { name: 'Increase quantity' }));

    await waitFor(() => expect(called('GET', 'cart')).toHaveLength(1));
    await waitFor(() => expect(shownQuantity()).toBe('2'));
  });

  it('lists the lines that cannot be bought, and removes one', async () => {
    answers['DELETE cart/items/' + LINE_B] = ok({ removed: true });
    answers['GET cart'] = ok(cartBody(line(1)));
    renderLive(
      liveCartOf(
        cartBody(
          line(1),
          line(1, {
            lineId: LINE_B,
            offerId: OFFER_B,
            state: 'unavailable',
            reason: 'out-of-stock',
            unitPrice: null,
          }),
        ),
        null,
      ),
    );

    const section = (await screen.findByRole('heading', { name: /Not available right now/ }))
      .parentElement!;
    fireEvent.click(within(section).getByRole('button', { name: 'Remove Lamb mince, 500 g' }));

    await waitFor(() => expect(called('DELETE', `cart/items/${LINE_B}`)).toHaveLength(1));
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: /Not available right now/ })).toBeNull(),
    );
  });

  it('adds an offer of the product page by its sell unit', async () => {
    answers['POST cart/items'] = ok({ lineId: LINE, quantity: 1, changed: true });
    answers['GET cart'] = ok(cartBody(line(1)));
    const offer = {
      id: OFFER,
      variantId: VARIANT,
      price: { amount: 1250, currency: 'AUD' },
      seller: { name: 'Halal Corner' },
    } as unknown as ProductOffer;
    renderLive(liveCartOf(cartBody(), null), <BuyControl offer={offer} variant="wide" />);

    fireEvent.click(await screen.findByRole('button', { name: 'Add to cart' }));

    await waitFor(() => expect(called('GET', 'cart')).toHaveLength(1));
    expect(called('POST', 'cart/items')[0]?.body).toEqual({
      offerId: OFFER,
      variantId: VARIANT,
      quantity: 1,
    });
    expect(within(main()).getByText('1')).toBeTruthy();
  });

  it('keeps the unit at its own price when an offer on sale is added', async () => {
    answers['POST cart/items'] = ok({ lineId: LINE, quantity: 1, changed: true });
    answers['GET cart'] = { status: 503 };
    const offer = {
      id: OFFER,
      variantId: VARIANT,
      price: { amount: 1000, currency: 'AUD' },
      cartPrice: { amount: 1250, currency: 'AUD' },
      seller: { name: 'Halal Corner' },
    } as unknown as ProductOffer;
    renderLive(
      liveCartOf(cartBody(), null),
      <>
        <Header delivery={{ label: 'Brisbane', postcode: '4000' } as never} />
        <BuyControl offer={offer} variant="wide" />
      </>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Add to cart' }));
    await waitFor(() =>
      expect(document.querySelector('.cartpill .ct')?.textContent).toBe('A$12.50'),
    );
  });
});

describe('saved for later, signed in', () => {
  it('moves a line to the account list through the API and back', async () => {
    const savedBody = {
      items: [
        {
          ...line(1),
          savedId: SAVED,
          savedAt: '2026-10-27T00:00:00Z',
          sellerId: SELLER,
          sellerName: 'Halal Corner',
        },
      ],
    };
    answers = {
      'GET identity/customer/session': session,
      'GET customers/me/addresses': ok({ addresses: [], limit: 10 }),
      'GET cart/saved': ok({ items: [] }),
      'POST cart/saved': ok({ savedId: SAVED }),
      'GET cart': ok(cartBody()),
      [`POST cart/saved/${SAVED}/move-to-cart`]: ok({ lineId: LINE, quantity: 1 }),
    };
    renderLive(liveCartOf(cartBody(line(1)), null));
    await waitFor(() => expect(called('GET', 'cart/saved')).toHaveLength(1));
    answers['GET cart/saved'] = ok(savedBody);

    fireEvent.click(
      await screen.findByRole('button', { name: 'Save Lamb mince, 500 g for later' }),
    );

    await waitFor(() => expect(called('GET', 'cart/saved')).toHaveLength(2));
    const [save] = called('POST', 'cart/saved');
    expect(save?.body).toEqual({ lineId: LINE });
    expect(save?.headers['x-csrf-token']).toBe('csrf-1');
    const saved = (await screen.findByRole('heading', { name: /Saved for later/ })).parentElement!;
    expect(within(saved).getByText('Halal Corner')).toBeTruthy();

    answers['GET cart'] = ok(cartBody(line(1)));
    answers['GET cart/saved'] = ok({ items: [] });
    fireEvent.click(within(saved).getByRole('button', { name: 'Move Lamb mince, 500 g to cart' }));

    await waitFor(() => expect(called('POST', `cart/saved/${SAVED}/move-to-cart`)).toHaveLength(1));
    expect(await screen.findByRole('heading', { level: 2, name: 'Halal Corner' })).toBeTruthy();
  });
});
