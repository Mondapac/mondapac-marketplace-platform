// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { forgetCsrfToken } from '../src/account/customer-api.ts';
import { firstReviewLinkOf } from '../src/reviews/first-review-invite.tsx';
import { ProductPage } from '../src/product/product-page.tsx';
import { reviewsPageOf } from '../src/reviews/reviews-model.ts';
import { StoreProvider } from '../src/shell/store-context.tsx';
import { loadProduct } from '../src/storefront/source.ts';
import type { ProductDetail } from '../src/storefront/types.ts';

// "Be the first to review" (reviews v2 phase 5b): the product page invites a signed-in buyer who
// bought the product, had it delivered and may still review it, and only while it has no review.
// Drawn through the whole product page, with the reviews data the page's loader hands it.

vi.mock('next/navigation', () => ({
  usePathname: () => '/p/dates',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
}));

const PRODUCT = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const OTHER = '4f2504e0-4f89-41d3-9a0c-0305e82c3302';
const OFFER = '0f8fad5b-d9cb-469f-a165-70867728950e';
const SELLER = '886313e1-3b8a-5372-9b90-0c9aee199e5d';
const ORDER_LATE = '11111111-2222-4333-8444-555555555555';
const ORDER_SOON = '22222222-2222-4333-8444-555555555555';
const BUYER = { firstName: 'Ali', fullName: 'Ali R.', email: 'ali@example.com', addresses: [] };
// The API's real summary of a product with no review (`shown` is false at a count of zero).
const EMPTY = {
  count: 0,
  averageTimes100: null,
  histogram: [0, 0, 0, 0, 0],
  shown: false,
  tagCounts: [],
};
const ONE = {
  count: 1,
  averageTimes100: 500,
  histogram: [0, 0, 0, 0, 1],
  shown: true,
  tagCounts: [],
};
const TO_REVIEW = 'GET reviews/me/to-review';

let answers: Record<string, { status: number; body?: unknown }>;
let paths: string[];
const fetchMock = vi.fn((url: string, init?: RequestInit) => {
  const path = `${init?.method ?? 'GET'} ${url.replace(/^\/api\//, '')}`;
  paths.push(path);
  const { status, body } = answers[path] ?? { status: 404, body: {} };
  return Promise.resolve(
    new Response(JSON.stringify(body ?? {}), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );
});

const item = (productId: string, sellerOrderId: string, windowEndsAt: string) => ({
  productId,
  offerId: OFFER,
  sellerId: SELLER,
  sellerOrderId,
  deliveredAt: '2026-12-01T00:00:00.000Z',
  windowEndsAt,
});

beforeEach(async () => {
  const found = await loadProduct('whole-chicken');
  if (!found) throw new Error('no sample product');
  sample = found;
  window.matchMedia = (() => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  answers = {};
  paths = [];
  forgetCsrfToken();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function intl(children: ReactNode) {
  return (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      {children}
    </NextIntlClientProvider>
  );
}

function draw({
  summary = EMPTY,
  signedIn = true,
  live = true,
  reviews = true,
}: { summary?: object; signedIn?: boolean; live?: boolean; reviews?: boolean } = {}) {
  const page = reviewsPageOf({ reviews: [], nextCursor: null })!;
  return render(
    intl(
      <StoreProvider live={live} initialLiveCart={null} initialCustomer={signedIn ? BUYER : null}>
        <ProductPage
          product={{ ...sample, id: PRODUCT }}
          category={undefined}
          reviews={reviews ? { summary: summary as never, page, photoBase: null } : null}
        />
      </StoreProvider>,
    ),
  );
}

let sample: ProductDetail;
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('Be the first to review', () => {
  it('invites a buyer who may review it, to the order whose window closes first', async () => {
    answers[TO_REVIEW] = {
      status: 200,
      body: {
        products: [
          item(OTHER, ORDER_SOON, '2026-12-08T00:00:00.000Z'),
          item(PRODUCT.toUpperCase(), ORDER_LATE, '2026-12-20T00:00:00.000Z'),
          item(PRODUCT, ORDER_SOON, '2026-12-10T00:00:00.000Z'),
        ],
        sellerOrders: [],
      },
    };
    draw();
    // The first draw of the whole product page is slow on a shared CI runner (the role query walks
    // the full page), so the wait is longer than Testing Library's 1 s default.
    const link = await screen.findByRole(
      'link',
      { name: 'Write the first review' },
      { timeout: 10_000 },
    );
    expect(link.getAttribute('href')).toBe(
      `/account/reviews?order=${ORDER_SOON}&product=${PRODUCT}`,
    );
    expect(screen.getByText('You bought this')).toBeTruthy();
    // Only the invite: no stars summary, chart, sort or empty list for a product with no review.
    const section = document.querySelector('section#reviews');
    expect(section?.textContent).toContain('You bought this');
    expect(section?.querySelector('.rv-sum, .rv-tools, .rv-none')).toBeNull();
    // A pointer only: nothing is posted.
    expect(paths.filter((path) => path.startsWith('POST'))).toEqual([]);
  });

  it('stays away when the buyer may not review this product', async () => {
    answers[TO_REVIEW] = {
      status: 200,
      body: { products: [item(OTHER, ORDER_SOON, '2026-12-08T00:00:00.000Z')], sellerOrders: [] },
    };
    draw();
    await settle();
    expect(paths).toContain(TO_REVIEW);
    expect(screen.queryByText('You bought this')).toBeNull();
  });

  it('draws no reviews section for a buyer who may not review it', async () => {
    answers[TO_REVIEW] = { status: 200, body: { products: [], sellerOrders: [] } };
    draw();
    await settle();
    expect(document.querySelector('section#reviews')).toBeNull();
    expect(screen.queryByText('Review policy')).toBeNull();
  });

  it('stays away when the read fails', async () => {
    answers[TO_REVIEW] = { status: 503, body: {} };
    draw();
    await settle();
    expect(screen.queryByText('You bought this')).toBeNull();
  });

  it('does not ask once the product has a review, while reviews are off, signed out, or in sample mode', async () => {
    answers[TO_REVIEW] = {
      status: 200,
      body: { products: [item(PRODUCT, ORDER_SOON, '2026-12-10T00:00:00.000Z')], sellerOrders: [] },
    };
    draw({ summary: ONE });
    await settle();
    cleanup();
    draw({ reviews: false });
    await settle();
    cleanup();
    draw({ signedIn: false });
    await settle();
    cleanup();
    draw({ live: false });
    await settle();
    expect(paths).not.toContain(TO_REVIEW);
    expect(screen.queryByText('You bought this')).toBeNull();
  });

  it('builds the link from the order and the product only', () => {
    expect(firstReviewLinkOf({ sellerOrderId: ORDER_SOON, productId: PRODUCT })).toBe(
      `/account/reviews?order=${ORDER_SOON}&product=${PRODUCT}`,
    );
  });
});
