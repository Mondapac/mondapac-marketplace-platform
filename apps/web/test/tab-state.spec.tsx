// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { forgetCsrfToken } from '../src/account/customer-api.ts';
import { liveCartOf } from '../src/cart/live-cart.ts';
import { writeDraft } from '../src/checkout/checkout-draft.ts';
import { Confirmation, PaymentReturned } from '../src/checkout/payment-result.tsx';
import { PROGRESS_DELAY_MS } from '../src/shell/navigation-progress.tsx';
import { ShellProgress } from '../src/shell/shell-progress.tsx';
import {
  CART_WAIT_MS,
  CHECKOUT_GIVE_UP_MS,
  StoreProvider,
  useStore,
} from '../src/shell/store-context.tsx';
import {
  ORDERED_LINES_MS,
  keepOrder,
  orderedLines,
  readGuestLists,
  readKeptOrder,
  readStockChanges,
} from '../src/shell/tab-state.ts';
import { SAMPLE_CART_SOURCE } from '../src/storefront/sample-cart.ts';
import type { CheckoutCustomer } from '../src/storefront/types.ts';

// Guest sign-up PR 4.1a: checkout is a document of its own, so going there and back starts the store
// again. A new document here is a new render in the same tab (sessionStorage stays).

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

const OFFER = '0f8fad5b-d9cb-469f-a165-70867728950e';
const VARIANT = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const KEY = `${OFFER}:${VARIANT}`;
const SELLER = '886313e1-3b8a-5372-9b90-0c9aee199e5d';
const LINE = '6ec0bd7f-11c0-43da-975e-2a8ad9ebae0b';
const ORDER = '16fd2706-8baf-433b-82eb-8c7fada847da';
const JO: CheckoutCustomer = {
  firstName: 'Jo',
  fullName: 'Jo',
  email: 'jo@example.com',
  addresses: [],
};

const cartBody = (quantity: number) => ({
  groups: [
    {
      sellerId: SELLER,
      sellerName: 'Halal Corner',
      minimumOrder: { state: 'none', minimum: null },
      lines: [
        {
          lineId: LINE,
          offerId: OFFER,
          variantId: VARIANT,
          quantity,
          state: 'buyable',
          unitPrice: { amount: '1250', currency: 'AUD' },
          availability: { status: 'in-stock', onlyLeft: null },
          display: { productName: 'Lamb mince' },
        },
      ],
    },
  ],
});
const live = (quantity: number) => liveCartOf(cartBody(quantity), null)!;

type Answer = { status: number; body?: unknown };
const signedOut: Answer = { status: 401, body: { code: 'access.unauthenticated' } };
const signedIn: Answer = {
  status: 200,
  body: { email: JO.email, displayName: 'Jo', csrfToken: 'csrf-1' },
};
let answers: Record<string, Answer | Promise<Answer>>;
let calls: { readonly call: string; readonly keepalive: boolean | undefined }[];
const asked = (call: string) => calls.filter((c) => c.call === call).length;

beforeEach(() => {
  calls = [];
  answers = {
    'GET identity/customer/session': signedOut,
    'GET customers/me/addresses': { status: 200, body: { addresses: [] } },
    'GET cart': { status: 200, body: cartBody(1) },
  };
  forgetCsrfToken();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const call = `${init?.method ?? 'GET'} ${url.replace(/^\/api\//, '')}`;
      calls.push({ call, keepalive: init?.keepalive });
      const { status, body } = (await answers[call]) ?? { status: 404, body: {} };
      return new Response(JSON.stringify(body ?? {}), { status });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

let store: ReturnType<typeof useStore>;
function Probe() {
  store = useStore();
  return null;
}
/** A new document of the same tab. */
async function open(
  props: Partial<Parameters<typeof StoreProvider>[0]> = {},
  children: React.ReactNode = null,
) {
  cleanup();
  await act(async () => {
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <StoreProvider live initialLiveCart={live(1)} {...props}>
          <Probe />
          {children}
        </StoreProvider>
      </NextIntlClientProvider>,
    );
    await Promise.resolve();
  });
}

describe('what a tab keeps between the shop and checkout', () => {
  it("keeps a guest's saved items, and nothing of them once signed in", async () => {
    await open();
    await waitFor(() => expect(store.sessionReady).toBe(true));
    act(() => store.saveForLater(KEY));
    await waitFor(() => expect(Object.keys(readGuestLists().saved)).toEqual([KEY]));

    await open();
    expect(store.saved).toEqual([KEY]);
    expect(store.cartSource.items[KEY]?.name).toBe('Lamb mince');

    answers['GET identity/customer/session'] = signedIn;
    answers['GET cart/saved'] = { status: 200, body: { items: [] } };
    await open();
    await waitFor(() => expect(store.customer).not.toBeNull());
    expect(readGuestLists().saved).toEqual({});
  });

  it('keeps what Pay lowered until the cart page has it dismissed', async () => {
    await open();
    act(() => store.setStockChanges([{ item: 'Lamb mince', was: 3, now: 1 }]));
    await open();
    expect(store.stockChanges).toEqual([{ item: 'Lamb mince', was: 3, now: 1 }]);
    act(() => store.setStockChanges(null));
    expect(readStockChanges()).toBeNull();
  });

  it('keeps the cart of the sample preview, which has no API', async () => {
    await open({ live: false, initialLiveCart: null, cartSource: SAMPLE_CART_SOURCE });
    const item = SAMPLE_CART_SOURCE.items.brisket!;
    act(() => store.add('brisket', item.price, 12));
    await open({ live: false, initialLiveCart: null, cartSource: SAMPLE_CART_SOURCE });
    expect(store.cart.brisket).toMatchObject({ quantity: 1, unitPrice: item.price });
  });

  it('drops entries that are not as written', () => {
    window.sessionStorage.setItem(
      'sf-guest-lists',
      JSON.stringify({ saved: { a: { name: 'x' }, b: null }, units: { c: -1, d: 'x' } }),
    );
    expect(readGuestLists()).toEqual({ saved: {}, units: {} });
    window.sessionStorage.setItem('sf-stock-changes', '{');
    expect(readStockChanges()).toBeNull();
    window.sessionStorage.setItem('sf-placed-order', JSON.stringify({ orderId: '../x', at: 1 }));
    expect(readKeptOrder()).toBeNull();
  });
});

describe('a cart change on its way when the buyer goes to checkout', () => {
  it('waits for the answer, and goes at once when nothing is on its way', async () => {
    await open();
    const go = vi.fn();
    act(() => store.whenCartSent(go));
    expect(go).toHaveBeenCalledTimes(1);

    let answer!: (a: Answer) => void;
    answers[`PUT cart/items/${LINE}`] = new Promise((resolve) => (answer = resolve));
    act(() => store.add(KEY, { amount: 1250, currency: 'AUD' }, 12));
    act(() => store.whenCartSent(go));
    await act(async () => Promise.resolve());
    expect(go).toHaveBeenCalledTimes(1);
    answers['GET cart'] = { status: 200, body: cartBody(2) };
    await act(() => Promise.resolve(answer({ status: 200, body: {} })));
    await waitFor(() => expect(go).toHaveBeenCalledTimes(2));
    expect(calls.find((c) => c.call.startsWith('PUT cart/items/'))?.keepalive).toBe(true);
    expect(calls.find((c) => c.call === 'GET cart')?.keepalive).toBeUndefined();
  });

  it('drops the move to checkout when the buyer does something else meanwhile', async () => {
    await open();
    let answer!: (a: Answer) => void;
    answers[`PUT cart/items/${LINE}`] = new Promise((resolve) => (answer = resolve));
    act(() => store.add(KEY, { amount: 1250, currency: 'AUD' }, 12));
    const go = vi.fn();
    act(() => store.whenCartSent(go));
    expect(store.openingCheckout).toBe(true);
    act(() => document.body.click());
    expect(store.openingCheckout).toBe(false);
    await act(() => Promise.resolve(answer({ status: 200, body: {} })));
    await waitFor(() => expect(asked('GET cart')).toBe(1));
    expect(go).not.toHaveBeenCalled();
  });

  it('shows that checkout is on its way until its document comes', async () => {
    await open({}, <ShellProgress />);
    vi.useFakeTimers();
    const bar = () => screen.queryByTestId('nav-progress');
    const go = vi.fn();
    const press = () => act(() => store.whenCartSent(go));
    const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
    const follow = (href: string, init: MouseEventInit = {}) => {
      const link = document.body.appendChild(document.createElement('a'));
      link.href = href;
      // As the router's own links: the browser does not go there itself.
      link.addEventListener('click', (event) => event.preventDefault());
      act(() => {
        link.dispatchEvent(
          new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init }),
        );
      });
      link.remove();
    };
    const shown = (persisted: boolean) =>
      Object.assign(new Event('pageshow'), { persisted }) as PageTransitionEvent;

    press();
    expect(go).toHaveBeenCalledTimes(1);
    expect(store.openingCheckout).toBe(true);
    expect(bar()).toBeNull();
    await wait(PROGRESS_DELAY_MS);
    expect(bar()).not.toBeNull();
    // Another click does not take the move back, so it is still shown.
    act(() => document.body.click());
    expect(store.openingCheckout).toBe(true);
    // Nor does a link that opens elsewhere or stays on this page.
    follow('/p/lamb', { ctrlKey: true });
    follow('#reviews');
    // The first `pageshow` of a page is no return to it.
    act(() => void window.dispatchEvent(shown(false)));
    expect(store.openingCheckout).toBe(true);
    // Back to this page as the browser kept it.
    act(() => void window.dispatchEvent(shown(true)));
    expect(store.openingCheckout).toBe(false);
    expect(bar()).toBeNull();
    press();
    act(() => void window.dispatchEvent(new PopStateEvent('popstate')));
    expect(store.openingCheckout).toBe(false);

    // A link pressed meanwhile goes to its own page, with the bar.
    press();
    follow('/p/lamb');
    expect(store.openingCheckout).toBe(false);
    await wait(PROGRESS_DELAY_MS);
    expect(bar()).not.toBeNull();

    // A document that never comes.
    press();
    await wait(CHECKOUT_GIVE_UP_MS);
    expect(store.openingCheckout).toBe(false);
    expect(bar()).toBeNull();
    expect(go).toHaveBeenCalledTimes(4);
  });

  it('stays busy from the wait for the cart until checkout comes', async () => {
    await open();
    let answer!: (a: Answer) => void;
    answers[`PUT cart/items/${LINE}`] = new Promise((resolve) => (answer = resolve));
    act(() => store.add(KEY, { amount: 1250, currency: 'AUD' }, 12));
    const go = vi.fn();
    act(() => store.whenCartSent(go));
    expect(store.openingCheckout).toBe(true);
    await act(() => Promise.resolve(answer({ status: 200, body: {} })));
    await waitFor(() => expect(go).toHaveBeenCalledTimes(1));
    expect(store.openingCheckout).toBe(true);
  });

  it('never holds the buyer longer than the limit, and goes once', async () => {
    await open();
    vi.useFakeTimers();
    let answer!: (a: Answer) => void;
    answers[`PUT cart/items/${LINE}`] = new Promise((resolve) => (answer = resolve));
    act(() => store.add(KEY, { amount: 1250, currency: 'AUD' }, 12));
    const go = vi.fn();
    act(() => store.whenCartSent(go));
    await act(() => vi.advanceTimersByTimeAsync(CART_WAIT_MS));
    expect(go).toHaveBeenCalledTimes(1);
    await act(async () => {
      answer({ status: 200, body: {} });
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(go).toHaveBeenCalledTimes(1);
  });

  it('reads the cart again in the next document when a page left before the answer', async () => {
    await open();
    answers[`PUT cart/items/${LINE}`] = new Promise(() => undefined);
    act(() => store.add(KEY, { amount: 1250, currency: 'AUD' }, 12));
    window.dispatchEvent(new Event('pagehide'));
    answers['GET cart'] = { status: 200, body: cartBody(2) };
    calls = [];
    await open();
    await waitFor(() => expect(store.cart[KEY]?.quantity).toBe(2));
    calls = [];
    await open({ initialLiveCart: live(2) });
    await waitFor(() => expect(store.sessionReady).toBe(true));
    expect(asked('GET cart')).toBe(0);
  });
});

describe('who is signed in', () => {
  it('shows the customer the server read, and drops one whose session has ended', async () => {
    let answer!: (a: Answer) => void;
    answers['GET identity/customer/session'] = new Promise((resolve) => (answer = resolve));
    await open({ initialCustomer: JO });
    expect(store.customer).toEqual(JO);
    await act(() => Promise.resolve(answer(signedOut)));
    await waitFor(() => expect(store.customer).toBeNull());
  });

  it('keeps that customer when the browser gets no answer', async () => {
    answers['GET identity/customer/session'] = { status: 503, body: {} };
    await open({ initialCustomer: JO });
    await waitFor(() => expect(store.sessionReady).toBe(true));
    expect(store.customer).toEqual(JO);
  });
});

describe("an account's saved items", () => {
  const withList = async () => {
    answers['GET identity/customer/session'] = signedIn;
    answers['GET cart/saved'] = {
      status: 200,
      body: { items: [{ savedId: ORDER, ...cartBody(1).groups[0]!.lines[0]! }] },
    };
    await open({ initialCustomer: JO });
    await waitFor(() => expect(store.saved).toEqual([KEY]));
  };

  it('are not kept as a guest list when the session ends at Pay', async () => {
    await withList();
    act(() => store.setCustomer(null));
    expect(readGuestLists().saved).toEqual({});
  });

  it('leave a page shown again after a log out in checkout', async () => {
    await withList();
    answers['GET identity/customer/session'] = signedOut;
    await act(async () => {
      window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
      await Promise.resolve();
    });
    await waitFor(() => expect(store.customer).toBeNull());
    expect(store.saved).toEqual([]);
    expect(readGuestLists().saved).toEqual({});
  });
});

describe('a page the browser shows again as it was left', () => {
  const shown = (persisted: boolean) =>
    act(async () => {
      window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted }));
      await Promise.resolve();
    });

  it('reads the cart, the log-in and the checkout picks again', async () => {
    await open();
    await waitFor(() => expect(store.sessionReady).toBe(true));
    // Meanwhile, in the checkout document of this tab.
    answers['GET identity/customer/session'] = signedIn;
    answers['GET cart'] = { status: 200, body: { groups: [] } };
    writeDraft({
      notes: { [SELLER]: 'ring twice' },
      deliveryWish: {},
      discount: { code: 'EID10', percentOff: 0 },
      leftWith: null,
    });
    await shown(false);
    expect(store.cart[KEY]?.quantity).toBe(1);
    await shown(true);
    await waitFor(() => expect(store.customer?.email).toBe(JO.email));
    await waitFor(() => expect(store.cart).toEqual({}));
    expect(store.notes).toEqual({ [SELLER]: 'ring twice' });
    expect(store.discount?.code).toBe('EID10');
  });
});

describe('the order just placed', () => {
  it('hides an order that took the last of the stock too', async () => {
    const more = '11111111-1111-4111-8111-111111111111';
    answers['GET identity/customer/session'] = signedIn;
    const body = cartBody(1);
    const [line] = body.groups[0]!.lines;
    body.groups[0]!.lines.push({
      ...line!,
      lineId: more,
      variantId: more,
      quantity: 2,
      state: 'out-of-stock',
    });
    const initialLiveCart = liveCartOf(body, null)!;
    expect(initialLiveCart.unavailable).toHaveLength(1);
    // The bank's return page is the first to read the cart after the order.
    await open(
      { initialCustomer: JO, initialLiveCart },
      <PaymentReturned reference={null} orderId={ORDER} />,
    );
    expect(store.unavailable).toEqual([]);
    await open({ initialCustomer: JO, initialLiveCart });
    expect(store.cart).toEqual({});
    expect(store.unavailable).toEqual([]);
  });

  it('keeps its lines out of the next document while the API still has them', async () => {
    answers['GET identity/customer/session'] = signedIn;
    await open({ initialCustomer: JO });
    act(() => store.cartOrdered(ORDER));
    expect(store.cart).toEqual({});
    expect(readKeptOrder()).toMatchObject({ orderId: ORDER, lines: { [LINE]: 1 } });

    await open();
    expect(store.cart).toEqual({});
    // The buyer put another one in: that line is theirs again.
    await open({ initialLiveCart: live(2) });
    expect(store.cart[KEY]?.quantity).toBe(2);
    // The payment failed after all.
    act(() => store.cartNotOrdered());
    await open();
    expect(store.cart[KEY]?.quantity).toBe(1);
  });

  it('never hides a line beside others: checkout prices the whole cart', async () => {
    keepOrder(ORDER, { [LINE]: 1 });
    const body = cartBody(1);
    const [line] = body.groups[0]!.lines;
    const more = '11111111-1111-4111-8111-111111111111';
    body.groups[0]!.lines.push({ ...line!, lineId: more, variantId: more });
    await open({ initialLiveCart: liveCartOf(body, null)! });
    expect(Object.keys(store.cart)).toHaveLength(2);
  });

  it('shows the same item, bought again, in the quantity of the order', async () => {
    await open({ initialCustomer: JO });
    act(() => store.cartOrdered(ORDER));
    act(() => store.add(KEY, { amount: 1250, currency: 'AUD' }, 12));
    await waitFor(() => expect(asked('GET cart')).toBe(1));
    await act(async () => Promise.resolve());
    expect(store.cart[KEY]?.quantity).toBe(1);
    expect(readKeptOrder()?.orderId).toBe(ORDER);
  });

  it('gives the cart back when the order was cancelled meanwhile', async () => {
    keepOrder(ORDER, { [LINE]: 1 });
    answers['GET identity/customer/session'] = signedIn;
    answers[`GET orders/${ORDER}`] = { status: 200, body: { status: 'cancelled' } };
    await open({ initialCustomer: JO });
    await waitFor(() => expect(store.cart[KEY]?.quantity).toBe(1));
  });

  it('keeps saying that the payment failed, after a reload too', async () => {
    keepOrder(ORDER, { [LINE]: 1 });
    answers['GET identity/customer/session'] = signedIn;
    answers[`GET orders/${ORDER}`] = { status: 200, body: { status: 'cancelled' } };
    await open({ initialCustomer: JO }, <Confirmation />);
    const again = () => screen.queryByRole('heading', { name: messages.checkout['try-again'] });
    await waitFor(() => expect(again()).not.toBeNull());
    await waitFor(() => expect(readKeptOrder()).toBeNull());
    await waitFor(() => expect(store.cart[KEY]?.quantity).toBe(1));
    expect(again()).not.toBeNull();
  });

  it('stops hiding after a while, and forgets the order at log out', async () => {
    keepOrder(ORDER, { [LINE]: 1 });
    expect(orderedLines(Date.now() + ORDERED_LINES_MS - 1000)).toEqual({ [LINE]: 1 });
    expect(orderedLines(Date.now() + ORDERED_LINES_MS + 1000)).toEqual({});
    answers['POST identity/customer/sign-out'] = { status: 204 };
    answers['GET identity/customer/session'] = signedIn;
    await open({ initialCustomer: JO });
    await waitFor(() => expect(store.sessionReady).toBe(true));
    vi.mocked(fetch).mockResolvedValueOnce(new Response('{}', { status: 200 }));
    await act(async () => {
      await store.signOut();
    });
    expect(store.customer).toBeNull();
    expect(readKeptOrder()).toBeNull();
  });

  it('is thanked for again on a return to the confirmation, by its id alone', async () => {
    keepOrder(ORDER, {});
    answers['GET identity/customer/session'] = signedIn;
    answers[`GET orders/${ORDER}`] = {
      status: 200,
      body: { status: 'confirmed', reference: 'MP-7K3D-9QXA', parts: [] },
    };
    await open({ initialCustomer: JO }, <Confirmation />);
    expect(screen.queryByText(messages.checkout['no-order'])).toBeNull();
    expect(
      await screen.findByText('Thank you, Jo. Your order is placed.', {}, { timeout: 3000 }),
    ).toBeTruthy();
    expect(await screen.findByText(/^Order .*MP-7K3D-9QXA.* is confirmed\./u)).toBeTruthy();
    expect(screen.queryByText(/nothing is charged/u)).toBeNull();
  });

  it('says there is no order in a tab that placed none', async () => {
    await open({ initialCustomer: JO }, <Confirmation />);
    expect(screen.getByText(messages.checkout['no-order'])).toBeTruthy();
  });

  it('empties the cart on the return from a bank check, and keeps only an order that waits', async () => {
    answers['GET identity/customer/session'] = signedIn;
    await open({ initialCustomer: JO }, <PaymentReturned reference="MP-7K3D-9QXA" />);
    expect(store.cart).toEqual({});
    expect(readKeptOrder()).toBeNull();
    await open(
      { initialCustomer: JO },
      <PaymentReturned reference="MP-7K3D-9QXA" orderId={ORDER} />,
    );
    expect(readKeptOrder()).toMatchObject({ orderId: ORDER, lines: { [LINE]: 1 } });
    // Shown again later: a new cart is not that order's.
    keepOrder(ORDER, {});
    await open(
      { initialCustomer: JO },
      <PaymentReturned reference="MP-7K3D-9QXA" orderId={ORDER} />,
    );
    expect(readKeptOrder()?.lines).toEqual({});
  });
});
