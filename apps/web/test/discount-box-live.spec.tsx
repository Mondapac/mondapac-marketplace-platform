// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import english from '../messages/en.json';
import { forgetCsrfToken } from '../src/account/customer-api.ts';
import { DiscountBox } from '../src/cart/cart-parts.tsx';
import { CartPage } from '../src/cart/cart-page.tsx';
import { codeForPay, codeToSend, withAnswer } from '../src/cart/discount-code.ts';
import { liveCartOf } from '../src/cart/live-cart.ts';
import { readDraft, writeDraft, EMPTY_DRAFT } from '../src/checkout/checkout-draft.ts';
import { StoreProvider, useStore } from '../src/shell/store-context.tsx';

// The discount code box on the real API: the server says what a code is worth and why it gives
// nothing; the page shows the answer, each discount on its own line, and keeps the code for
// checkout. In the preview (no API) the sample list still checks the code.

vi.mock('next/navigation', () => ({
  usePathname: () => '/cart',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
}));
vi.mock('../src/checkout/actions.ts', () => ({}));

const SELLER = '886313e1-3b8a-5372-9b90-0c9aee199e5d';
const aud = (amount: string) => ({ amount, currency: 'AUD' });
const cart = liveCartOf(
  {
    groups: [
      {
        sellerId: SELLER,
        sellerName: 'Halal Corner',
        subtotal: aud('2500'),
        minimumOrder: { state: 'none', minimum: null },
        lines: [
          {
            lineId: '6ec0bd7f-11c0-43da-975e-2a8ad9ebae0b',
            offerId: '0f8fad5b-d9cb-469f-a165-70867728950e',
            variantId: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
            quantity: 2,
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
  },
  null,
);

type CodeAnswer = object | null;
const refusal = (reason: string, remaining: object | null = null) => ({
  status: 'refused',
  reason,
  remaining,
  retryAfterSeconds: null,
});
const APPLIED = { status: 'applied', reason: null, remaining: null, retryAfterSeconds: null };

/** The server's codes: what each gives, with 1.00 off from the seller beside it. */
let codes: Record<string, CodeAnswer>;
let coupons: unknown;
let codesOn: boolean;
let signedIn: boolean;
let asked: (string | undefined)[];
let failNext: { status: number; code: string } | null;

const summaryBody = (code: string | undefined) => {
  const answer = code === undefined ? null : (codes[code] ?? refusal('not-usable'));
  const off = answer === APPLIED ? 250 : 0;
  return {
    items: aud('2500'),
    itemDiscount: aud(String(100 + off)),
    delivery: aud('0'),
    deliveryDiscount: aud('0'),
    tax: aud('200'),
    total: aud(String(2400 - off)),
    lines: [],
    discounts: [
      ...(off > 0 ? [{ kind: 'code', sellerId: null, amount: aud(String(off)) }] : []),
      { kind: 'offer', sellerId: SELLER, amount: aud('100') },
    ],
    code: codesOn ? answer : null,
    discountCodes: codesOn,
    coupons,
  };
};
const reply = (status: number, body: object) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );

beforeEach(() => {
  codes = { SPRING10: APPLIED, EID20: APPLIED };
  coupons = [];
  codesOn = true;
  signedIn = true;
  asked = [];
  failNext = null;
  forgetCsrfToken();
  window.sessionStorage.clear();
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      const path = url.replace(/^\/api\//, '');
      if (path === 'identity/customer/session')
        return signedIn
          ? reply(200, { email: 'jo@example.com', displayName: 'Jo', csrfToken: 'csrf-1' })
          : reply(401, { code: 'access.unauthenticated' });
      if (path === 'customers/me/addresses') return reply(200, { addresses: [], limit: 10 });
      if (path === 'orders/summary') {
        const { code } = JSON.parse(init!.body as string) as { code?: string };
        asked.push(code);
        if (failNext !== null && code !== undefined) {
          const { status, code: error } = failNext;
          return reply(status, { statusCode: status, code: error });
        }
        return reply(200, summaryBody(code));
      }
      return reply(404, { code: 'not-found' });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The reviewed drafts of a language over the English texts, as the language module serves them. */
function messagesOf(locale: string): typeof english {
  if (locale === 'en') return english;
  const drafts = JSON.parse(
    readFileSync('../../scripts/ops-data/translations/draft-fa-ar.json', 'utf8'),
  ) as { languages: Record<string, [string, string, string][]> };
  const texts = structuredClone(english) as unknown as Record<string, Record<string, unknown>>;
  for (const [key, , text] of drafts.languages[locale]!) {
    const [space, ...rest] = key.split('.');
    if (space === 'cart' && rest.length === 1) texts.cart![rest[0]!] = text;
  }
  return texts as unknown as typeof english;
}

function Probe() {
  const { discount } = useStore();
  return <i data-testid="kept">{discount?.code ?? 'none'}</i>;
}
const renderCart = (locale = 'en') =>
  render(
    <NextIntlClientProvider locale={locale} messages={messagesOf(locale)} timeZone="UTC">
      <StoreProvider live initialLiveCart={cart}>
        <main>
          <CartPage />
        </main>
        <Probe />
      </StoreProvider>
    </NextIntlClientProvider>,
  );
const main = () => within(screen.getByRole('main'));
const kept = () => screen.getByTestId('kept').textContent;
const openBox = async () =>
  fireEvent.click(await main().findByRole('button', { name: 'Have a discount code?' }));
const type = (code: string) => {
  fireEvent.change(main().getByLabelText('Discount code'), { target: { value: code } });
  fireEvent.click(main().getByRole('button', { name: 'Apply' }));
};

describe('the discount code box on the real cart', () => {
  it('applies a code, names every discount, and keeps the code for checkout', async () => {
    renderCart();
    await openBox();
    type(' spring10 ');

    expect(await main().findByText('Discount (SPRING10)')).toBeTruthy();
    expect(main().getByText('−A$2.50')).toBeTruthy();
    expect(main().getByText('Offer from Halal Corner')).toBeTruthy();
    expect(main().getByText('−A$1.00')).toBeTruthy();
    expect(main().queryByText('Discounts')).toBeNull();
    expect(main().getAllByText('A$21.50').length).toBeGreaterThan(0);
    expect(readDraft().discount).toEqual({ code: 'SPRING10', percentOff: 0 });
    // The focus is on the applied code, not lost with the form.
    expect(document.activeElement?.textContent).toContain('SPRING10');
  });

  it('removes the code, and takes another one in its place', async () => {
    renderCart();
    await openBox();
    type('SPRING10');
    await main().findByText('Discount (SPRING10)');

    fireEvent.click(main().getByRole('button', { name: 'Remove discount code SPRING10' }));
    await waitFor(() => expect(main().queryByText('Discount (SPRING10)')).toBeNull());
    expect(kept()).toBe('none');
    expect(await main().findByText('Offer from Halal Corner')).toBeTruthy();

    await openBox();
    type('EID20');
    expect(await main().findByText('Discount (EID20)')).toBeTruthy();
    expect(asked.at(-1)).toBe('EID20');
    expect(kept()).toBe('EID20');
  });

  it('says a wrong code does not work, asks once for it and does not keep it', async () => {
    renderCart();
    await openBox();
    type('WRONG');

    expect((await main().findByRole('alert')).textContent).toBe('This code does not work.');
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(asked.filter((code) => code === 'WRONG')).toHaveLength(1);
    expect(kept()).toBe('none');
    // The typed text stays, to correct it.
    expect(main().getByLabelText<HTMLInputElement>('Discount code').value).toBe('WRONG');
  });

  it.each([
    ['ended', 'This code has ended.'],
    ['own-limit-reached', 'You have already used this code the most times it allows.'],
    ['too-many-attempts', 'Too many tries. Wait a little, then try again.'],
    ['a-reason-of-tomorrow', 'This code does not work.'],
  ])('answers %s in words and does not keep the code', async (reason, text) => {
    codes.OLD = refusal(reason);
    renderCart();
    await openBox();
    type('OLD');
    expect((await main().findByRole('alert')).textContent).toBe(text);
    expect(kept()).toBe('none');
  });

  it('keeps a code that needs more in the cart and says how much', async () => {
    codes.SPEND50 = refusal('minimum-spend', aud('1250'));
    renderCart();
    await openBox();
    type('SPEND50');
    expect(await main().findByText('Add A$12.50 more to use this code.')).toBeTruthy();
    expect(kept()).toBe('SPEND50');
    expect(main().queryByText('Discount (SPEND50)')).toBeNull();
  });

  it('keeps a code that brings nothing yet, with no discount line of its own', async () => {
    codes.NOTHING = refusal('no-saving');
    renderCart();
    await openBox();
    type('NOTHING');
    expect(await main().findByText('This code takes nothing off this order.')).toBeTruthy();
    expect(main().queryByText(/Discount \(/)).toBeNull();
  });

  it('says when the code could not be checked, and the cart stays as it was', async () => {
    failNext = { status: 503, code: 'ordering.check-unavailable' };
    renderCart();
    await openBox();
    type('SPRING10');
    expect((await main().findByRole('alert')).textContent).toBe(
      'We could not check the code. Try again.',
    );
    expect(main().getByText('Offer from Halal Corner')).toBeTruthy();
  });

  it('stops sending a kept code once the server refuses it for good', async () => {
    writeDraft({ ...EMPTY_DRAFT, discount: { code: 'GONE', percentOff: 0 } });
    renderCart();
    expect(await main().findByText('This code does not work.')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 600));
    // The page and nobody else asked: one try, not one per change.
    expect(asked.filter((code) => code === 'GONE')).toHaveLength(1);
    expect(readDraft().discount).toBeNull();
    expect(main().getByRole('button', { name: 'Remove discount code GONE' })).toBeTruthy();
  });

  it('is not there for a guest, nor while codes are off in the Market', async () => {
    signedIn = false;
    renderCart();
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(main().queryByRole('button', { name: 'Have a discount code?' })).toBeNull();
    expect(asked).toHaveLength(0);
    cleanup();

    signedIn = true;
    codesOn = false;
    renderCart();
    expect(await main().findByText('Offer from Halal Corner')).toBeTruthy();
    expect(main().queryByRole('button', { name: 'Have a discount code?' })).toBeNull();
  });

  it.each([
    ['fa', 'این کد کار نمی‌کند.', 'تخفیف (\u2066SPRING10\u2069)'],
    ['ar', 'هذا الرمز لا يعمل.', 'الخصم (\u2066SPRING10\u2069)'],
  ])('works in %s, with the code as one left-to-right island', async (locale, no, row) => {
    const { cart: texts } = messagesOf(locale);
    renderCart(locale);
    fireEvent.click(await main().findByRole('button', { name: texts['discount-open'] }));
    const apply = (code: string) => {
      fireEvent.change(main().getByLabelText(texts['discount-label']), { target: { value: code } });
      fireEvent.click(main().getByRole('button', { name: texts['discount-apply'] }));
    };
    apply('WRONG');
    expect((await main().findByRole('alert')).textContent).toBe(no);
    apply('SPRING10');
    expect(await main().findByText(row)).toBeTruthy();
  });
});

describe("the buyer's coupons in the cart", () => {
  const BIG = 'COUPON-01A17280-B500-7000-8000-000000000001';
  const SMALL = 'COUPON-01A17280-B500-7000-8000-000000000002';
  const coupon = (use: string, more: object = {}) => ({
    use,
    code: null as string | null,
    reward: { kind: 'fixed', bps: null, amount: aud('250') },
    cap: null,
    endsAt: null,
    timeZone: 'Australia/Brisbane',
    limitedItems: false,
    saving: aud('250'),
    reason: null,
    remaining: null,
    ...more,
  });
  const refused = (n: number, reason: string, more: object = {}) =>
    coupon(`COUPON-01A17280-B500-7000-8000-00000000001${String(n)}`, {
      saving: null,
      reason,
      ...more,
    });
  const list = () => within(main().getByRole('heading', { name: 'Your coupons' }).parentElement!);
  beforeEach(() => {
    codes[BIG] = APPLIED;
    codes[SMALL] = APPLIED;
    coupons = [
      coupon(BIG, {
        reward: { kind: 'percent', bps: 1250, amount: null },
        cap: aud('800'),
        endsAt: '2027-01-31T14:30:00Z',
        limitedItems: true,
        saving: aud('312'),
      }),
      coupon(SMALL),
      refused(1, 'minimum-spend', { remaining: aud('1250') }),
    ];
  });

  it('names a free delivery made from points as one', async () => {
    // The cart has no delivery yet: that is chosen at checkout.
    const reward = { kind: 'free-delivery', bps: null, amount: null };
    coupons = [coupon(BIG, { reward, saving: null, reason: 'delivery-not-chosen' })];
    renderCart();
    await main().findByRole('heading', { name: 'Your coupons' });
    const [row] = list().getAllByRole('listitem');
    expect(row!.querySelector('b')!.textContent).toBe('Free delivery from one store');
    expect(row!.textContent).toContain('Use it at checkout, on an order with a delivery fee.');
  });

  it('lists what each saves in the order of the server, and why one cannot be used', async () => {
    renderCart();
    await main().findByRole('heading', { name: 'Your coupons' });
    const rows = list().getAllByRole('listitem');
    expect(rows.map((row) => row.querySelector('b')!.textContent)).toEqual([
      '12.5% off, up to A$8.00',
      'A$2.50 off',
      'A$2.50 off',
    ]);
    expect(rows[0]!.textContent).toContain('Saves A$3.12');
    expect(rows[0]!.textContent).toContain('Selected items only');
    // The day in the Market's zone, not in UTC (31 January there).
    expect(rows[0]!.textContent).toContain('Ends Feb 1, 2027');
    expect(rows[2]!.textContent).toContain('Add A$12.50 more to use it.');
    expect(within(rows[2]!).queryByRole('button')).toBeNull();
    // Nothing is chosen for the buyer, and the code box is still there.
    expect(kept()).toBe('none');
    expect(main().getByRole('button', { name: 'Have a discount code?' })).toBeTruthy();
  });

  it.each([
    ['ended', 'This coupon has ended.'],
    ['own-limit-reached', 'You have already used this coupon.'],
    ['no-saving', 'It takes nothing off this order.'],
    ['held', 'It is in an order you have not paid for yet.'],
    ['a-reason-of-tomorrow', 'You cannot use this coupon now.'],
  ])('says %s in one line', async (reason, text) => {
    coupons = [refused(1, reason)];
    renderCart();
    expect(await main().findByText(text)).toBeTruthy();
  });

  it('uses a coupon by its name, never its reference, and keeps it for checkout', async () => {
    renderCart();
    fireEvent.click(await main().findByRole('button', { name: 'Use coupon: A$2.50 off' }));

    expect(await main().findByText('Coupon')).toBeTruthy();
    expect(asked.at(-1)).toBe(SMALL);
    expect(kept()).toBe(SMALL);
    expect(readDraft().discount).toEqual({ code: SMALL, percentOff: 0 });
    expect(main().getByText('Coupon applied. One coupon or code per order.')).toBeTruthy();
    expect(document.activeElement?.textContent).toContain('A$2.50 off');
    expect(screen.getByRole('main').innerHTML).not.toContain('COUPON-');

    fireEvent.click(main().getByRole('button', { name: 'Remove coupon: A$2.50 off' }));
    expect(kept()).toBe('none');
    // Back at the coupons, not in the code box.
    expect(document.activeElement).toBe(main().getByRole('heading', { name: 'Your coupons' }));
  });

  it('puts another coupon in the place of the one in use, and of a typed code', async () => {
    renderCart();
    await openBox();
    type('SPRING10');
    await main().findByText('Discount (SPRING10)');
    fireEvent.click(main().getByRole('button', { name: 'Your other coupons (3)' }));
    fireEvent.click(main().getByRole('button', { name: 'Use coupon: A$2.50 off' }));
    await waitFor(() => expect(kept()).toBe(SMALL));
    expect(main().queryByText('Discount (SPRING10)')).toBeNull();

    fireEvent.click(main().getByRole('button', { name: 'Your other coupons (2)' }));
    fireEvent.click(main().getByRole('button', { name: /^Use coupon: 12.5% off/ }));
    expect(kept()).toBe(BIG);
    expect(document.activeElement?.textContent).toContain('12.5% off');
    await waitFor(() => expect(asked.at(-1)).toBe(BIG));
  });

  it('says it is checking, and not that the coupon works, until the server answered', async () => {
    renderCart();
    fireEvent.click(await main().findByRole('button', { name: 'Use coupon: A$2.50 off' }));
    expect(main().getByText('Checking…')).toBeTruthy();
    expect(main().queryByText('applied')).toBeNull();
    expect(await main().findByText('applied')).toBeTruthy();
  });

  it('keeps the coupon chosen while a typed code was still being checked', async () => {
    renderCart();
    await openBox();
    let answer = () => undefined as void;
    const waiting = new Promise<void>((resolve) => (answer = resolve));
    const real = globalThis.fetch;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const response = await real(url, init);
      if (typeof init?.body === 'string' && init.body.includes('SPRING10')) await waiting;
      return response;
    });
    type('SPRING10');
    fireEvent.click(main().getByRole('button', { name: 'Use coupon: A$2.50 off' }));
    answer();
    expect(await main().findByText('Coupon')).toBeTruthy();
    expect(kept()).toBe(SMALL);
  });

  it('drops the savings of a cart the server cannot price any more, and says so of a chosen one', async () => {
    renderCart();
    await main().findByRole('heading', { name: 'Your coupons' });
    const real = globalThis.fetch;
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
      url.endsWith('orders/summary')
        ? reply(409, { statusCode: 409, code: 'ordering.cart-not-ready' })
        : real(url, init),
    );
    fireEvent.click(main().getByRole('button', { name: 'Use coupon: A$2.50 off' }));
    expect(
      await main().findByText('We could not check your coupon. Try again in a moment.'),
    ).toBeTruthy();
    expect(main().getByRole('button', { name: 'Remove coupon: A$2.50 off' })).toBeTruthy();
    expect(main().queryByRole('button', { name: /^Your other coupons/ })).toBeNull();
    expect(main().queryByText('applied')).toBeNull();
  });

  it('lists a public code added to the account with its text, and uses it as a code', async () => {
    coupons = [coupon('SPRING10', { code: 'SPRING10' })];
    renderCart();
    expect(await main().findByText('Code SPRING10')).toBeTruthy();
    fireEvent.click(main().getByRole('button', { name: 'Use coupon: A$2.50 off' }));
    expect(main().getByText('Checking…')).toBeTruthy();
    expect(main().queryByText('applied')).toBeNull();
    expect(await main().findByText('Discount (SPRING10)')).toBeTruthy();
    expect(main().getByText('Coupon applied. One coupon or code per order.')).toBeTruthy();
    expect(kept()).toBe('SPRING10');
  });

  it('says so when an added public code could not be checked', async () => {
    coupons = [coupon('SPRING10', { code: 'SPRING10' })];
    failNext = { status: 503, code: 'ordering.check-unavailable' };
    renderCart();
    fireEvent.click(await main().findByRole('button', { name: 'Use coupon: A$2.50 off' }));
    expect(
      await main().findByText('We could not check your coupon. Try again in a moment.'),
    ).toBeTruthy();
    expect(main().queryByText('applied')).toBeNull();
  });

  it('shows three, then all of them', async () => {
    coupons = [1, 2, 3, 4].map((n) => refused(n, 'no-saving'));
    renderCart();
    const more = await main().findByRole('button', { name: 'Show all (4)' });
    expect(list().getAllByRole('listitem')).toHaveLength(3);
    fireEvent.click(more);
    expect(list().getAllByRole('listitem')).toHaveLength(4);
    fireEvent.click(main().getByRole('button', { name: 'Show fewer' }));
    expect(list().getAllByRole('listitem')).toHaveLength(3);
  });

  it('keeps a coupon the server no longer lists under a plain name', async () => {
    const gone = 'SAVED-01A17280-B500-7000-8000-000000000099';
    codes[gone] = refusal('ended');
    coupons = [];
    writeDraft({ ...EMPTY_DRAFT, discount: { code: gone, percentOff: 0 } });
    renderCart();
    expect(await main().findByText('This coupon has ended.')).toBeTruthy();
    expect(main().getByRole('button', { name: 'Remove coupon: Your coupon' })).toBeTruthy();
    expect(screen.getByRole('main').innerHTML).not.toContain('COUPON-');
  });

  it.each([[null], ['nonsense'], [[{ use: 1 }, { use: 'X', timeZone: 'Mars/Base' }]]])(
    'shows the cart without a list for %j',
    async (value) => {
      coupons = value;
      renderCart();
      expect(await main().findByText('Offer from Halal Corner')).toBeTruthy();
      expect(main().queryByRole('heading', { name: 'Your coupons' })).toBeNull();
    },
  );

  it.each(['fa', 'ar'])('has its own words in %s', async (locale) => {
    const { cart: texts } = messagesOf(locale);
    expect(texts['coupons-title']).not.toBe(english.cart['coupons-title']);
    renderCart(locale);
    expect(await main().findByRole('heading', { name: texts['coupons-title'] })).toBeTruthy();
    expect(main().queryByText(/Saves|Use$/)).toBeNull();
  });
});

describe('the discount code box in the preview', () => {
  it('is shown, checked against the sample list', () => {
    render(
      <NextIntlClientProvider locale="en" messages={english} timeZone="UTC">
        <StoreProvider>
          <DiscountBox startOpen />
        </StoreProvider>
      </NextIntlClientProvider>,
    );
    fireEvent.change(screen.getByLabelText('Discount code'), { target: { value: 'NOPE' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(screen.getByRole('alert').textContent).toBe('This code is not valid or has expired.');
  });
});

describe('which code goes to the server', () => {
  const code = { code: 'SPRING10', percentOff: 0 };
  const ended = { status: 'refused', reason: 'ended' } as const;
  const more = {
    status: 'refused',
    reason: 'minimum-spend',
    remaining: { amount: 100, currency: 'AUD' },
  } as const;

  it('sends a code until it is refused for good', () => {
    expect(codeToSend(null)).toBeNull();
    expect(codeToSend(code)).toBe('SPRING10');
    expect(codeToSend({ ...code, answer: more })).toBe('SPRING10');
    expect(codeToSend({ ...code, answer: ended })).toBeNull();
  });

  it('pays only with a code the last summary took', () => {
    expect(codeForPay(code, true, { status: 'applied' })).toBe('SPRING10');
    expect(codeForPay(code, true, more)).toBeNull();
    expect(codeForPay(code, true, null)).toBeNull();
    expect(codeForPay(code, false, null)).toBe('SPRING10');
  });

  it('keeps an answer only for the code it is about, and the same object when it is not new', () => {
    expect(withAnswer(code, 'SPRING10', ended)).toEqual({ ...code, answer: ended });
    expect(withAnswer(code, 'OTHER', ended)).toBe(code);
    const answered = { ...code, answer: more };
    expect(withAnswer(answered, 'SPRING10', { ...more })).toBe(answered);
  });
});
