// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { AccountArea, backTarget } from '../src/account/account-area.tsx';
import { useAccountCurrent } from '../src/account/account-nav.ts';
import { forgetClub } from '../src/account/club/club-api.ts';
import { forgetCsrfToken } from '../src/account/customer-api.ts';
import { historyOf, savingsOf } from '../src/account/rewards/history-api.ts';
import { RewardsHistoryPage } from '../src/account/rewards/history-page.tsx';
import { RewardsPage } from '../src/account/rewards/rewards-page.tsx';
import { forgetWallet } from '../src/account/wallet-api.ts';
import { StoreProvider } from '../src/shell/store-context.tsx';
import { isSessionPathAllowed } from '../src/storefront/session-relay.ts';
import { loadAccount } from '../src/storefront/source.ts';

// Savings and activity (marketing plan PR 3.9): the line and the newest rows on Rewards, and their own
// page. Every number is the server's, and one that is not known is never a zero.

const router = { push: () => undefined, refresh: () => undefined, replace: () => undefined };
let pathname = '/account/rewards/history';
vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => router,
  notFound: () => undefined,
}));

const SAVINGS = 'GET orders/savings';
const NEWEST = 'GET promotions/rewards/history?limit=10';
const PAGE = 'GET promotions/rewards/history?limit=20';
const ORDER = '0192b3c4-d5e6-7f80-91a2-b3c4d5e6f701';

type Answer = { status: number; body?: unknown };
let answers: Record<string, Answer>;
const fetchMock = vi.fn((url: string, init?: RequestInit) => {
  const { status, body } = answers[`${init?.method ?? 'GET'} ${url.replace(/^\/api\//, '')}`] ?? {
    status: 404,
  };
  return Promise.resolve(
    new Response(JSON.stringify(body ?? {}), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );
});

const saved = (over: Record<string, unknown> = {}): Answer => ({
  status: 200,
  body: {
    year: 2026,
    currency: 'AUD',
    discountMinor: '4200',
    deliveryMinor: '1500',
    creditMinor: '720',
    totalMinor: '6420',
    ...over,
  },
});
const nothing = saved({
  discountMinor: '0',
  deliveryMinor: '0',
  creditMinor: '0',
  totalMinor: '0',
});
const row = (id: string, kind: string, amountMinor: string, over: object = {}) => ({
  id,
  kind,
  at: '2025-12-20T20:00:00Z',
  amountMinor,
  orderId: null,
  ...over,
});
const rows = (items: unknown[], nextCursor: string | null = null): Answer => ({
  status: 200,
  body: { currency: 'AUD', items, nextCursor },
});
const down: Answer = { status: 503, body: { code: 'promotions.unavailable' } };

beforeEach(() => {
  pathname = '/account/rewards/history';
  answers = {
    'GET identity/customer/session': {
      status: 200,
      body: {
        accountId: 'a1',
        email: 'jo@example.com',
        displayName: 'Jo',
        csrfToken: 'csrf-1',
        marketTimezone: 'Australia/Brisbane',
      },
    },
    'GET customers/me/addresses': { status: 200, body: { addresses: [], limit: 10 } },
    'GET promotions/coupons/mine': {
      status: 200,
      body: { coupons: [], canAddCode: true, firstOrder: null },
    },
    'GET wallet/me': { status: 404, body: { code: 'wallet.disabled' } },
    'GET memberships/me/club': { status: 404, body: { code: 'memberships.club-closed' } },
    // The points have their own spec (rewards-points.spec.tsx).
    'GET loyalty/mine': { status: 404, body: { code: 'loyalty.disabled' } },
    'GET promotions/referral/me': { status: 404, body: { code: 'promotions.not-found' } },
    'GET promotions/referral/invite': { status: 200, body: { canJoin: false, invite: null } },
    [SAVINGS]: saved(),
    [NEWEST]: rows([]),
    [PAGE]: rows([]),
  };
  forgetCsrfToken();
  forgetWallet();
  forgetClub();
  sessionStorage.clear();
  localStorage.clear();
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

async function draw(page: ReactNode) {
  const sample = await loadAccount();
  return render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider live initialLiveCart={null}>
        <AccountArea
          source={{ ...sample, live: true, orders: [], marketTimezone: 'Australia/Brisbane' }}
        >
          {page}
        </AccountArea>
      </StoreProvider>
    </NextIntlClientProvider>,
  );
}
const part = (name: string) => screen.findByRole('region', { name });
const again = (inside: HTMLElement) =>
  fireEvent.click(within(inside).getByRole('button', { name: 'Try again' }));

describe('the way to the API', () => {
  it('is open for the two reads only, and its menu entry is Rewards', () => {
    expect(isSessionPathAllowed('GET', ['orders', 'savings'])).toBe(true);
    expect(isSessionPathAllowed('GET', ['promotions', 'rewards', 'history'])).toBe(true);
    expect(isSessionPathAllowed('POST', ['promotions', 'rewards', 'history'])).toBe(false);
    let current: string | undefined;
    const Current = () => {
      current = useAccountCurrent();
      return null;
    };
    render(<Current />);
    expect(current).toBe('/account/rewards');
    expect(backTarget(pathname)).toEqual({ href: '/account/rewards', key: 'rewards' });
  });

  it('shows no sum with a hole in it, and leaves out a row it cannot name', () => {
    const { body } = saved({ creditMinor: null });
    expect(savingsOf(body as Record<string, unknown>)).toBeUndefined();
    const page = rows([
      row('a', 'coupon-used', '-500'),
      row('b', 'points-earned', '105'),
      row('c', 'credit-added', 'x'),
    ]).body as Record<string, unknown>;
    expect(historyOf(page)?.events.map(({ id }) => id)).toEqual(['a']);
    expect(historyOf({ ...page, items: null })).toBeUndefined();
  });
});

describe('on Rewards', () => {
  beforeEach(() => {
    pathname = '/account/rewards';
  });

  it('says what was saved this year and the three newest rows, with the way to all of them', async () => {
    answers[NEWEST] = rows([
      row('a', 'coupon-used', '-500', { orderId: ORDER }),
      row('b', 'credit-from-invite', '1000'),
      row('c', 'credit-used', '-240', { orderId: ORDER }),
      row('d', 'credit-added', '900'),
    ]);
    await draw(<RewardsPage />);
    const latest = await part('Latest activity');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Rewards');
    expect(
      screen.getByRole('link', { name: 'You saved A$64.20 this year' }).getAttribute('href'),
    ).toBe('/account/rewards/history');
    // The day is the Market's: 20:00 UTC is the next morning in Brisbane.
    expect(
      within(latest)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([
      'Dec 21, 2025Coupon used−A$5.00',
      'Dec 21, 2025Reward for an invite+A$10.00',
      'Dec 21, 2025Store credit used−A$2.40',
    ]);
    expect(
      within(latest).getByRole('link', { name: 'See all activity' }).getAttribute('href'),
    ).toBe('/account/rewards/history');
  });

  it('says nothing of savings or activity while there are none', async () => {
    answers[SAVINGS] = nothing;
    await draw(<RewardsPage />);
    await part('Coupons and vouchers');
    expect(screen.queryByText(/saved/)).toBeNull();
    expect(screen.queryByText('Latest activity')).toBeNull();
  });

  it('each that fails says so, is tried again alone and takes the focus when it is there', async () => {
    answers[SAVINGS] = { status: 503 };
    answers[NEWEST] = down;
    await draw(<RewardsPage />);
    const latest = await part('Latest activity');
    expect(within(latest).getByRole('status').textContent).toBe(
      'We can’t show your activity right now.',
    );
    expect(screen.getByText('We can’t show your savings right now.')).toBeTruthy();
    expect(screen.queryByText(/A\$0/)).toBeNull();

    answers[NEWEST] = rows([row('a', 'credit-added', '900')]);
    again(latest);
    await within(latest).findByText('+A$9.00');
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Latest activity'));

    // Read again, and there is nothing to say: the focus goes to the title of the page.
    answers[SAVINGS] = nothing;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Rewards'));
    expect(screen.queryByText(/savings/)).toBeNull();
  });
});

describe('the page', () => {
  it('writes what the savings are made of, without the parts that are nothing', async () => {
    answers[SAVINGS] = saved({ deliveryMinor: '0', totalMinor: '4920' });
    await draw(<RewardsHistoryPage />);
    const card = await part('Your savings in 2026');
    expect(within(card).getByText('A$49.20')).toBeTruthy();
    expect(
      within(card)
        .getAllByRole('term')
        .map((term) => term.textContent),
    ).toEqual(['Discounts on items', 'Free store credit you used']);
    expect(card.textContent).toContain('Refunded items are not counted.');
    expect(screen.getByRole('heading', { name: 'No activity yet' })).toBeTruthy();
  });

  it('says plainly that nothing was saved yet', async () => {
    answers[SAVINGS] = nothing;
    await draw(<RewardsHistoryPage />);
    const card = await part('Your savings in 2026');
    expect(card.textContent).toContain('No savings yet this year.');
    expect(card.textContent).not.toContain('A$0');
  });

  it('leads a row to its order, and shows more until there is no more', async () => {
    answers[PAGE] = rows([row('a', 'coupon-used', '-500', { orderId: ORDER })], 'next-1');
    await draw(<RewardsHistoryPage />);
    const log = await part('Activity');
    expect(
      within(log)
        .getByRole('link', { name: 'View order, Coupon used, Dec 21, 2025' })
        .getAttribute('href'),
    ).toBe(`/account/orders/${ORDER}`);

    // The next page cannot be read: what is there stays, and so does the button.
    fireEvent.click(within(log).getByRole('button', { name: 'Show more' }));
    await within(log).findByText('We could not load more. Try again.');
    expect(within(log).getAllByRole('listitem')).toHaveLength(1);

    answers[`${PAGE}&cursor=next-1`] = rows([row('b', 'credit-expired', '-200')]);
    fireEvent.click(within(log).getByRole('button', { name: 'Show more' }));
    await within(log).findByText('Store credit expired');
    expect(within(log).getAllByRole('listitem')).toHaveLength(2);
    expect(within(log).queryByRole('button', { name: 'Show more' })).toBeNull();
    await waitFor(() =>
      expect(document.activeElement?.textContent).toContain('Store credit expired'),
    );
  });

  it.each([
    ['the activity page', PAGE, <RewardsHistoryPage key="p" />],
    ['the savings of the activity page', SAVINGS, <RewardsHistoryPage key="s" />],
    ['the Rewards page', NEWEST, <RewardsPage key="r" />],
    ['the coupons of the Rewards page', 'GET promotions/coupons/mine', <RewardsPage key="c" />],
  ])('asks for the log-in when the session ended, on %s', async (_name, read, page) => {
    answers[read] = { status: 401 };
    await draw(page);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Log in or create account' }),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.queryByText('No activity yet')).toBeNull();
  });

  it('asks for the log-in when the session ended before the next page', async () => {
    answers[PAGE] = rows([row('a', 'credit-used', '-300')], 'next-1');
    answers[`${PAGE}&cursor=next-1`] = { status: 401 };
    await draw(<RewardsHistoryPage />);
    const more = await screen.findByRole('button', { name: 'Show more' });
    more.focus();
    fireEvent.click(more);
    const heading = await screen.findByRole('heading', { name: 'Log in or create account' });
    // The button that had the focus is gone.
    expect(document.activeElement).toBe(heading);
  });

  it('keeps one part when the other fails', async () => {
    answers[PAGE] = down;
    await draw(<RewardsHistoryPage />);
    const log = await part('Activity');
    expect(within(log).getByRole('status').textContent).toBe(
      'We can’t show your activity right now.',
    );
    expect(await part('Your savings in 2026')).toBeTruthy();
    answers[PAGE] = rows([row('a', 'credit-returned', '300', { orderId: ORDER })]);
    again(log);
    await screen.findByText('Store credit returned from an order');
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Activity'));
  });
});
