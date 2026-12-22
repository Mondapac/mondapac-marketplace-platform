// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { forgetCsrfToken } from '../src/account/customer-api.ts';
import { cardOf, replyOf } from '../src/assistant/assistant.ts';
import {
  BasketProposalCardView,
  CartActionCardView,
  CartSummaryCardView,
} from '../src/assistant/cart-card-views.tsx';
import { forgetFoodNames } from '../src/assistant/basket-diet.tsx';
import {
  basketProposalOf,
  cartActionOf,
  cartSummaryOf,
  type BasketProposalView,
  type CartAction,
} from '../src/assistant/cart-cards.ts';
import { liveCartOf } from '../src/cart/live-cart.ts';
import { StoreProvider } from '../src/shell/store-context.tsx';

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
}));
vi.mock('../src/checkout/actions.ts', () => ({}));

const U = (n: number) => `0192f000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const OFFER = U(1);
const PRODUCT = U(2);
const SELLER = U(3);
const OTHER_SELLER = U(4);
const VARIANT = U(5);
const VARIANT_B = U(6);
const LINE = U(7);
const aud = (amount: string) => ({ amount, currency: 'AUD' });

const unit = (extra: object = {}) => ({
  variantId: VARIANT,
  label: '500 g',
  price: aud('1250'),
  taxInclusive: true,
  maxQuantity: 6,
  lineId: null,
  inCart: 0,
  addable: 6,
  ...extra,
});
const actionBody = (extra: object = {}) => ({
  kind: 'cart-action',
  action: 'add',
  offerId: OFFER,
  productId: PRODUCT,
  sellerId: SELLER,
  sellerName: 'Halal Corner',
  name: 'Lamb mince',
  lineId: null,
  currentQuantity: null,
  quantity: 2,
  limited: false,
  cartFull: false,
  units: [unit()],
  cartMode: 'multi-store',
  otherStore: false,
  ...extra,
});

describe('parsing the cart cards', () => {
  it("reads a cart-action card and keeps the server's numbers", () => {
    const card = cartActionOf(actionBody());
    expect(card).toMatchObject({ action: 'add', quantity: 2, cartMode: 'multi-store' });
    expect(card?.units[0]?.price).toEqual({ amount: 1250, currency: 'AUD' });
  });

  it('never takes "unknown" for "safe" in single-store mode', () => {
    expect(
      cartActionOf(actionBody({ cartMode: 'single-store', otherStore: null }))?.otherStore,
    ).toBeNull();
    expect(
      cartActionOf(actionBody({ cartMode: 'single-store', otherStore: 'no' }))?.otherStore,
    ).toBeNull();
  });

  it.each([
    ['an id that is not a UUID', { offerId: '../cart' }],
    ['an unknown action', { action: 'buy-now' }],
    ['no units', { units: [] }],
    ['a unit with a bad variant id', { units: [unit({ variantId: 'x/y' })] }],
    ['a unit with a bad line id', { units: [unit({ lineId: '../x' })] }],
    ['an unknown cart mode', { cartMode: 'any' }],
    ['a set-quantity without a line', { action: 'set-quantity', lineId: null }],
    ['a zero add', { quantity: 0 }],
    ['a negative quantity', { quantity: -1 }],
  ])('drops a cart-action card with %s', (_name, extra) => {
    expect(cartActionOf(actionBody(extra))).toBeNull();
  });

  it('drops a bad price but keeps the card', () => {
    const card = cartActionOf(
      actionBody({ units: [unit({ price: { amount: '-1', currency: 'AUD' } })] }),
    );
    expect(card?.units[0]?.price).toBeNull();
  });

  const cartBody = (extra: object = {}) => ({
    kind: 'cart',
    lineCount: 1,
    total: aud('2500'),
    groups: [
      {
        sellerId: SELLER,
        sellerName: 'Halal Corner',
        subtotal: aud('2500'),
        minimumOrder: { state: 'below-minimum', minimum: aud('4000') },
        lines: [
          {
            lineId: LINE,
            offerId: OFFER,
            variantId: VARIANT,
            productId: PRODUCT,
            name: 'Lamb mince',
            variantLabel: '500 g',
            quantity: 2,
            state: 'buyable',
            unitPrice: aud('1250'),
            maxQuantity: 6,
          },
        ],
      },
    ],
    ...extra,
  });

  it('reads a cart card and drops one with a bad line state', () => {
    expect(cartSummaryOf(cartBody())?.groups[0]?.lines[0]?.quantity).toBe(2);
    const bad = cartBody();
    (bad.groups[0]!.lines[0] as { state: string }).state = 'gone';
    expect(cartSummaryOf(bad)).toBeNull();
  });

  const option = (extra: object = {}) => ({
    offerId: OFFER,
    productId: PRODUCT,
    sellerId: SELLER,
    sellerName: 'Halal Corner',
    name: 'Lamb mince 500 g',
    variantId: VARIANT,
    price: aud('1250'),
    priceFrom: false,
    taxInclusive: true,
    quantity: 2,
    sizeNote: 'exact',
    ...extra,
  });
  const basketBody = (extra: object = {}) => ({
    kind: 'basket-proposal',
    proposal: {
      mode: 'multi-store',
      goal: 'best-match',
      itemCount: 3,
      stores: [
        {
          sellerId: SELLER,
          sellerName: 'Halal Corner',
          lines: [
            {
              ...option(),
              itemIndex: 0,
              text: 'lamb mince 1 kg',
              lineTotal: aud('2500'),
              alternatives: [
                option({
                  offerId: U(11),
                  name: 'Lamb mince 1 kg',
                  price: aud('2300'),
                  quantity: 1,
                }),
              ],
            },
          ],
          subtotal: aud('2500'),
          subtotalIsFrom: false,
        },
      ],
      uncertain: [
        {
          itemIndex: 1,
          text: 'rice',
          options: [option({ offerId: U(12), name: 'Basmati rice', quantity: null })],
        },
      ],
      notFound: [{ itemIndex: 2, text: 'saffron', reason: 'not-found' }],
      alternativeStores: [],
      total: aud('2500'),
      totalIsFrom: false,
      deliveryShownAtCheckout: true,
      ...extra,
    },
  });

  it('reads the pack ceiling of a basket option and leaves it empty when absent', () => {
    const body = basketBody();
    expect(basketProposalOf(body)?.stores[0]?.lines[0]?.maxQuantity).toBeNull();
    const line = (body.proposal as { stores: { lines: object[] }[] }).stores[0]!.lines[0]!;
    Object.assign(line, { maxQuantity: 4 });
    expect(basketProposalOf(body)?.stores[0]?.lines[0]?.maxQuantity).toBe(4);
  });

  it('reads a basket proposal', () => {
    const card = basketProposalOf(basketBody());
    expect(card?.stores[0]?.lines[0]?.wish).toBe('lamb mince 1 kg');
    expect(card?.notFound[0]?.wish).toBe('saffron');
  });

  it('reads a proposal whose server sends no variant id (it cannot be added then)', () => {
    const body = basketBody();
    delete (body.proposal.stores[0]!.lines[0] as { variantId?: string }).variantId;
    expect(basketProposalOf(body)?.stores[0]?.lines[0]?.variantId).toBeNull();
  });

  it.each([
    ['a bad mode', { mode: 'x' }],
    ['a bad not-found reason', { notFound: [{ itemIndex: 0, text: 'a', reason: 'gone' }] }],
    ['a bad total', { total: { amount: 'abc', currency: 'AUD' } }],
  ])('drops a proposal with %s', (_name, extra) => {
    expect(basketProposalOf(basketBody(extra) as never)).toBeNull();
  });

  const diet = (extra: object = {}) => ({
    allergens: [
      { code: 'peanut', level: 'allergy', source: 'conversation' },
      { code: 'milk', level: 'preference', source: 'profile' },
    ],
    diets: [{ code: 'vegetarian', source: 'profile' }],
    relaxed: ['sesame'],
    excludedNotRecorded: 3,
    excludedNotMatching: 1,
    filteredLines: [0],
    profile: 'used',
    checkLabel: true,
    ...extra,
  });

  it('reads the diet filter of a basket, and none when there is no filter', () => {
    expect(basketProposalOf(basketBody())?.diet).toBeNull();
    expect(basketProposalOf({ ...basketBody(), diet: diet() })?.diet).toEqual({
      allergens: [
        { code: 'peanut', level: 'allergy', source: 'conversation' },
        { code: 'milk', level: 'preference', source: 'profile' },
      ],
      diets: [{ code: 'vegetarian', source: 'profile' }],
      relaxed: ['sesame'],
      excludedNotRecorded: 3,
      excludedNotMatching: 1,
      profile: 'used',
    });
  });

  it.each([
    ['no label line', { checkLabel: false }],
    ['a bad level', { allergens: [{ code: 'peanut', level: 'mild', source: 'profile' }] }],
    ['a bad code', { diets: [{ code: '<b>x</b>', source: 'profile' }] }],
    ['a bad count', { excludedNotRecorded: -1 }],
    ['a bad profile state', { profile: 'maybe' }],
  ])('drops the whole basket when its diet filter has %s', (_name, extra) => {
    expect(basketProposalOf({ ...basketBody(), diet: diet(extra) })).toBeNull();
  });

  it('flows through cardOf and replyOf into their own lists', () => {
    expect(cardOf(actionBody())?.kind).toBe('cart-action');
    const frame = (event: string, data: unknown) =>
      `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    const reply = replyOf(
      frame('conversation', { id: 'c1' }) +
        frame('card', actionBody()) +
        frame('card', cartBody()) +
        frame('card', basketBody()) +
        frame('notice', { code: 'cart-sign-in' }) +
        frame('done', {}),
    );
    expect(reply?.cartActions).toHaveLength(1);
    expect(reply?.carts).toHaveLength(1);
    expect(reply?.baskets).toHaveLength(1);
    expect(reply?.notices).toEqual(['cart-sign-in']);
  });
});

// ---- the views, against the real cart routes -------------------------------------------------

interface Call {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}
type Answer = { status: number; body?: unknown };
let answers: Record<string, Answer>;
let calls: Call[];
const fetchMock = vi.fn((url: string, init?: RequestInit) => {
  const method = init?.method ?? 'GET';
  const path = url.replace(/^\/api\//, '');
  calls.push({
    method,
    path,
    body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
  });
  const { status, body } = answers[`${method} ${path}`] ?? {
    status: 404,
    body: { code: 'not-found' },
  };
  return Promise.resolve(
    new Response(JSON.stringify(body ?? {}), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );
});
const called = (method: string, path: string) =>
  calls.filter((c) => c.method === method && c.path === path);

beforeEach(() => {
  calls = [];
  answers = {
    'GET identity/customer/session': { status: 401, body: { code: 'access.unauthenticated' } },
    'POST cart/items': { status: 200, body: { lineId: LINE } },
    'GET cart': { status: 200, body: { groups: [], lineCount: 0 } },
  };
  forgetCsrfToken();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const wrap = (
  node: React.ReactNode,
  initial: ReturnType<typeof liveCartOf> | null = null,
  live = true,
) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider live={live} initialLiveCart={initial}>
        {node}
      </StoreProvider>
    </NextIntlClientProvider>,
  );

const action = (extra: object = {}): CartAction => cartActionOf(actionBody(extra))!;

const liveBody = (quantity: number) => ({
  groups: [
    {
      sellerId: SELLER,
      sellerName: 'Halal Corner',
      subtotal: aud(String(1250 * quantity)),
      minimumOrder: { state: 'none', minimum: null },
      lines: [
        {
          lineId: LINE,
          offerId: OFFER,
          variantId: VARIANT,
          quantity,
          state: 'buyable',
          reason: null,
          unitPrice: aud('1250'),
          previousPrice: null,
          availability: { status: 'in-stock', onlyLeft: null },
          display: {
            productId: null,
            productName: 'Lamb mince',
            variantLabel: null,
            imageId: null,
          },
        },
      ],
    },
  ],
  lineCount: 1,
});

describe('the cart-action card', () => {
  it('changes nothing until the buyer clicks, then adds the chosen quantity with the cart route', async () => {
    wrap(<CartActionCardView card={action()} />);
    expect(called('POST', 'cart/items')).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'One more' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add to cart' }));

    await waitFor(() => expect(called('POST', 'cart/items')).toHaveLength(1));
    expect(called('POST', 'cart/items')[0]?.body).toEqual({
      offerId: OFFER,
      variantId: VARIANT,
      quantity: 3,
    });
    expect(await screen.findByText(/Added to your cart/)).toBeTruthy();
  });

  it('stops the quantity at the most the cart accepts and says so', () => {
    wrap(
      <CartActionCardView
        card={action({ quantity: 6, limited: true, units: [unit({ addable: 4 })] })}
      />,
    );
    expect(screen.getByRole('status', { hidden: true })?.textContent).toBe('4');
    expect(screen.getByText('Up to 4 can be added')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'One more' }).hasAttribute('disabled')).toBe(true);
  });

  it('adds the unit the buyer picks when there are several', async () => {
    wrap(
      <CartActionCardView
        card={action({
          units: [unit(), unit({ variantId: VARIANT_B, label: '1 kg', price: aud('2300') })],
        })}
      />,
    );
    fireEvent.click(screen.getByRole('radio', { name: /1 kg/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Add to cart' }));
    await waitFor(() => expect(called('POST', 'cart/items')).toHaveLength(1));
    expect((called('POST', 'cart/items')[0]?.body as { variantId: string }).variantId).toBe(
      VARIANT_B,
    );
  });

  it('shows no button when the cart is full', () => {
    wrap(<CartActionCardView card={action({ cartFull: true, units: [unit({ addable: 0 })] })} />);
    expect(screen.queryByRole('button', { name: 'Add to cart' })).toBeNull();
    expect(screen.getByText(/cart is full/i)).toBeTruthy();
  });

  it('says plainly when the cart refuses the change, and offers another try', async () => {
    answers['POST cart/items'] = { status: 422, body: { code: 'cart.offer-not-purchasable' } };
    wrap(<CartActionCardView card={action()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add to cart' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toMatch(/did not accept/);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('sets a quantity and removes a line through the line routes', async () => {
    answers[`PUT cart/items/${LINE}`] = { status: 200, body: { lineId: LINE, quantity: 4 } };
    answers[`DELETE cart/items/${LINE}`] = { status: 200, body: { removed: true } };
    const set = action({
      action: 'set-quantity',
      lineId: LINE,
      currentQuantity: 2,
      quantity: 4,
      units: [unit({ lineId: LINE, inCart: 2 })],
    });
    wrap(<CartActionCardView card={set} />);
    fireEvent.click(screen.getByRole('button', { name: 'Update quantity' }));
    await waitFor(() => expect(called('PUT', `cart/items/${LINE}`)).toHaveLength(1));
    expect(called('PUT', `cart/items/${LINE}`)[0]?.body).toEqual({ quantity: 4 });
    cleanup();

    const remove = action({ action: 'remove', lineId: LINE, currentQuantity: 2, quantity: 0 });
    wrap(<CartActionCardView card={remove} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove from cart' }));
    await waitFor(() => expect(called('DELETE', `cart/items/${LINE}`)).toHaveLength(1));
  });

  it('takes the ceiling of a set-quantity card from the unit of its own line', () => {
    const other = unit({
      variantId: VARIANT_B,
      label: '1 kg',
      maxQuantity: 2,
      lineId: U(30),
      inCart: 1,
    });
    const card = action({
      action: 'set-quantity',
      lineId: LINE,
      currentQuantity: 2,
      quantity: 6,
      units: [other, unit({ lineId: LINE, inCart: 2, maxQuantity: 6 })],
    });
    wrap(<CartActionCardView card={card} />);
    expect(screen.getByRole('status', { hidden: true }).textContent).toBe('6');
  });

  it('asks first in single-store mode when the cart holds another store, and adds nothing yet', async () => {
    const otherBody = {
      groups: [
        {
          sellerId: OTHER_SELLER,
          sellerName: 'Other Market',
          subtotal: aud('1000'),
          minimumOrder: { state: 'none', minimum: null },
          lines: [
            {
              lineId: U(20),
              offerId: U(21),
              variantId: U(22),
              quantity: 1,
              state: 'buyable',
              reason: null,
              unitPrice: aud('1000'),
              previousPrice: null,
              availability: { status: 'in-stock', onlyLeft: null },
              display: {
                productId: null,
                productName: 'Dates',
                variantLabel: null,
                imageId: null,
              },
            },
          ],
        },
      ],
      lineCount: 1,
    };
    const other = liveCartOf(otherBody, null);
    // The widget reads the cart again before it decides: otherStore true or null is never "safe".
    answers['GET cart'] = { status: 200, body: otherBody };
    wrap(
      <CartActionCardView card={action({ cartMode: 'single-store', otherStore: true })} />,
      other,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Add to cart' }));
    expect(await screen.findByText(/one store at a time/)).toBeTruthy();
    expect(called('POST', 'cart/items')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Add to cart' })).toBeTruthy();
    expect(called('POST', 'cart/items')).toHaveLength(0);
  });

  it('marks an older card as out of date once the cart changes, and turns its button off', async () => {
    // The cart held 1 when the cards were shown; adding from the newer card makes it 2.
    answers['GET cart'] = { status: 200, body: liveBody(2) };
    wrap(
      <>
        <CartActionCardView card={action({ name: 'Older card' })} />
        <CartActionCardView card={action({ name: 'Newer card' })} />
      </>,
      liveCartOf(liveBody(1), null),
    );
    expect(screen.queryByText(/may be wrong/)).toBeNull();
    const [older, newer] = screen.getAllByRole('region');
    fireEvent.click(within(newer!).getByRole('button', { name: 'Add to cart' }));
    expect(await within(older!).findByText(/may be wrong/)).toBeTruthy();
    expect(
      within(older!).getByRole('button', { name: 'Add to cart' }).hasAttribute('disabled'),
    ).toBe(true);
    // The card that did the add says it is done, not out of date.
    expect(within(newer!).queryByText(/may be wrong/)).toBeNull();
    expect(await within(newer!).findByText(/Added to your cart/)).toBeTruthy();
  });

  it('does not call a card out of date when the cart is only read after the card is shown', async () => {
    // The server could not read the cart: the card shows first, the browser's read arrives later.
    answers['GET cart'] = { status: 200, body: liveBody(2) };
    wrap(<CartActionCardView card={action()} />);
    await waitFor(() => expect(called('GET', 'cart').length).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText(/may be wrong/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Add to cart' }).hasAttribute('disabled')).toBe(
      false,
    );
  });

  const summaryBody = {
    kind: 'cart',
    lineCount: 1,
    total: aud('1250'),
    groups: [
      {
        sellerId: SELLER,
        sellerName: 'Halal Corner',
        subtotal: aud('1250'),
        minimumOrder: { state: 'none', minimum: null },
        lines: [
          {
            lineId: LINE,
            offerId: OFFER,
            variantId: VARIANT,
            productId: PRODUCT,
            name: 'Lamb mince',
            variantLabel: null,
            quantity: 1,
            state: 'buyable',
            unitPrice: aud('1250'),
            maxQuantity: 6,
          },
        ],
      },
    ],
  };

  it('marks the cart summary card too, with the note only', async () => {
    answers['GET cart'] = { status: 200, body: liveBody(2) };
    wrap(
      <>
        <CartSummaryCardView card={cartSummaryOf(summaryBody)!} />
        <CartActionCardView card={action()} />
      </>,
      liveCartOf(liveBody(1), null),
    );
    const [summary, adder] = screen.getAllByRole('region');
    expect(within(summary!).queryByText(/may be wrong/)).toBeNull();
    fireEvent.click(within(adder!).getByRole('button', { name: 'Add to cart' }));
    expect(await within(summary!).findByText(/may be wrong/)).toBeTruthy();
  });

  it('offers no change on sample data', () => {
    wrap(<CartActionCardView card={action()} />, null, false);
    expect(screen.queryByRole('button', { name: 'Add to cart' })).toBeNull();
  });

  it('renders seller-entered text as text, never markup', () => {
    wrap(<CartActionCardView card={action({ name: '<img src=x onerror=alert(1)>' })} />);
    expect(document.querySelector('img')).toBeNull();
  });
});

describe('the cart card', () => {
  it('shows stores, lines and the totals the cart gave', () => {
    const card = cartSummaryOf({
      kind: 'cart',
      lineCount: 1,
      total: aud('2500'),
      groups: [
        {
          sellerId: SELLER,
          sellerName: 'Halal Corner',
          subtotal: aud('2500'),
          minimumOrder: { state: 'below-minimum', minimum: aud('4000') },
          lines: [
            {
              lineId: LINE,
              offerId: OFFER,
              variantId: VARIANT,
              productId: PRODUCT,
              name: 'Lamb mince',
              variantLabel: null,
              quantity: 2,
              state: 'buyable',
              unitPrice: aud('1250'),
              maxQuantity: 6,
            },
          ],
        },
      ],
    })!;
    wrap(<CartSummaryCardView card={card} />);
    expect(screen.getByText('Halal Corner')).toBeTruthy();
    expect(screen.getByText('Lamb mince')).toBeTruthy();
    expect(screen.getByText(/minimum order is A\$40\.00/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'View cart' }).getAttribute('href')).toBe('/cart');
  });
});

describe('the basket proposal card', () => {
  const proposal = (): BasketProposalView => {
    const option = (extra: object = {}) => ({
      offerId: OFFER,
      productId: PRODUCT,
      sellerId: SELLER,
      sellerName: 'Halal Corner',
      name: 'Lamb mince 500 g',
      variantId: VARIANT,
      price: aud('1250'),
      priceFrom: false,
      taxInclusive: true,
      quantity: 2,
      sizeNote: 'exact',
      ...extra,
    });
    return basketProposalOf({
      kind: 'basket-proposal',
      proposal: {
        mode: 'multi-store',
        goal: 'best-match',
        itemCount: 3,
        stores: [
          {
            sellerId: SELLER,
            sellerName: 'Halal Corner',
            lines: [
              {
                ...option(),
                itemIndex: 0,
                text: 'lamb mince 1 kg',
                lineTotal: aud('2500'),
                alternatives: [
                  option({
                    offerId: U(11),
                    name: 'Lamb mince 1 kg',
                    variantId: VARIANT_B,
                    price: aud('2300'),
                    quantity: 1,
                  }),
                ],
              },
            ],
            subtotal: aud('2500'),
            subtotalIsFrom: false,
          },
        ],
        uncertain: [
          {
            itemIndex: 1,
            text: 'rice',
            options: [
              option({
                offerId: U(12),
                name: 'Basmati rice',
                variantId: U(13),
                quantity: null,
                price: aud('900'),
              }),
            ],
          },
        ],
        notFound: [{ itemIndex: 2, text: 'saffron', reason: 'not-found' }],
        alternativeStores: [],
        total: aud('2500'),
        totalIsFrom: false,
        deliveryShownAtCheckout: true,
      },
    })!;
  };

  it('adds nothing until "Add all", then adds each picked line and leaves the unsure one out', async () => {
    wrap(<BasketProposalCardView card={proposal()} />);
    expect(called('POST', 'cart/items')).toHaveLength(0);
    expect(screen.getByText('saffron')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 of 3 items to cart' }));
    await waitFor(() => expect(called('POST', 'cart/items')).toHaveLength(1));
    expect(called('POST', 'cart/items')[0]?.body).toEqual({
      offerId: OFFER,
      variantId: VARIANT,
      quantity: 2,
    });
    expect(await screen.findByText(/1 item added/)).toBeTruthy();
  });

  it('adds an unsure line once the buyer chooses it, and honours the edited packs and a swap', async () => {
    wrap(<BasketProposalCardView card={proposal()} />);
    fireEvent.click(screen.getByRole('button', { name: /^Choose this/ }));
    const groups = screen.getAllByRole('group', { name: 'Quantity' });
    fireEvent.click(within(groups[0]!).getByRole('button', { name: 'One more' })); // lamb 2 -> 3
    fireEvent.click(screen.getAllByRole('button', { name: /^Use this/ })[0]!); // swap lamb for the 1 kg
    fireEvent.click(screen.getByRole('button', { name: 'Add 2 of 3 items to cart' }));
    await waitFor(() => expect(called('POST', 'cart/items')).toHaveLength(2));
    const bodies = called('POST', 'cart/items').map((c) => c.body);
    expect(bodies).toContainEqual({ offerId: U(11), variantId: VARIANT_B, quantity: 1 });
    expect(bodies).toContainEqual({ offerId: U(12), variantId: U(13), quantity: 1 });
  });

  it('never lets the packs pass the most the product allows', async () => {
    const card = proposal();
    const limited = {
      ...card,
      stores: card.stores.map((store) => ({
        ...store,
        lines: store.lines.map((line) => ({ ...line, maxQuantity: 1 })),
      })),
    } as BasketProposalView;
    wrap(<BasketProposalCardView card={limited} />);
    const group = screen.getAllByRole('group', { name: 'Quantity' })[0]!;
    // The planner proposed 2 packs but only 1 can be added: shown and sent as 1, and "+" is off.
    expect(within(group).getByRole('status').textContent).toBe('1');
    expect(within(group).getByRole('button', { name: 'One more' })).toHaveProperty(
      'disabled',
      true,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 of 3 items to cart' }));
    await waitFor(() => expect(called('POST', 'cart/items')).toHaveLength(1));
    expect(called('POST', 'cart/items')[0]?.body).toEqual({
      offerId: OFFER,
      variantId: VARIANT,
      quantity: 1,
    });
  });

  it('says why "+" is off when the ceiling is reached, and counts up to a ceiling of 3', () => {
    const card = proposal();
    const limited = {
      ...card,
      stores: card.stores.map((store) => ({
        ...store,
        lines: store.lines.map((line) => ({ ...line, quantity: 1, maxQuantity: 3 })),
      })),
    } as BasketProposalView;
    wrap(<BasketProposalCardView card={limited} />);
    const group = screen.getAllByRole('group', { name: 'Quantity' })[0]!;
    const more = within(group).getByRole('button', { name: 'One more' });
    expect(screen.queryByText(/The most you can add/)).toBeNull();
    fireEvent.click(more);
    fireEvent.click(more);
    expect(within(group).getByRole('status').textContent).toBe('3');
    expect(more).toHaveProperty('disabled', true);
    const note = screen.getByText('The most you can add is 3 packs.');
    expect(group.getAttribute('aria-describedby')).toBe(note.id);
  });

  it('leaves a product with nothing left to add out of the list and the total', () => {
    const card = proposal();
    const none = {
      ...card,
      stores: card.stores.map((store) => ({
        ...store,
        lines: store.lines.map((line) => ({ ...line, maxQuantity: 0 })),
      })),
    } as BasketProposalView;
    wrap(<BasketProposalCardView card={none} />);
    expect(screen.getByText(/cannot be added from here/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Add 0 of 3 items to cart/ })).toHaveProperty(
      'disabled',
      true,
    );
  });

  it('starts a swapped-to product from its own, lower ceiling', () => {
    const card = proposal();
    const swapped = {
      ...card,
      stores: card.stores.map((store) => ({
        ...store,
        lines: store.lines.map((line) => ({
          ...line,
          alternatives: line.alternatives.map((option) => ({
            ...option,
            quantity: 5,
            maxQuantity: 2,
          })),
        })),
      })),
    } as BasketProposalView;
    wrap(<BasketProposalCardView card={swapped} />);
    const group = screen.getAllByRole('group', { name: 'Quantity' })[0]!;
    fireEvent.click(within(group).getByRole('button', { name: 'One more' })); // lamb 2 -> 3
    fireEvent.click(screen.getAllByRole('button', { name: /^Use this/ })[0]!);
    const after = screen.getAllByRole('group', { name: 'Quantity' })[0]!;
    expect(within(after).getByRole('status').textContent).toBe('2');
    expect(within(after).getByRole('button', { name: 'One more' })).toHaveProperty(
      'disabled',
      true,
    );
  });

  it('marks the basket card once another card changes the cart, but not after its own add', async () => {
    answers['GET cart'] = { status: 200, body: liveBody(2) };
    wrap(
      <>
        <BasketProposalCardView card={proposal()} />
        <CartActionCardView card={action()} />
      </>,
      liveCartOf(liveBody(1), null),
    );
    const [basket, adder] = screen.getAllByRole('region');
    expect(within(basket!).queryByText(/may be wrong/)).toBeNull();
    fireEvent.click(within(adder!).getByRole('button', { name: 'Add to cart' }));
    expect(await within(basket!).findByText(/may be wrong/)).toBeTruthy();
    expect(
      within(basket!)
        .getByRole('button', { name: /^Add 1 of 3 items to cart/ })
        .hasAttribute('disabled'),
    ).toBe(true);
  });

  it('never marks a basket card for the cart changes of its own add', async () => {
    answers['GET cart'] = { status: 200, body: liveBody(2) };
    wrap(<BasketProposalCardView card={proposal()} />, liveCartOf(liveBody(1), null));
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 of 3 items to cart' }));
    await waitFor(() => expect(called('POST', 'cart/items')).toHaveLength(1));
    await screen.findByText(/1 item added/);
    expect(screen.queryByText(/may be wrong/)).toBeNull();
  });

  it('removing a line takes it out of the add', () => {
    wrap(<BasketProposalCardView card={proposal()} />);
    fireEvent.click(screen.getByRole('button', { name: /^Remove from list/ }));
    expect(
      screen
        .getByRole('button', { name: /^Add \d+ of \d+ items to cart/ })
        .hasAttribute('disabled'),
    ).toBe(true);
    expect(called('POST', 'cart/items')).toHaveLength(0);
  });

  it('cannot add a line the server sent no sell unit for', () => {
    const card = proposal();
    const noUnit: BasketProposalView = {
      ...card,
      stores: card.stores.map((s) => ({
        ...s,
        lines: s.lines.map((l) => ({ ...l, variantId: null })),
      })),
    };
    wrap(<BasketProposalCardView card={noUnit} />);
    expect(
      screen
        .getByRole('button', { name: /^Add \d+ of \d+ items to cart/ })
        .hasAttribute('disabled'),
    ).toBe(true);
  });

  it('reports the lines the cart refused and lets the buyer retry only those', async () => {
    answers['POST cart/items'] = { status: 422, body: { code: 'cart.offer-not-purchasable' } };
    wrap(<BasketProposalCardView card={proposal()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 of 3 items to cart' }));
    expect(await screen.findByText(/1 item was not added/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try the rest again' })).toBeTruthy();
  });

  it('does not let an old answer stand for an edited line, and ignores removed lines', async () => {
    answers['POST cart/items'] = { status: 422, body: { code: 'cart.offer-not-purchasable' } };
    wrap(<BasketProposalCardView card={proposal()} />);
    fireEvent.click(screen.getByRole('button', { name: /^Add 1 of 3 items to cart/ }));
    expect(await screen.findByText(/1 item was not added/)).toBeTruthy();
    // Removing the refused line clears the alert and the retry label.
    fireEvent.click(screen.getByRole('button', { name: /^Remove from list/ }));
    expect(screen.queryByText(/1 item was not added/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Try the rest again' })).toBeNull();
  });

  it('says so on a line the server sent no sell unit for', () => {
    const card = proposal();
    const noUnit: BasketProposalView = {
      ...card,
      stores: card.stores.map((s) => ({
        ...s,
        lines: s.lines.map((l) => ({ ...l, variantId: null })),
      })),
    };
    wrap(<BasketProposalCardView card={noUnit} />);
    expect(screen.getByText(/cannot be added from here/)).toBeTruthy();
  });

  it('groups lines under their store with its subtotal', () => {
    wrap(<BasketProposalCardView card={proposal()} />);
    expect(screen.getAllByText('Halal Corner')).not.toHaveLength(0);
    expect(screen.getByText('A$25.00', { selector: '.ascc-gh span' })).toBeTruthy();
  });
});

describe('the diet filter on the basket card', () => {
  const card = (dietExtra: object = {}): BasketProposalView =>
    basketProposalOf({
      kind: 'basket-proposal',
      diet: {
        allergens: [
          { code: 'peanut', level: 'allergy', source: 'profile' },
          { code: 'milk', level: 'preference', source: 'profile' },
        ],
        diets: [],
        relaxed: [],
        excludedNotRecorded: 2,
        excludedNotMatching: 1,
        filteredLines: [],
        profile: 'used',
        checkLabel: true,
        ...dietExtra,
      },
      proposal: {
        mode: 'multi-store',
        goal: 'best-match',
        itemCount: 1,
        stores: [],
        uncertain: [],
        notFound: [{ itemIndex: 0, text: 'bread', reason: 'not-found' }],
        alternativeStores: [],
        total: null,
        totalIsFrom: false,
        deliveryShownAtCheckout: true,
      },
    })!;

  beforeEach(() => {
    forgetFoodNames();
    answers['GET food-names'] = {
      status: 200,
      body: { allergens: { peanut: 'Peanut', milk: 'Milk' }, diets: {}, groups: {} },
    };
  });

  it('names the filters, says what was left out and why, and sends the buyer to the label', async () => {
    wrap(<BasketProposalCardView card={card()} onAsk={() => undefined} />);
    await waitFor(() => expect(screen.getByText(/No peanut/)).toBeTruthy());
    expect(screen.getByText(/No milk/)).toBeTruthy();
    expect(screen.getByText(/1 product was left out because its recorded food/)).toBeTruthy();
    expect(
      screen.getByText(/2 products were left out because their food information/),
    ).toBeTruthy();
    expect(screen.getByText(/Always check the label on the pack/)).toBeTruthy();
  });

  it('offers to set aside a saved preference, never an allergy, by asking the assistant', async () => {
    const asked: string[] = [];
    wrap(<BasketProposalCardView card={card()} onAsk={(text) => asked.push(text)} />);
    await waitFor(() => expect(screen.getByText(/No milk/)).toBeTruthy());
    const buttons = screen.getAllByRole('button', { name: /^Don't use for this list: / });
    expect(buttons).toHaveLength(1);
    expect(screen.queryByRole('button', { name: "Don't use for this list: peanut" })).toBeNull();
    fireEvent.click(buttons[0]!);
    expect(asked).toEqual([
      'Plan my list again without my saved milk preference, for this list only.',
    ]);
  });

  it('asks again without a saved diet in words of a diet, and names the diet with a capital', async () => {
    const asked: string[] = [];
    wrap(
      <BasketProposalCardView
        card={card({ allergens: [], diets: [{ code: 'gluten-free', source: 'profile' }] })}
        onAsk={(text) => asked.push(text)}
      />,
    );
    await waitFor(() => expect(screen.getByText('Gluten free')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: "Don't use for this list: gluten free" }));
    expect(asked).toEqual([
      'Plan my list again without my saved gluten free diet, for this list only.',
    ]);
  });

  it('reads the food words once for every card on the page, and again after a failed read', async () => {
    const { unmount } = wrap(
      <>
        <BasketProposalCardView card={card()} />
        <BasketProposalCardView card={card()} />
      </>,
    );
    await waitFor(() => expect(screen.getAllByText(/No peanut/)).toHaveLength(2));
    expect(calls.filter((call) => call.path === 'food-names')).toHaveLength(1);
    unmount();
    forgetFoodNames();
    answers['GET food-names'] = { status: 500, body: {} };
    wrap(<BasketProposalCardView card={card()} />);
    // A failed read still names each code in words, never a raw code with dashes.
    await waitFor(() => expect(screen.getByText(/No peanut/)).toBeTruthy());
  });

  it('asks a signed-in buyer with nothing saved to save preferences, and a guest to sign in', () => {
    const { unmount } = wrap(<BasketProposalCardView card={card({ profile: 'none' })} />);
    expect(screen.getByRole('link', { name: 'Save your food preferences' })).toBeTruthy();
    unmount();
    let signIn = 0;
    wrap(
      <BasketProposalCardView card={card({ profile: 'guest' })} onSignIn={() => (signIn += 1)} />,
    );
    expect(screen.getByText(/Have saved food preferences\?/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(signIn).toBe(1);
  });
});

describe('the economic basket (stage 2)', () => {
  const option = (extra: object = {}) => ({
    offerId: OFFER,
    productId: PRODUCT,
    sellerId: SELLER,
    sellerName: 'Halal Corner',
    name: 'Basmati rice 2 kg',
    variantId: VARIANT,
    price: aud('900'),
    priceFrom: false,
    taxInclusive: true,
    quantity: 1,
    sizeNote: 'exact',
    maxQuantity: 10,
    ...extra,
  });
  const usual = option({
    offerId: U(21),
    productId: U(22),
    name: 'Basmati rice 1 kg',
    variantId: U(23),
    price: aud('500'),
    quantity: 2,
  });
  const body = (extra: object = {}, economy: unknown = undefined) => ({
    kind: 'basket-proposal',
    proposal: {
      mode: 'multi-store',
      goal: 'cheapest',
      itemCount: 2,
      stores: [
        {
          sellerId: SELLER,
          sellerName: 'Halal Corner',
          lines: [
            {
              ...option(),
              itemIndex: 0,
              text: 'basmati rice 2 kg',
              lineTotal: aud('900'),
              alternatives: [],
              economy:
                economy === undefined
                  ? {
                      reasons: ['bigger-pack', 'substitute', 'not-a-reason'],
                      unitPrice: { price: aud('450'), per: 'kg' },
                      usual,
                    }
                  : economy,
            },
          ],
          subtotal: aud('900'),
          subtotalIsFrom: false,
        },
      ],
      uncertain: [],
      notFound: [],
      alternativeStores: [],
      total: aud('900'),
      totalIsFrom: false,
      usualTotal: aud('1000'),
      savings: aud('100'),
      budget: {
        limit: aud('1000'),
        within: true,
        left: [{ itemIndex: 1, text: 'chocolate', lineTotal: aud('400') }],
      },
      deliveryShownAtCheckout: true,
      ...extra,
    },
  });

  it('reads the economy of a line, the savings and the budget, and drops unknown reasons', () => {
    const card = basketProposalOf(body());
    expect(card?.goal).toBe('cheapest');
    expect(card?.savings).toEqual({ amount: 100, currency: 'AUD' });
    expect(card?.budget).toEqual({
      limit: { amount: 1000, currency: 'AUD' },
      within: true,
      left: [{ itemIndex: 1, wish: 'chocolate' }],
    });
    const economy = card?.stores[0]?.lines[0]?.economy;
    expect(economy?.reasons).toEqual(['bigger-pack', 'substitute']);
    expect(economy?.unitPrice).toEqual({ price: { amount: 450, currency: 'AUD' }, per: 'kg' });
    expect(economy?.usual?.offerId).toBe(U(21));
  });

  it('reads a best-match card with no economy, savings or budget', () => {
    const card = basketProposalOf(body({ goal: 'best-match' }, null));
    expect(card?.stores[0]?.lines[0]?.economy).toBeNull();
    expect(card?.savings).toBeNull();
    expect(card?.budget).toBeNull();
  });

  it.each([
    ['a usual pick with a bad id', { reasons: [], unitPrice: null, usual: { offerId: '../x' } }],
    ['an economy that is not an object', 'cheap'],
  ])('drops a card with %s', (_name, economy) => {
    expect(basketProposalOf(body({}, economy))).toBeNull();
  });

  it('drops a card with a malformed budget', () => {
    expect(basketProposalOf(body({ budget: { limit: aud('1000'), left: [] } }))).toBeNull();
  });

  it('shows the reasons, the unit price, the saving and the budget from the server only', () => {
    wrap(<BasketProposalCardView card={basketProposalOf(body())!} />);
    expect(screen.getByText('Bigger pack')).toBeTruthy();
    expect(screen.getByText('Similar product')).toBeTruthy();
    expect(screen.getByText(/per kg/)).toBeTruthy();
    expect(screen.getByText(/You save .*1\.00 against the usual picks/)).toBeTruthy();
    expect(screen.getByText(/fit your budget of .*10\.00 \(delivery not included\)/)).toBeTruthy();
    expect(screen.getByText('Left out to fit your budget')).toBeTruthy();
    expect(screen.getByText('chocolate')).toBeTruthy();
  });

  it('keeps the usual product when the buyer switches it on, with its own packs, and hides the saving', async () => {
    wrap(<BasketProposalCardView card={basketProposalOf(body())!} />);
    const keep = screen.getByRole('switch', { name: /Keep my usual product/ });
    expect((keep as HTMLInputElement).checked).toBe(false);
    fireEvent.click(keep);
    expect((keep as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByText(/You save/)).toBeNull();
    expect(screen.queryByText('Bigger pack')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 of 2 items to cart' }));
    await waitFor(() => expect(called('POST', 'cart/items')).toHaveLength(1));
    expect(called('POST', 'cart/items')[0]?.body).toEqual({
      offerId: U(21),
      variantId: U(23),
      quantity: 2,
    });
  });

  it('drops the saving and the budget verdict once the buyer edits the list, and keeps the limit', () => {
    wrap(<BasketProposalCardView card={basketProposalOf(body())!} />);
    fireEvent.click(screen.getByRole('button', { name: /^Remove from list/ }));
    expect(screen.queryByText(/You save/)).toBeNull();
    expect(screen.queryByText(/items fit your budget/)).toBeNull();
    expect(screen.getByText(/Your budget: .*10\.00\. The list has changed/)).toBeTruthy();
  });

  it('goes back to the planned pick when the buyer switches it off again', () => {
    wrap(<BasketProposalCardView card={basketProposalOf(body())!} />);
    const keep = screen.getByRole('switch', { name: /Keep my usual product/ });
    fireEvent.click(keep);
    fireEvent.click(keep);
    expect((keep as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText('Bigger pack')).toBeTruthy();
  });

  it('says so when even the must-have items are over the budget', () => {
    wrap(
      <BasketProposalCardView
        card={basketProposalOf(
          body({ budget: { limit: aud('500'), within: false, left: [] }, savings: null }),
        )!}
      />,
    );
    expect(screen.getByText(/Even the must-have items cost more than your budget/)).toBeTruthy();
    expect(screen.queryByText(/You save/)).toBeNull();
  });
});
