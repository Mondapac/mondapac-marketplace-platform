// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { AccountArea } from '../src/account/account-area.tsx';
import { forgetCsrfToken } from '../src/account/customer-api.ts';
import { accountOrderOf } from '../src/account/live-orders.ts';
import { OrderDetails } from '../src/account/order-details.tsx';
import { AccountOrders } from '../src/account/orders.tsx';
import { AccountReviews } from '../src/account/reviews.tsx';
import { REMINDER_KEY, ReviewReminder } from '../src/reviews/review-reminder.tsx';
import {
  pendingOrdersOf,
  reviewLinkOf,
  reviewTargetOf,
  toReviewOf,
} from '../src/reviews/reviews-model.ts';
import { StoreProvider } from '../src/shell/store-context.tsx';
import { loadAccount } from '../src/storefront/source.ts';
import type { AccountOrder } from '../src/storefront/types.ts';

// Reviews v2 phase 5b: what waits for a review by order, one form per order, one-tap stars from
// the order page and the mail, the pending card on Orders and the once-a-session reminder.
// Against a faked API; nothing here reaches a network.

const nav = vi.hoisted(() => ({ path: '/account/reviews', query: new URLSearchParams() }));
vi.mock('next/navigation', () => ({
  usePathname: () => nav.path,
  useSearchParams: () => nav.query,
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }),
}));

const LAMB = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const RICE = '3f2504e0-4f89-41d3-9a0c-0305e82c3309';
const OFFER_LAMB = '0f8fad5b-d9cb-469f-a165-70867728950e';
const OFFER_RICE = '0f8fad5b-d9cb-469f-a165-70867728950f';
const VARIANT = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const SELLER = '886313e1-3b8a-5372-9b90-0c9aee199e5d';
const SELLER_ORDER = '11111111-2222-4333-8444-555555555555';
const OTHER_ORDER = '11111111-2222-4333-8444-666666666666';
const ORDER_ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3302';

type Answer = { status: number; body?: unknown };
let answers: Record<string, Answer>;
let calls: { method: string; path: string; body: unknown }[];
const fetchMock = vi.fn((url: string, init?: RequestInit) => {
  const method = init?.method ?? 'GET';
  const path = url.replace(/^\/api\//, '');
  calls.push({
    method,
    path,
    body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
  });
  const { status, body } = answers[`${method} ${path}`] ?? { status: 404, body: {} };
  return Promise.resolve(
    new Response(JSON.stringify(body ?? {}), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );
});

const aud = (amount: string) => ({ amount, currency: 'AUD' });
const line = (offerId: string, productName: string) => ({
  offerId,
  variantId: VARIANT,
  quantity: 1,
  unitPrice: aud('1250'),
  productName,
  variantLabel: null,
});
const order = accountOrderOf(
  {
    orderId: ORDER_ID,
    reference: 'MP-7K3D-9QXA',
    status: 'confirmed',
    confirmedAt: '2026-10-20T23:30:00.000Z',
    tax: aud('341'),
    sellerNotes: {},
    sellerOrders: [
      {
        sellerOrderId: SELLER_ORDER,
        sellerId: SELLER,
        reference: 'MP-7K3D-9QXA-1',
        storeName: 'Halal Corner',
        fulfilment: 'delivered',
        deliveredAt: '2026-10-25T00:00:00.000Z',
        deliveryMethod: 'instant',
        shipping: aud('750'),
        lines: [line(OFFER_LAMB, 'Lamb mince'), line(OFFER_RICE, 'Basmati rice')],
      },
    ],
  },
  { unnamedItem: 'Item', unnamedSeller: 'Seller' },
  '',
) as AccountOrder;

const waitingProduct = (productId: string, offerId: string, sellerOrderId = SELLER_ORDER) => ({
  productId,
  offerId,
  sellerId: SELLER,
  sellerOrderId,
  deliveredAt: '2026-10-25T00:00:00.000Z',
  windowEndsAt: '2026-12-24T00:00:00.000Z',
});
const waitingOrder = (sellerOrderId = SELLER_ORDER) => ({
  sellerOrderId,
  sellerId: SELLER,
  deliveredAt: '2026-10-25T00:00:00.000Z',
  windowEndsAt: '2026-12-24T00:00:00.000Z',
});
const TO_REVIEW = {
  products: [waitingProduct(LAMB, OFFER_LAMB), waitingProduct(RICE, OFFER_RICE)],
  sellerOrders: [waitingOrder()],
  quickTags: { offered: ['fresh', 'well-packed'], max: 3 },
};
const saved = (productId: string, status = 'published') => ({
  status: 201,
  body: {
    outcome: 'created',
    review: {
      id: 'aaaaaaaa-2222-4333-8444-555555555555',
      productId,
      offerId: OFFER_LAMB,
      sellerId: SELLER,
      rating: 4,
      title: null,
      body: null,
      locale: 'en',
      anonymous: false,
      status,
      createdAt: '2026-10-26T00:00:00.000Z',
      editedAt: null,
      publishedAt: '2026-10-26T00:00:00.000Z',
      lastPurchaseAt: '2026-10-25T00:00:00.000Z',
      editableUntil: '2099-01-01T00:00:00.000Z',
      tags: [],
    },
  },
});

function intl(children: ReactNode) {
  return (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      {children}
    </NextIntlClientProvider>
  );
}

const signedIn = {
  status: 200,
  body: { accountId: 'a1', email: 'jo@example.com', displayName: 'Jo', csrfToken: 'csrf-1' },
};

beforeEach(() => {
  calls = [];
  answers = {};
  nav.path = '/account/reviews';
  nav.query = new URLSearchParams();
  forgetCsrfToken();
  window.sessionStorage.clear();
  vi.stubGlobal('fetch', fetchMock);
  window.matchMedia = (() => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  answers['GET identity/customer/session'] = signedIn;
  answers['GET customers/me/addresses'] = { status: 200, body: { addresses: [], limit: 10 } };
  answers['GET cart/saved'] = { status: 200, body: { items: [] } };
  answers['GET cart'] = { status: 200, body: { groups: [], lineCount: 0 } };
  answers['GET reviews/me/to-review'] = { status: 200, body: TO_REVIEW };
  answers['GET reviews/me'] = { status: 200, body: { reviews: [], sellerRatings: [] } };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function inAccount(page: ReactNode) {
  const sample = await loadAccount();
  return render(
    intl(
      <StoreProvider live initialLiveCart={null}>
        <main>
          <AccountArea source={{ ...sample, live: true, orders: [order] }}>{page}</AccountArea>
        </main>
      </StoreProvider>,
    ),
  );
}

const writes = () => calls.filter((call) => call.method !== 'GET');

describe('what waits, by seller order', () => {
  it('groups the products under their seller order, with the seller rating, newest first', () => {
    const toReview = toReviewOf({
      ...TO_REVIEW,
      products: [
        ...TO_REVIEW.products,
        { ...waitingProduct(LAMB, OFFER_LAMB, OTHER_ORDER), deliveredAt: '2026-11-02T00:00:00Z' },
      ],
    })!;
    const pending = pendingOrdersOf(toReview);
    expect(pending.map((p) => p.sellerOrderId)).toEqual([OTHER_ORDER, SELLER_ORDER]);
    expect(pending[0]).toMatchObject({ rateSeller: false });
    expect(pending[1]!.products.map((p) => p.productId)).toEqual([LAMB, RICE]);
    expect(pending[1]).toMatchObject({ rateSeller: true });
  });

  it('reads a review link and drops what is not a seller order, a product or 1 to 5 stars', () => {
    const link = reviewLinkOf({ sellerOrderId: SELLER_ORDER, productId: LAMB, stars: 4 });
    const query = new URLSearchParams(link.split('?')[1]);
    expect(reviewTargetOf(query)).toEqual({
      sellerOrderId: SELLER_ORDER,
      productId: LAMB,
      stars: 4,
    });
    expect(reviewTargetOf(new URLSearchParams('order=x&stars=5'))).toBeNull();
    expect(
      reviewTargetOf(new URLSearchParams(`order=${SELLER_ORDER}&product=${LAMB}&stars=9`)),
    ).toEqual({ sellerOrderId: SELLER_ORDER, productId: LAMB, stars: null });
    expect(reviewTargetOf(new URLSearchParams(`order=${SELLER_ORDER}&stars=5`))).toEqual({
      sellerOrderId: SELLER_ORDER,
      productId: null,
      stars: null,
    });
  });
});

describe('To review tab and the one form per order', () => {
  it('shows one card per order with its count in the tab, and the order form on demand', async () => {
    await inAccount(<AccountReviews />);
    const tab = await screen.findByRole('button', { name: /^To review/ });
    expect(tab.getAttribute('aria-pressed')).toBe('true');
    expect(within(tab).getByText('1')).toBeTruthy();
    const waiting = screen.getByRole('region', { name: 'Waiting for your review' });
    expect(within(waiting).getAllByRole('listitem')).toHaveLength(1);
    expect(within(waiting).getByText('Lamb mince, Basmati rice')).toBeTruthy();
    expect(within(waiting).getByText('MP-7K3D-9QXA-1')).toBeTruthy();
    fireEvent.click(within(waiting).getByRole('button', { name: 'Review this order' }));
    const form = screen.getByRole('form', { name: 'Review your order from Halal Corner' });
    expect(within(form).getByRole('group', { name: 'Lamb mince' })).toBeTruthy();
    expect(within(form).getByRole('group', { name: 'Basmati rice' })).toBeTruthy();
    expect(within(form).getByRole('region', { name: 'Rate Halal Corner (optional)' })).toBeTruthy();
  });

  it('sends only the products that got stars, with their tags and words, then the seller rating', async () => {
    answers['POST reviews/products'] = saved(LAMB);
    answers[`POST reviews/seller-orders/${SELLER_ORDER}/rating`] = {
      status: 201,
      body: { id: 'r1', status: 'published' },
    };
    await inAccount(<AccountReviews />);
    fireEvent.click(await screen.findByRole('button', { name: 'Review this order' }));
    const form = screen.getByRole('form', { name: 'Review your order from Halal Corner' });
    const lamb = within(form).getByRole('group', { name: 'Lamb mince' });
    fireEvent.click(within(lamb).getByRole('radio', { name: '4 stars for Lamb mince' }));
    fireEvent.click(within(form).getByRole('checkbox', { name: 'Fresh' }));
    fireEvent.click(within(form).getByRole('button', { name: 'Add a few words (optional)' }));
    fireEvent.change(within(form).getByLabelText('A few words about Lamb mince (optional)'), {
      target: { value: 'Very fresh.' },
    });
    const seller = within(form).getByRole('region', { name: 'Rate Halal Corner (optional)' });
    fireEvent.click(within(seller).getByRole('radio', { name: '5 stars' }));
    fireEvent.click(
      within(within(seller).getByRole('group', { name: 'Was the order as described?' })).getByRole(
        'radio',
        { name: 'Yes' },
      ),
    );
    fireEvent.click(
      within(
        within(seller).getByRole('group', { name: 'Did it arrive complete and in good shape?' }),
      ).getByRole('radio', { name: 'Yes' }),
    );
    fireEvent.click(within(form).getByRole('button', { name: 'Submit' }));
    await waitFor(() =>
      expect(
        screen.getByText('Thank you. Your reviews were saved and are now on the product pages.'),
      ).toBeTruthy(),
    );
    expect(writes()).toEqual([
      {
        method: 'POST',
        path: 'reviews/products',
        body: {
          productId: LAMB,
          rating: 4,
          body: 'Very fresh.',
          anonymous: false,
          tags: ['fresh'],
        },
      },
      {
        method: 'POST',
        path: `reviews/seller-orders/${SELLER_ORDER}/rating`,
        body: { satisfaction: 5, asDescribed: true, arrivedOk: true },
      },
    ]);
  });

  it('sends nothing without stars, and asks every seller question once the seller got stars', async () => {
    await inAccount(<AccountReviews />);
    fireEvent.click(await screen.findByRole('button', { name: 'Review this order' }));
    const form = screen.getByRole('form', { name: 'Review your order from Halal Corner' });
    fireEvent.click(within(form).getByRole('button', { name: 'Submit' }));
    expect(within(form).getByRole('alert').textContent).toBe(
      'Tap the stars for at least one item, or rate the seller.',
    );
    const seller = within(form).getByRole('region', { name: 'Rate Halal Corner (optional)' });
    fireEvent.click(within(seller).getByRole('radio', { name: '3 stars' }));
    fireEvent.click(within(form).getByRole('button', { name: 'Submit' }));
    expect(within(seller).getAllByText('Please answer this question.').length).toBeGreaterThan(0);
    expect(writes()).toEqual([]);
  });

  it('keeps a refused product open with its reason and marks the saved one', async () => {
    answers['POST reviews/products'] = {
      status: 409,
      body: { statusCode: 409, code: 'reviews.window-closed' },
    };
    await inAccount(<AccountReviews />);
    fireEvent.click(await screen.findByRole('button', { name: 'Review this order' }));
    const form = screen.getByRole('form', { name: 'Review your order from Halal Corner' });
    fireEvent.click(
      within(within(form).getByRole('group', { name: 'Basmati rice' })).getByRole('radio', {
        name: '2 stars for Basmati rice',
      }),
    );
    fireEvent.click(within(form).getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(within(form).getByRole('alert')).toBeTruthy());
    expect(screen.queryByText(/Your reviews were saved/)).toBeNull();
    expect(writes()).toHaveLength(1);
  });

  it('shows a title field when the Market requires a title, and sends it', async () => {
    // A Market whose title mode is `required` refuses the form's review without a title.
    answers['POST reviews/products'] = {
      status: 422,
      body: {
        statusCode: 422,
        code: 'validation.failed',
        details: { fields: [{ path: 'title', code: 'required' }] },
      },
    };
    await inAccount(<AccountReviews />);
    fireEvent.click(await screen.findByRole('button', { name: 'Review this order' }));
    const form = screen.getByRole('form', { name: 'Review your order from Halal Corner' });
    const lamb = within(form).getByRole('group', { name: 'Lamb mince' });
    expect(within(form).queryByLabelText('A title for your review of Lamb mince')).toBeNull();
    fireEvent.click(within(lamb).getByRole('radio', { name: '5 stars for Lamb mince' }));
    fireEvent.click(within(form).getByRole('button', { name: 'Submit' }));
    const title = await within(form).findByLabelText('A title for your review of Lamb mince');
    expect(title.getAttribute('aria-invalid')).toBe('true');
    answers['POST reviews/products'] = saved(LAMB);
    fireEvent.change(title, { target: { value: 'Great mince' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(screen.getByText(/Your reviews were saved/)).toBeTruthy());
    const sent = writes().map((call) => call.body as { title?: string });
    expect(sent).toHaveLength(2);
    expect(sent[0]?.title).toBeUndefined();
    expect(sent[1]?.title).toBe('Great mince');
  });

  it('opens the order of a link with the stars filled in, and sends nothing until Submit', async () => {
    nav.query = new URLSearchParams(`order=${SELLER_ORDER}&product=${RICE}&stars=5`);
    answers['POST reviews/products'] = saved(RICE, 'held');
    await inAccount(<AccountReviews />);
    const form = await screen.findByRole('form', { name: 'Review your order from Halal Corner' });
    const rice = within(form).getByRole('group', { name: 'Basmati rice' });
    expect(
      within(rice).getByRole<HTMLInputElement>('radio', { name: '5 stars for Basmati rice' })
        .checked,
    ).toBe(true);
    expect(writes()).toEqual([]);
    fireEvent.click(within(form).getByRole('button', { name: 'Submit' }));
    await waitFor(() =>
      expect(screen.getByText(/Some are being checked and will show once they pass/)).toBeTruthy(),
    );
    expect(writes().map((call) => call.body)).toEqual([
      { productId: RICE, rating: 5, anonymous: false },
    ]);
  });

  it('says so when the link names an order with nothing left to review', async () => {
    nav.query = new URLSearchParams(`order=${OTHER_ORDER}`);
    await inAccount(<AccountReviews />);
    expect(await screen.findByText(/That order has nothing left to review/)).toBeTruthy();
    expect(screen.queryByRole('form')).toBeNull();
  });
});

describe('pending cards on the orders pages', () => {
  it('shows "Waiting for your review" on the order card, linked to its form', async () => {
    nav.path = '/account/orders';
    await inAccount(<AccountOrders />);
    const link = await screen.findByRole('link', { name: 'Review this order' });
    expect(link.getAttribute('href')).toBe(`/account/reviews?order=${SELLER_ORDER}`);
    expect(screen.getByText('1 order is waiting for your review.')).toBeTruthy();
  });

  it('offers one-tap stars for each product still open, which only open the form', async () => {
    nav.path = `/account/orders/${ORDER_ID}`;
    await inAccount(<OrderDetails reference={ORDER_ID} order={order} />);
    const card = await screen.findByRole('region', { name: 'How was it?' });
    const stars = within(card).getByRole('group', { name: 'Rate Lamb mince' });
    const four = within(stars).getByRole('link', { name: '4 stars for Lamb mince' });
    expect(four.getAttribute('href')).toBe(
      `/account/reviews?order=${SELLER_ORDER}&product=${LAMB}&stars=4`,
    );
    expect(within(card).getByRole('group', { name: 'Rate Basmati rice' })).toBeTruthy();
    expect(writes()).toEqual([]);
  });

  it('shows nothing about reviews while they are off', async () => {
    answers['GET reviews/me/to-review'] = {
      status: 404,
      body: { statusCode: 404, code: 'reviews.disabled' },
    };
    nav.path = '/account/orders';
    await inAccount(<AccountOrders />);
    await waitFor(() => expect(calls.some((c) => c.path === 'reviews/me/to-review')).toBe(true));
    expect(screen.queryByText('Waiting for your review')).toBeNull();
  });
});

describe('the reminder banner', () => {
  const shell = () =>
    render(
      intl(
        <StoreProvider live initialLiveCart={null}>
          <ReviewReminder />
        </StoreProvider>,
      ),
    );

  it('tells a signed-in buyer once in a session, and closes', async () => {
    nav.path = '/';
    shell();
    const banner = await screen.findByRole('status');
    expect(banner.textContent).toContain('1 order is waiting for your review.');
    expect(within(banner).getByRole('link', { name: 'Review now' }).getAttribute('href')).toBe(
      '/account/reviews',
    );
    expect(window.sessionStorage.getItem(REMINDER_KEY)).not.toBeNull();
    fireEvent.click(within(banner).getByRole('button', { name: 'Close' }));
    expect(screen.queryByText(/waiting for your review/)).toBeNull();
    cleanup();
    const reads = calls.filter((c) => c.path === 'reviews/me/to-review').length;
    shell();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.queryByText(/waiting for your review/)).toBeNull();
    expect(calls.filter((c) => c.path === 'reviews/me/to-review')).toHaveLength(reads);
  });

  it('stays quiet on the reviews page, for a guest and when nothing waits', async () => {
    nav.path = '/account/reviews';
    shell();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.queryByText(/waiting for your review/)).toBeNull();
    cleanup();

    nav.path = '/';
    answers['GET identity/customer/session'] = { status: 401, body: {} };
    shell();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.queryByText(/waiting for your review/)).toBeNull();
    cleanup();

    answers['GET identity/customer/session'] = signedIn;
    answers['GET reviews/me/to-review'] = {
      status: 200,
      body: { products: [], sellerOrders: [], quickTags: { offered: [], max: 0 } },
    };
    shell();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.queryByText(/waiting for your review/)).toBeNull();
    expect(window.sessionStorage.getItem(REMINDER_KEY)).toBeNull();
  });
});
