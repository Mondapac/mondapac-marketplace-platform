// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { AccountArea } from '../src/account/account-area.tsx';
import { forgetReviewsOpen } from '../src/account/account-nav.ts';
import { forgetCsrfToken } from '../src/account/customer-api.ts';
import { noticeOf, noticePageOf } from '../src/account/notices-api.ts';
import { AccountNotices, forgetUnreadNotices } from '../src/account/notices.tsx';
import { Rail } from '../src/shell/rail.tsx';
import { StoreProvider } from '../src/shell/store-context.tsx';
import { loadAccount } from '../src/storefront/source.ts';

// The buyer's notices (reviews v2 phase 5): the Notifications page words each kind, names the
// product from the buyer's own reviews and orders, says why a review was taken down, marks the
// notices read once seen; the menu shows the unread count for a live signed-in buyer only.

vi.mock('next/navigation', () => ({
  usePathname: () => '/account/notifications',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
}));

const PRODUCT = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const REVIEW = 'aaaaaaaa-2222-4333-8444-555555555555';
const N1 = '01990000-0000-7000-8000-000000000001';
const N2 = '01990000-0000-7000-8000-000000000002';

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
const notice = (id: string, kind: string, params: object = {}, read = false) => ({
  id,
  kind,
  params: { reviewId: REVIEW, productId: PRODUCT, ...params },
  createdAt: '2026-12-06T10:00:00Z',
  read,
  customerShortName: null,
});
const LIST = 'GET notifications/me/notices?show=all';

beforeEach(() => {
  answers = { 'GET identity/customer/session': signedIn };
  forgetCsrfToken();
  forgetReviewsOpen();
  forgetUnreadNotices();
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

describe('reading a notice', () => {
  it('keeps the kinds the page words, and only the ids and the reason', () => {
    expect(noticeOf(notice(N1, 'customer.review-hidden', { reason: 'spam' }))).toEqual({
      id: N1,
      kind: 'customer.review-hidden',
      reviewId: REVIEW,
      productId: PRODUCT,
      reason: 'spam',
      count: null,
      createdAt: '2026-12-06T10:00:00Z',
      read: false,
    });
    expect(noticeOf(notice(N1, 'customer.review-helpful', { count: 3 }))?.count).toBe(3);
    // The helpful notice is worded with its count; without a whole count above zero it is left out.
    expect(noticeOf(notice(N1, 'customer.review-helpful'))).toBeNull();
    expect(noticeOf(notice(N1, 'customer.review-helpful', { count: 0 }))).toBeNull();
    expect(noticeOf(notice(N1, 'customer.review-helpful', { count: '3' }))).toBeNull();
    expect(noticeOf(notice(N1, 'customer.something-new'))).toBeNull();
    expect(noticeOf({ id: N1, kind: 'customer.review-held' })).toBeNull();
    expect(
      noticePageOf({ items: [notice(N1, 'customer.review-held'), 'x'], next: N1 })?.items,
    ).toHaveLength(1);
    expect(noticePageOf({})).toBeUndefined();
  });
});

describe('the Notifications page', () => {
  async function draw() {
    answers['GET reviews/me'] = {
      status: 200,
      body: { reviews: [], sellerRatings: [] },
    };
    answers['GET customers/me/addresses'] = { status: 200, body: { addresses: [], limit: 10 } };
    const sample = await loadAccount();
    return render(
      intl(
        <StoreProvider live initialLiveCart={null}>
          <main>
            <AccountArea source={{ ...sample, live: true, orders: [] }}>
              <AccountNotices />
            </AccountArea>
          </main>
        </StoreProvider>,
      ),
    );
  }

  it('words each notice, says why a review was taken down, and marks them read', async () => {
    answers[LIST] = {
      status: 200,
      body: {
        items: [
          notice(N2, 'customer.review-removed', { reason: 'defamatory' }),
          notice(N1, 'customer.review-replied', {}, true),
        ],
        next: null,
      },
    };
    answers['POST notifications/me/notices/read-all'] = { status: 200, body: { marked: 1 } };
    await draw();
    const list = await screen.findByRole('list');
    const [removed, replied] = within(list).getAllByRole('listitem');
    expect(removed!.textContent).toContain('Removed');
    expect(removed!.textContent).toContain('We removed your review of a product.');
    expect(removed!.textContent).toContain('false claims about a person or business');
    expect(within(removed!).getByRole('link', { name: 'Review policy' })).toBeTruthy();
    expect(removed!.textContent).toContain('New');
    expect(replied!.textContent).toContain('The seller replied to your review of a product.');
    expect(replied!.textContent).not.toContain('New');
    expect(
      within(replied!)
        .getByRole('link', { name: 'The seller replied to your review of a product.' })
        .getAttribute('href'),
    ).toBe('/account/reviews');
    await vi.waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/notifications/me/notices/read-all',
        expect.objectContaining({ method: 'POST' }),
      ),
    );
  });

  it('words the helpful notice with its count', async () => {
    answers[LIST] = {
      status: 200,
      body: {
        items: [
          notice(N2, 'customer.review-helpful', { count: 1 }, true),
          notice(N1, 'customer.review-helpful', { count: 4 }, true),
        ],
        next: null,
      },
    };
    await draw();
    const list = await screen.findByRole('list');
    const [one, four] = within(list).getAllByRole('listitem');
    expect(one!.textContent).toContain('Helpful');
    expect(one!.textContent).toContain('was marked helpful 1 time so far');
    expect(four!.textContent).toContain('was marked helpful 4 times so far');
  });

  it('says so when there is nothing, and marks nothing', async () => {
    answers[LIST] = { status: 200, body: { items: [], next: null } };
    await draw();
    expect(await screen.findByText('No notifications yet')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalledWith(
      '/api/notifications/me/notices/read-all',
      expect.anything(),
    );
  });

  it('pages to older notices', async () => {
    answers[LIST] = {
      status: 200,
      body: { items: [notice(N2, 'customer.review-held', {}, true)], next: N2 },
    };
    answers[`${LIST}&before=${N2}`] = {
      status: 200,
      body: { items: [notice(N1, 'customer.review-published', {}, true)], next: null },
    };
    await draw();
    (await screen.findByRole('button', { name: 'Show older' })).click();
    expect(await screen.findByText(/was checked and is now visible/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show older' })).toBeNull();
  });
});

describe('the Notifications entry of the account menu', () => {
  const menu = () => screen.getByRole('navigation', { name: 'Main menu' });

  it('shows the unread count for a live signed-in buyer', async () => {
    answers['GET notifications/me/notices/unread-count'] = {
      status: 200,
      body: { unread: 3, newest: null },
    };
    const account = await loadAccount();
    render(
      intl(
        <StoreProvider live initialLiveCart={null} initialCustomer={account.customer}>
          <Rail />
        </StoreProvider>,
      ),
    );
    const link = await within(menu()).findByRole('link', { name: /Notifications/ });
    await vi.waitFor(() => expect(link.textContent).toContain('3 new notifications'));
  });

  it('is not there in the sample store', async () => {
    const account = await loadAccount();
    render(
      intl(
        <StoreProvider initialLiveCart={null} initialCustomer={account.customer}>
          <Rail />
        </StoreProvider>,
      ),
    );
    await screen.findByRole('navigation', { name: 'Main menu' });
    expect(within(menu()).queryByRole('link', { name: /Notifications/ })).toBeNull();
  });
});
