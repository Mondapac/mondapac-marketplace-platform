// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { AccountArea } from '../src/account/account-area.tsx';
import { forgetReviewsOpen } from '../src/account/account-nav.ts';
import { forgetCsrfToken } from '../src/account/customer-api.ts';
import { AccountReviews } from '../src/account/reviews.tsx';
import { ownReviewOf } from '../src/reviews/reviews-model.ts';
import { Rail } from '../src/shell/rail.tsx';
import { StoreProvider } from '../src/shell/store-context.tsx';
import { loadAccount } from '../src/storefront/source.ts';

// The Reviews entry of the account menu (only while reviews are open) and the plain-language
// reason on a review a moderator took down.

vi.mock('next/navigation', () => ({
  usePathname: () => '/account/reviews',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
}));

const PRODUCT = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const OFFER = '0f8fad5b-d9cb-469f-a165-70867728950e';
const SELLER = '886313e1-3b8a-5372-9b90-0c9aee199e5d';
const REVIEW = 'aaaaaaaa-2222-4333-8444-555555555555';

type Answer = { status: number; body?: unknown };
let answers: Record<string, Answer>;
const fetchMock = vi.fn((url: string, init?: RequestInit) => {
  const path = url.replace(/^\/api\//, '');
  const { status, body } = answers[`${init?.method ?? 'GET'} ${path}`] ?? { status: 404, body: {} };
  return Promise.resolve(
    new Response(JSON.stringify(body ?? {}), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );
});

const signedIn = {
  status: 200,
  body: { accountId: 'a1', email: 'jo@example.com', displayName: 'Jo', csrfToken: 'csrf-1' },
};
const NONE = { products: [], sellerOrders: [] };
const own = (extra: object = {}) => ({
  id: REVIEW,
  productId: PRODUCT,
  offerId: OFFER,
  sellerId: SELLER,
  rating: 2,
  title: 'Bad',
  body: 'Not happy.',
  locale: 'en',
  anonymous: false,
  status: 'hidden',
  createdAt: '2026-10-12T00:00:00.000Z',
  editedAt: null,
  publishedAt: null,
  lastPurchaseAt: '2026-10-12T00:00:00.000Z',
  editableUntil: '2020-01-01T00:00:00.000Z',
  hiddenReason: null,
  ...extra,
});

beforeEach(() => {
  answers = { 'GET identity/customer/session': signedIn };
  forgetCsrfToken();
  forgetReviewsOpen();
  vi.stubGlobal('fetch', fetchMock);
  window.matchMedia = (() => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  fetchMock.mockClear();
});

const intl = (children: React.ReactNode) => (
  <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    {children}
  </NextIntlClientProvider>
);

describe('the Reviews entry of the account menu', () => {
  const draw = async () => {
    const account = await loadAccount();
    return render(
      intl(
        <StoreProvider live initialLiveCart={null} initialCustomer={account.customer}>
          <Rail />
        </StoreProvider>,
      ),
    );
  };
  const menu = () => screen.getByRole('navigation', { name: 'Main menu' });

  it('shows once reviews are open, after My stores and before Notifications and Settings', async () => {
    answers['GET reviews/me/to-review'] = { status: 200, body: NONE };
    await draw();
    expect(await within(menu()).findByRole('link', { name: 'Reviews' })).toBeTruthy();
    const names = within(menu())
      .getAllByRole('link')
      .filter((a) => a.getAttribute('href')?.startsWith('/account'))
      .map((a) => a.textContent);
    expect(names.slice(-4)).toEqual(['My stores', 'Reviews', 'Notifications', 'Settings']);
  });

  it('is not there while reviews are off', async () => {
    answers['GET reviews/me/to-review'] = {
      status: 404,
      body: { statusCode: 404, code: 'reviews.disabled' },
    };
    await draw();
    await screen.findByRole('navigation', { name: 'Main menu' });
    await vi.waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith('/api/reviews/me/to-review', expect.anything()),
    );
    expect(within(menu()).queryByRole('link', { name: 'Reviews' })).toBeNull();
  });
});

describe('why a review was taken down', () => {
  it('reads only a reason from the closed list', () => {
    expect(ownReviewOf(own({ hiddenReason: 'spam' }))?.hiddenReason).toBe('spam');
    expect(ownReviewOf(own({ hiddenReason: 'because I said so' }))?.hiddenReason).toBeNull();
    expect(ownReviewOf(own({ hiddenReason: 5 }))?.hiddenReason).toBeNull();
  });

  async function draw(review: object) {
    answers['GET reviews/me/to-review'] = { status: 200, body: NONE };
    answers['GET reviews/me'] = { status: 200, body: { reviews: [review], sellerRatings: [] } };
    answers['GET customers/me/addresses'] = { status: 200, body: { addresses: [], limit: 10 } };
    const sample = await loadAccount();
    return render(
      intl(
        <StoreProvider live initialLiveCart={null}>
          <main>
            <AccountArea source={{ ...sample, live: true, orders: [] }}>
              <AccountReviews />
            </AccountArea>
          </main>
        </StoreProvider>,
      ),
    );
  }

  it('says why in plain words, with a link to the review policy', async () => {
    await draw(own({ hiddenReason: 'irrelevant' }));
    expect(await screen.findByText(/it was not about the product or the order/)).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Review policy' });
    expect(link.getAttribute('href')).toBe('/review-policy');
  });

  it('uses a general line when no reason is shown, and says nothing for a published review', async () => {
    await draw(own({ hiddenReason: null }));
    expect(await screen.findByText(/did not follow our review rules/)).toBeTruthy();
    cleanup();
    await draw(own({ status: 'published', hiddenReason: null }));
    await screen.findByText('Not happy.');
    expect(screen.queryByText(/we took this review down/i)).toBeNull();
  });
});
