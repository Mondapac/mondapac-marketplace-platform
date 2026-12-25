// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { AccountArea } from '../src/account/account-area.tsx';
import { forgetReviewsOpen } from '../src/account/account-nav.ts';
import { StoreCredit } from '../src/account/credit.tsx';
import { forgetCsrfToken } from '../src/account/customer-api.ts';
import { forgetUnreadNotices } from '../src/account/notices.tsx';
import { AccountOverview } from '../src/account/overview.tsx';
import { forgetWallet, walletOf } from '../src/account/wallet-api.ts';
import { StoreProvider } from '../src/shell/store-context.tsx';
import { isSessionPathAllowed } from '../src/storefront/session-relay.ts';
import { loadAccount } from '../src/storefront/source.ts';

// Store credit on the account home ("You" hub PR 3): the wallet read through the relay, the Credit
// quick button (with its amount while the wallet is active, the plain word while credit is held)
// and the Store credit page.

vi.mock('next/navigation', () => ({
  usePathname: () => '/account',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
}));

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

const wallet = (over: Record<string, unknown> = {}) => ({
  status: 200,
  body: {
    currency: 'AUD',
    available: '1250',
    held: '0',
    marketStatus: 'active',
    expiringSoon: [],
    ...over,
  },
});

beforeEach(() => {
  answers = {
    'GET identity/customer/session': {
      status: 200,
      body: { accountId: 'a1', email: 'jo@example.com', displayName: 'Jo', csrfToken: 'csrf-1' },
    },
    'GET customers/me/addresses': { status: 200, body: { addresses: [], limit: 10 } },
  };
  forgetCsrfToken();
  forgetReviewsOpen();
  forgetUnreadNotices();
  forgetWallet();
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

async function draw(page: React.ReactNode) {
  const sample = await loadAccount();
  return render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider live initialLiveCart={null}>
        <main>
          <AccountArea source={{ ...sample, live: true, orders: [] }}>{page}</AccountArea>
        </main>
      </StoreProvider>
    </NextIntlClientProvider>,
  );
}

const walletReads = () =>
  fetchMock.mock.calls.filter(([url]) => String(url) === '/api/wallet/me').length;

describe('the relay', () => {
  it('lets the buyer read only their own wallet, by GET', () => {
    expect(isSessionPathAllowed('GET', ['wallet', 'me'])).toBe(true);
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'])
      expect(isSessionPathAllowed(method, ['wallet', 'me'])).toBe(false);
    // The history, the admin switch and any other wallet route stay out.
    expect(isSessionPathAllowed('GET', ['wallet', 'me', 'history'])).toBe(false);
    expect(isSessionPathAllowed('GET', ['wallet', 'admin', 'settings'])).toBe(false);
    expect(isSessionPathAllowed('GET', ['wallet'])).toBe(false);
  });
});

describe('reading the wallet', () => {
  it('keeps a well formed answer as money in minor units', () => {
    expect(
      walletOf({
        ...wallet({
          held: '300',
          marketStatus: 'paused',
          expiringSoon: [{ amount: '500', expiresAt: '2026-12-20T13:00:00Z' }],
        }).body,
      }),
    ).toEqual({
      available: { amount: 1250, currency: 'AUD' },
      held: { amount: 300, currency: 'AUD' },
      status: 'paused',
      expiringSoon: [
        { amount: { amount: 500, currency: 'AUD' }, expiresAt: '2026-12-20T13:00:00Z' },
      ],
      // An API that does not name it (one from before) takes no credit at checkout.
      spendsAtCheckout: false,
    });
  });

  it.each([
    ['a bad currency', { currency: 'aud' }],
    ['an amount that is not a whole number', { available: '12.50' }],
    ['an amount past a safe integer', { available: '9999999999999999999' }],
    ['a state the page does not know', { marketStatus: 'off' }],
    ['no expiring list', { expiringSoon: null }],
    ['an expiring lot without a date', { expiringSoon: [{ amount: '5', expiresAt: 'soon' }] }],
  ])('refuses %s', (_name, over) => {
    expect(walletOf(wallet(over).body)).toBeUndefined();
  });
});

describe('the account home', () => {
  it('active with credit: Credit with its amount among the buttons', async () => {
    answers['GET wallet/me'] = wallet();
    await draw(<AccountOverview />);
    const quick = await screen.findByRole('navigation', { name: 'Shortcuts' });
    const credit = await within(quick).findByRole('link', { name: /Credit/ });
    expect(credit.querySelector('b')?.textContent).toBe('Credit A$12.50');
    expect(credit.getAttribute('href')).toBe('/account/credit');
    // Credit takes the second place (where Buy again was): six buttons, Credit after Your orders.
    const names = within(quick)
      .getAllByRole('link')
      .map((a) => a.querySelector('b')?.textContent);
    expect(names).toEqual([
      'Your orders',
      'Credit A$12.50',
      'Saved lists',
      'Rewards',
      'My stores',
      'Help',
    ]);
    expect(within(quick).queryByRole('link', { name: /Buy again/ })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Your account' })).toBeNull();
    expect(walletReads()).toBe(1);
  });

  it('no credit to spend: the plain Store credit button (the page says why)', async () => {
    answers['GET wallet/me'] = wallet({ available: '0' });
    await draw(<AccountOverview />);
    const quick = await screen.findByRole('navigation', { name: 'Shortcuts' });
    const credit = await within(quick).findByRole('link', { name: 'Store credit' });
    expect(credit.getAttribute('href')).toBe('/account/credit');
  });

  it.each([
    ['a paused wallet', { marketStatus: 'paused' }],
    ['a frozen wallet', { marketStatus: 'frozen' }],
  ])(
    '%s with credit: the plain Store credit button keeps the page one tap away',
    async (_n, over) => {
      answers['GET wallet/me'] = wallet(over);
      await draw(<AccountOverview />);
      const quick = await screen.findByRole('navigation', { name: 'Shortcuts' });
      const credit = await within(quick).findByRole('link', { name: 'Store credit' });
      expect(credit.getAttribute('href')).toBe('/account/credit');
    },
  );

  it('wallet off (404 wallet.disabled) or a failed read: no Credit button', async () => {
    answers['GET wallet/me'] = { status: 404, body: { code: 'wallet.disabled' } };
    await draw(<AccountOverview />);
    await vi.waitFor(() => expect(walletReads()).toBe(1));
    expect(screen.queryByRole('link', { name: /credit/i })).toBeNull();
  });
});

describe('the Store credit page', () => {
  it('shows what can be spent, what is held and what ends soon, the money left to right', async () => {
    answers['GET wallet/me'] = wallet({
      held: '300',
      expiringSoon: [{ amount: '500', expiresAt: '2026-12-20T13:00:00Z' }],
    });
    await draw(<StoreCredit />);
    expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe('Store credit');
    const card = await screen.findByRole('region', { name: 'Available to spend' });
    expect(card.querySelector('.you-credit-sum')?.textContent).toBe('A$12.50');
    expect(card.textContent).toContain('A$3.00 set aside for orders in progress');
    const soon = screen.getByRole('region', { name: 'Ending soon' });
    expect(within(soon).getByRole('listitem').textContent).toBe('A$5.00 ends on Dec 20, 2026');
  });

  it('a paused wallet says the credit is kept but cannot be used now', async () => {
    answers['GET wallet/me'] = wallet({ marketStatus: 'frozen' });
    await draw(<StoreCredit />);
    const card = await screen.findByRole('region', { name: 'Available to spend' });
    expect(card.textContent).toContain('cannot be used right now');
  });

  it('wallet off: says the store offers no credit', async () => {
    answers['GET wallet/me'] = { status: 404, body: { code: 'wallet.disabled' } };
    await draw(<StoreCredit />);
    expect(await screen.findByRole('heading', { name: 'No store credit here' })).toBeTruthy();
  });

  it('a failed read offers Try again, which reads once more', async () => {
    answers['GET wallet/me'] = { status: 503, body: { code: 'wallet.unavailable' } };
    await draw(<StoreCredit />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Your credit could not be loaded.');
    answers['GET wallet/me'] = wallet();
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    const card = await screen.findByRole('region', { name: 'Available to spend' });
    expect(card.querySelector('.you-credit-sum')?.textContent).toBe('A$12.50');
    expect(walletReads()).toBe(2);
  });
});
