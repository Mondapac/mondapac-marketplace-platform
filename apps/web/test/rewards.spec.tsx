// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { AccountArea, backTarget } from '../src/account/account-area.tsx';
import { forgetReviewsOpen, useAccountCurrent } from '../src/account/account-nav.ts';
import { forgetClub } from '../src/account/club/club-api.ts';
import { forgetCsrfToken } from '../src/account/customer-api.ts';
import { daysLeft, nextStepOf } from '../src/account/rewards/next-step.ts';
import { rewardsOf, type MyCoupon } from '../src/account/rewards/rewards-api.ts';
import { RewardsPage } from '../src/account/rewards/rewards-page.tsx';
import { forgetWallet, type WalletView } from '../src/account/wallet-api.ts';
import { StoreProvider, useStore } from '../src/shell/store-context.tsx';
import { isSessionPathAllowed } from '../src/storefront/session-relay.ts';
import { loadAccount } from '../src/storefront/source.ts';

// The Rewards page (marketing plan PR 1.5): each block on its own read, the coupons with Use, the code
// box, the next step, and what a buyer with nothing sees.

const push = vi.fn();
const refresh = vi.fn();
// One object, as Next gives.
const router = { push, refresh, replace: () => undefined };
let pathname = '/account/rewards';
vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => router,
  notFound: () => undefined,
}));

const DAY = 86_400_000;
const inDays = (n: number) => new Date(Date.now() + n * DAY).toISOString();

const MINE = 'GET promotions/coupons/mine';
const ADD = 'POST promotions/coupons';
const WALLET = 'GET wallet/me';
const CLUB = 'GET memberships/me/club';
const SAVINGS = 'GET orders/savings';
const HISTORY = 'GET promotions/rewards/history?limit=10';

type Answer = { status: number; body?: unknown };
let answers: Record<string, Answer | (() => Answer)>;
const fetchMock = vi.fn((url: string, init?: RequestInit) => {
  const found = answers[`${init?.method ?? 'GET'} ${url.replace(/^\/api\//, '')}`];
  const { status, body } = (typeof found === 'function' ? found() : found) ?? { status: 404 };
  return Promise.resolve(
    new Response(JSON.stringify(body ?? {}), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );
});

const coupon = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  kind: 'code',
  use: `SAVED-${id}`,
  code: null,
  state: 'ready',
  reward: { kind: 'FIXED', bps: null, amountMinor: '800' },
  currency: 'AUD',
  capMinor: null,
  minSpendMinor: null,
  endsAt: null,
  maxUses: 1,
  uses: 0,
  limitedItems: false,
  store: null,
  ...over,
});
const BAKERY = coupon('bakery', {
  minSpendMinor: '6000',
  endsAt: inDays(4),
  limitedItems: true,
  store: { name: 'Sample Bakery', slug: 'sample-bakery' },
});
const mine = (coupons: unknown[], over: Record<string, unknown> = {}): Answer => ({
  status: 200,
  body: { coupons, canAddCode: true, firstOrder: null, ...over },
});
const wallet = (over: Record<string, unknown> = {}): Answer => ({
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
const plan = (key: string, tone: string) => ({ key, names: { en: key }, tone });
const club = (over: Record<string, unknown> = {}): Answer => ({
  status: 200,
  body: {
    state: 'known',
    club: {
      currency: 'AUD',
      plan: plan('Silver', 'silver'),
      lastDay: null,
      endsSoon: false,
      movedDownFrom: null,
      next: {
        plan: plan('Gold', 'gold'),
        conditions: {
          mode: 'all',
          items: [
            { kind: 'spend', met: false, have: '31800', need: '50000', days: 90, minOrder: null },
          ],
        },
      },
      keep: null,
      planSpend: null,
      benefits: [],
      ...over,
    },
  },
});

beforeEach(() => {
  pathname = '/account/rewards';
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
    [MINE]: mine([]),
    [WALLET]: { status: 404, body: { code: 'wallet.disabled' } },
    [CLUB]: { status: 404, body: { code: 'memberships.club-closed' } },
    // The points have their own spec (rewards-points.spec.tsx).
    'GET loyalty/mine': { status: 404, body: { code: 'loyalty.disabled' } },
    // The invites have their own spec (invite-friends.spec.tsx).
    'GET promotions/referral/me': { status: 404, body: { code: 'promotions.not-found' } },
    'GET promotions/referral/invite': { status: 200, body: { canJoin: false, invite: null } },
    // The savings and the activity have their own spec (rewards-history.spec.tsx).
    [SAVINGS]: {
      status: 200,
      body: {
        year: 2026,
        currency: 'AUD',
        discountMinor: '0',
        deliveryMinor: '0',
        creditMinor: '0',
        totalMinor: '0',
      },
    },
    [HISTORY]: { status: 200, body: { currency: 'AUD', items: [], nextCursor: null } },
  };
  forgetCsrfToken();
  forgetReviewsOpen();
  forgetWallet();
  forgetClub();
  push.mockClear();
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

let discount: ReturnType<typeof useStore>['discount'];
function Kept() {
  discount = useStore().discount;
  return null;
}

async function draw(marketTimezone = 'Australia/Brisbane') {
  const sample = await loadAccount();
  return render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider live initialLiveCart={null}>
        <Kept />
        <main>
          <AccountArea
            source={{
              ...sample,
              live: true,
              orders: [],
              ...(marketTimezone === '' ? {} : { marketTimezone }),
            }}
          >
            <RewardsPage />
          </AccountArea>
        </main>
      </StoreProvider>
    </NextIntlClientProvider>,
  );
}
const coupons = () => screen.findByRole('region', { name: 'Coupons and vouchers' });

describe('the relay', () => {
  it('lets a buyer list their coupons and add a code, and nothing of an admin', () => {
    expect(isSessionPathAllowed('GET', ['promotions', 'coupons', 'mine'])).toBe(true);
    expect(isSessionPathAllowed('POST', ['promotions', 'coupons'])).toBe(true);
    expect(isSessionPathAllowed('GET', ['promotions', 'coupons'])).toBe(false);
    expect(isSessionPathAllowed('POST', ['promotions', 'coupons', 'mine'])).toBe(false);
    expect(isSessionPathAllowed('POST', ['promotions', 'admin', 'coupons', 'x', 'cancel'])).toBe(
      false,
    );
  });
});

describe('reading the answer', () => {
  it('leaves out what cannot be shown truly: a cancelled one, and one with a part that cannot be read', () => {
    const read = rewardsOf({
      canAddCode: true,
      firstOrder: null,
      coupons: [
        coupon('ok'),
        coupon('cancelled', { state: 'cancelled' }),
        coupon('no-reward', { reward: { kind: 'GIFT' } }),
        coupon('bad-minimum', { minSpendMinor: '60.00' }),
        coupon('bad-end', { endsAt: 'soon' }),
        null,
      ],
    });
    expect(read?.coupons.map(({ id }) => id)).toEqual(['ok']);
    expect(rewardsOf({ coupons: [] })).toBeUndefined();
    expect(rewardsOf({ coupons: null, canAddCode: true })).toBeUndefined();
  });
});

describe('the next step', () => {
  const zone = 'Australia/Brisbane';
  const now = Date.parse('2026-12-25T13:30:00Z'); // 23:30 on 25 December in Brisbane
  const item = (id: string, endsAt: string | null, state: MyCoupon['state'] = 'ready') => ({
    ...rewardsOf({ canAddCode: true, coupons: [coupon(id)] })!.coupons[0]!,
    endsAt,
    state,
  });
  const money = (amount: number) => ({ amount, currency: 'AUD' });
  const credit: WalletView = {
    available: money(1250),
    held: money(0),
    status: 'active',
    expiringSoon: [{ amount: money(500), expiresAt: '2026-12-26T10:00:00Z' }],
    spendsAtCheckout: true,
  };
  const step = (over: Partial<Parameters<typeof nextStepOf>[0]>) =>
    nextStepOf({ coupons: [], wallet: null, now, timeZone: zone, ...over });

  it('counts the days on the calendar of the Market', () => {
    expect(daysLeft('2026-12-25T13:45:00Z', now, zone)).toBe(0);
    expect(daysLeft('2026-12-25T14:15:00Z', now, zone)).toBe(1);
    expect(daysLeft('2027-01-01T13:59:00Z', now, zone)).toBe(7);
    expect(daysLeft('2027-01-01T14:00:00Z', now, zone)).toBeNull();
    expect(daysLeft('2026-12-25T13:30:00Z', now, zone)).toBeNull();
    expect(daysLeft(null, now, zone)).toBeNull();
  });

  it('is the ready coupon or the credit that ends first, within seven days', () => {
    const late = item('late', '2026-12-30T00:00:00Z');
    const soon = item('soon', '2026-12-27T00:00:00Z');
    expect(step({ coupons: [late, soon] })).toMatchObject({ coupon: { id: 'soon' } });
    expect(step({ coupons: [late, soon], wallet: credit })).toMatchObject({ kind: 'credit' });
    expect(
      step({
        coupons: [
          item('used', '2026-12-26T00:00:00Z', 'used'),
          item('far', '2027-02-01T00:00:00Z'),
          item('open', null),
        ],
      }),
    ).toBeNull();
  });

  it('never advises credit that checkout does not take, or that is paused', () => {
    expect(step({ wallet: { ...credit, spendsAtCheckout: false } })).toBeNull();
    expect(step({ wallet: { ...credit, status: 'paused' } })).toBeNull();
  });
});

describe('the page', () => {
  it('shows a free delivery as one, never as money or a percentage off', async () => {
    const free = coupon('free', {
      kind: 'coupon',
      reward: { kind: 'FREE_DELIVERY', bps: null, amountMinor: null },
      minSpendMinor: '3000',
      endsAt: inDays(4),
    });
    answers[MINE] = mine([free]);
    await draw();
    const [ticket] = within(await coupons()).getAllByRole('listitem');
    expect(ticket!.textContent).toContain('Free delivery');
    expect(ticket!.textContent).toContain('From one store in your order');
    expect(ticket!.textContent).toContain('Orders of A$30.00 or more');
    expect(ticket!.textContent).not.toMatch(/off|100/);
    expect(await screen.findByText('Use your free delivery')).toBeTruthy();
  });

  it('while the club is off: credit, coupons and the next step, and nothing that is not built yet', async () => {
    answers[MINE] = mine([BAKERY, coupon('five', { endsAt: inDays(40) })]);
    answers[WALLET] = wallet({ expiringSoon: [{ amount: '500', expiresAt: inDays(20) }] });
    await draw();
    const card = await screen.findByRole('region', { name: 'Your rewards' });
    expect(
      within(card)
        .getByRole('link', { name: /Store credit/ })
        .getAttribute('href'),
    ).toBe('/account/credit');
    expect(card.textContent).toContain('A$12.50');
    expect(card.textContent).toMatch(/A\$5\.00 ends \w+ \w+/);
    expect(card.textContent).toContain('You can’t use store credit at checkout yet.');
    const count = within(card).getByRole('link', { name: /Coupons/ });
    expect(count.getAttribute('href')).toBe('#coupons');
    expect(count.querySelector('b')?.textContent).toBe('2');
    expect(card.textContent).toContain('1 ending in 4 days');
    expect(card.querySelector('.rw-medal')).toBeNull();

    const next = screen.getByRole('region', { name: 'Save A$8 at Sample Bakery' });
    expect(next.textContent).toContain(
      'This coupon ends in 4 days. You need an order of A$60.00 or more.',
    );
    expect(document.body.textContent).not.toMatch(/point|invite|coming soon|saved this year/i);
    expect(screen.queryByText('Mondapac Club')).toBeNull();
  });

  it('stops saying that credit cannot be used once the API says that checkout takes it', async () => {
    answers[MINE] = mine([]);
    answers[WALLET] = wallet({
      spendsAtCheckout: true,
      expiringSoon: [{ amount: '500', expiresAt: inDays(3) }],
    });
    await draw();
    const card = await screen.findByRole('region', { name: 'Your rewards' });
    expect(card.textContent).toContain('A$12.50');
    expect(card.textContent).not.toContain('You can’t use store credit at checkout yet.');
    expect(screen.getByText('Use A$5.00 of store credit', { exact: false })).toBeTruthy();
  });

  it('while the club is on: the level in words beside the medal, the way to the next one, the benefits', async () => {
    answers[CLUB] = club({
      benefits: [{ key: 'delivery.discount', value: { rateBps: 2000, always: true } }],
    });
    await draw();
    const card = await screen.findByRole('region', { name: 'Mondapac Club' });
    expect(card.querySelector('.rw-medal')?.getAttribute('aria-hidden')).toBe('true');
    expect(card.querySelector('.club-badge')?.textContent).toBe('Your level: Silver');
    expect(card.textContent).toContain('A$182 more to reach Gold');
    expect(within(card).getByRole('progressbar').getAttribute('aria-valuetext')).toBe(
      'A$318 of A$500',
    );
    const benefits = screen.getByRole('region', { name: 'Your Silver benefits' });
    expect(within(benefits).getByRole('link', { name: 'Club details' }).getAttribute('href')).toBe(
      '/account/club',
    );
    // No credit and no coupon: no zeros.
    expect(card.querySelector('.rw-stats')).toBeNull();
  });

  it('welcomes a buyer with nothing, with the first-order discount only when the server gives it', async () => {
    answers[WALLET] = wallet({ available: '0' });
    const first = await draw();
    const welcome = await screen.findByRole('region', { name: 'Welcome to Rewards' });
    expect(welcome.textContent).toContain('Your coupons and store credit show here.');
    expect(document.body.textContent).not.toMatch(/first order|A\$0/);
    first.unmount();

    forgetWallet();
    answers[MINE] = mine([], {
      firstOrder: {
        reward: { kind: 'FIXED', bps: null, amountMinor: '800' },
        currency: 'AUD',
        capMinor: null,
        minSpendMinor: '3000',
      },
    });
    await draw();
    const offered = await screen.findByRole('region', { name: 'Welcome to Rewards' });
    expect(offered.textContent).toContain('A$8 off your first order');
    expect(offered.textContent).toContain(
      'It comes off by itself when you spend A$30.00 or more. You do not need a code.',
    );
  });

  it('says that paused credit is safe, and does not count it as spendable', async () => {
    answers[WALLET] = wallet({ marketStatus: 'paused' });
    await draw();
    const card = await screen.findByRole('region', { name: 'Your rewards' });
    expect(card.textContent).toContain('Store credit is paused right now. Your balance is safe.');
    expect(card.textContent).not.toContain('at checkout yet');
  });

  it('one block that fails says so and is tried again alone, never as a zero', async () => {
    answers[WALLET] = { status: 503 };
    answers[MINE] = mine([BAKERY]);
    await draw();
    const card = await screen.findByRole('region', { name: 'Your rewards' });
    expect(card.textContent).toContain('We can’t show your store credit right now.');
    expect(card.textContent).not.toContain('A$0');
    expect((await coupons()).textContent).toContain('Sample Bakery');

    const reads = fetchMock.mock.calls.filter(([url]) => url.endsWith('coupons/mine')).length;
    answers[WALLET] = wallet();
    fireEvent.click(within(card).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(card.textContent).toContain('A$12.50'));
    expect(document.activeElement).toBe(within(card).getByRole('link', { name: /Store credit/ }));
    expect(fetchMock.mock.calls.filter(([url]) => url.endsWith('coupons/mine'))).toHaveLength(
      reads,
    );
  });

  it.each([
    ['no credit', () => wallet({ available: '0' })],
    ['no wallet', () => ({ status: 404, body: { code: 'wallet.disabled' } })],
  ])(
    'credit read again that turns out to be %s leaves the focus on what stays',
    async (_n, then) => {
      answers[WALLET] = { status: 503 };
      answers[MINE] = mine([]);
      await draw();
      const card = await screen.findByRole('region', { name: 'Your rewards' });
      answers[WALLET] = then();
      fireEvent.click(within(card).getByRole('button', { name: 'Try again' }));
      const heading = await screen.findByRole('heading', { name: 'Welcome to Rewards' });
      expect(document.activeElement).toBe(heading);
    },
  );

  it('with nothing on top any more, on the coupons that could not be read', async () => {
    answers[WALLET] = { status: 503 };
    answers[MINE] = { status: 503 };
    await draw();
    const card = await screen.findByRole('region', { name: 'Your rewards' });
    answers[WALLET] = wallet({ available: '0' });
    fireEvent.click(within(card).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByText('Your rewards')).toBeNull());
    expect(document.activeElement).toBe(await coupons());
  });

  it('so do coupons read again that are none, with promotions off', async () => {
    answers[MINE] = { status: 503 };
    answers[WALLET] = wallet();
    await draw();
    const part = await coupons();
    answers[MINE] = mine([], { canAddCode: false });
    fireEvent.click(within(part).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByText('Coupons and vouchers')).toBeNull());
    expect(document.activeElement?.textContent).toBe('Your rewards');
  });

  it('the coupons fail alone too', async () => {
    answers[MINE] = { status: 503 };
    answers[WALLET] = wallet();
    await draw();
    const part = await coupons();
    expect(part.textContent).toContain('We can’t show your coupons right now.');
    expect((await screen.findByRole('region', { name: 'Your rewards' })).textContent).toContain(
      'A$12.50',
    );
    expect(screen.queryByText('Welcome to Rewards')).toBeNull();
    answers[MINE] = mine([BAKERY]);
    fireEvent.click(within(part).getByRole('button', { name: 'Try again' }));
    await waitFor(async () => expect((await coupons()).textContent).toContain('Sample Bakery'));
    // The button is gone; the focus is on what came in its place.
    expect(document.activeElement).toBe(await coupons());
  });

  it('a coupon that ends while the page is open has no Use any more', async () => {
    answers[MINE] = mine([coupon('late', { endsAt: inDays(-0.01) })]);
    await draw();
    const part = await coupons();
    expect(part.textContent).toContain('You have no coupons ready to use.');
    expect(within(part).getByRole('button', { name: 'Used and ended (1)' })).toBeTruthy();
    expect(within(part).queryByRole('button', { name: /^Use A/ })).toBeNull();
    // Not a newcomer.
    expect(screen.queryByText('Welcome to Rewards')).toBeNull();
  });

  it('writes no day before the Market’s time zone is known, and asks for it once', async () => {
    refresh.mockClear();
    answers[MINE] = mine([BAKERY]);
    await draw('');
    expect((await coupons()).textContent).not.toMatch(/Ends/);
    expect(screen.queryByText('Your best next step')).toBeNull();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('a level without benefits has only the way to the club', async () => {
    answers[CLUB] = club();
    await draw();
    const link = await screen.findByRole('link', { name: 'Club details' });
    expect(link.closest('section')?.querySelector('h2')?.textContent).toBe('Mondapac Club');
    expect(screen.queryByText('Your Silver benefits')).toBeNull();
  });

  it('has no coupons part while promotions are off and nothing is there', async () => {
    answers[MINE] = mine([], { canAddCode: false });
    await draw();
    await screen.findByRole('region', { name: 'Welcome to Rewards' });
    expect(screen.queryByText('Coupons and vouchers')).toBeNull();
  });
});

describe('the coupons', () => {
  it('writes the terms of each, ready first, and hides what is over behind a button', async () => {
    answers[MINE] = mine([
      coupon('used', { state: 'used', uses: 1 }),
      coupon('held', { state: 'held', uses: 1 }),
      coupon('percent', {
        code: 'SPRING10',
        use: 'SPRING10',
        reward: { kind: 'PERCENT', bps: 1000, amountMinor: null },
        capMinor: '1500',
        maxUses: 5,
        uses: 2,
      }),
      coupon('ended', { state: 'ended', endsAt: inDays(-3) }),
      BAKERY,
    ]);
    await draw();
    const part = await coupons();
    const rows = within(part).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[0]?.textContent).toContain('10% off');
    expect(rows[0]?.textContent).toContain('SPRING10');
    expect(rows[0]?.textContent).toContain('Up to A$15.00, 2 of 5 used');
    expect(rows[1]?.textContent).toContain('Orders of A$60.00 or more');
    expect(rows[1]?.textContent).toContain('Ends in 4 days');
    expect(rows[2]?.textContent).toContain('In an unpaid order');
    expect(within(rows[2]!).queryByRole('button')).toBeNull();
    // A reference is nothing the buyer knows.
    expect(part.textContent).not.toContain('SAVED-');

    const past = within(part).getByRole('button', { name: 'Used and ended (2)' });
    expect(past.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(past);
    const all = within(part).getAllByRole('listitem');
    expect(all).toHaveLength(5);
    expect(all[3]?.textContent).toContain('Used');
    expect(all[4]?.textContent).toMatch(/Ended \w+ \w+/);
    expect(within(all[3]!).queryByRole('button')).toBeNull();
  });

  it('shows six, then all of them', async () => {
    answers[MINE] = mine(Array.from({ length: 8 }, (_, n) => coupon(`c${n}`)));
    await draw();
    const part = await coupons();
    expect(within(part).getAllByRole('listitem')).toHaveLength(6);
    fireEvent.click(within(part).getByRole('button', { name: 'See all 8 coupons' }));
    expect(within(part).getAllByRole('listitem')).toHaveLength(8);
    expect(within(part).getByRole('button', { name: 'Show fewer' })).toBeTruthy();
  });

  it('Use chooses the coupon for the next order, in the place of the one before, and goes to its shop', async () => {
    answers[MINE] = mine([BAKERY, coupon('five')]);
    await draw();
    const part = await coupons();
    expect(part.textContent).toContain(
      'One coupon or code per order. A new choice replaces the one before.',
    );
    const buttons = within(part).getAllByRole('button', { name: 'Use A$8.00 off' });
    fireEvent.click(buttons[0]!);
    expect(discount).toMatchObject({ code: 'SAVED-bakery', percentOff: 0 });
    // The cart is empty.
    expect(push).toHaveBeenLastCalledWith('/s/sample-bakery');
    expect(within(part).getAllByRole('listitem')[0]?.textContent).toContain(
      'Chosen for your next order',
    );
    fireEvent.click(buttons[1]!);
    expect(discount).toMatchObject({ code: 'SAVED-five', coupon: { use: 'SAVED-five' } });
    expect(push).toHaveBeenLastCalledWith('/offers');
    expect(within(part).getAllByText('Chosen for your next order')).toHaveLength(1);
  });

  it('the next step chooses its coupon on the way to the shop', async () => {
    answers[MINE] = mine([BAKERY]);
    await draw();
    fireEvent.click(await screen.findByRole('button', { name: 'Shop at Sample Bakery' }));
    expect(discount?.code).toBe('SAVED-bakery');
    expect(push).toHaveBeenLastCalledWith('/s/sample-bakery');
  });
});

describe('the code box', () => {
  const typed = async (text: string) => {
    const part = await coupons();
    const box = within(part).getByLabelText<HTMLInputElement>('Enter a code');
    fireEvent.change(box, { target: { value: text } });
    await act(async () => {
      fireEvent.click(within(part).getByRole('button', { name: 'Add' }));
      await Promise.resolve();
    });
    return { part, box };
  };

  it('puts the added coupon first, says so in words and empties the box', async () => {
    answers[MINE] = mine([BAKERY]);
    await draw();
    await coupons();
    const added = coupon('new', { code: 'SPRING10', use: 'SPRING10' });
    answers[ADD] = () => {
      // The list is newest first, but a coupon given meanwhile must not stand before the added one.
      answers[MINE] = mine([coupon('given'), added, BAKERY]);
      return { status: 200, body: { coupon: added, refusal: null } };
    };
    const { part, box } = await typed(' spring10 ');
    await waitFor(() =>
      expect(within(part).getByRole('status').textContent).toBe(
        'A$8.00 off is now in your coupons.',
      ),
    );
    expect(within(part).getAllByRole('listitem')[0]?.textContent).toContain('SPRING10');
    expect(box.value).toBe('');
    const sent = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(sent?.[1]?.body).toBe(JSON.stringify({ code: 'spring10' }));
  });

  it('takes the good news of one code away when the next one is refused', async () => {
    const added = coupon('new', { code: 'SPRING10', use: 'SPRING10' });
    answers[MINE] = mine([BAKERY]);
    answers[ADD] = () => {
      answers[MINE] = mine([added, BAKERY]);
      return { status: 200, body: { coupon: added, refusal: null } };
    };
    await draw();
    const { part } = await typed('SPRING10');
    await waitFor(() => expect(within(part).getByRole('status').textContent).not.toBe(''));
    answers[ADD] = { status: 200, body: { coupon: null, refusal: 'not-usable' } };
    await typed('WRONG');
    expect((await within(part).findByRole('alert')).textContent).toBe('This code does not work.');
    expect(within(part).getByRole('status').textContent).toBe('');
    // The coupon itself stays, in its place.
    expect(within(part).getAllByRole('listitem')[0]?.textContent).toContain('SPRING10');
  });

  it.each([
    [
      'a wrong code',
      { status: 200, body: { coupon: null, refusal: 'not-usable' } },
      'This code does not work.',
    ],
    [
      'one that ended',
      { status: 200, body: { coupon: null, refusal: 'ended' } },
      'This code has ended.',
    ],
    [
      'one that gives nothing now',
      { status: 200, body: { coupon: null, refusal: 'no-saving' } },
      'This code can’t be used right now.',
    ],
    ['too many tries', { status: 429 }, 'Too many tries. Wait a little, then try again.'],
    [
      'a text that is no code',
      { status: 400, body: { code: 'validation.failed' } },
      'This code does not work.',
    ],
    ['no answer', { status: 503 }, 'We could not add the code. Try again.'],
  ])('says under the box why %s was not added, and keeps it there', async (_name, answer, text) => {
    answers[ADD] = answer;
    await draw();
    const { part, box } = await typed('WRONG');
    expect((await within(part).findByRole('alert')).textContent).toBe(text);
    expect(box.value).toBe('WRONG');
    expect(box.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(box);
  });

  it('says that the code was added also when the list cannot be read after it', async () => {
    answers[MINE] = mine([BAKERY]);
    await draw();
    await coupons();
    answers[ADD] = () => {
      answers[MINE] = { status: 503 };
      return { status: 200, body: { coupon: coupon('new'), refusal: null } };
    };
    const { part, box } = await typed('SPRING10');
    await waitFor(() =>
      expect(within(part).getByRole('status').textContent).toContain(
        'The code is in your coupons.',
      ),
    );
    expect(box.value).toBe('');
    expect(part.textContent).toContain('Sample Bakery');
  });

  it.each([
    ['used', 'You have already used this code the most times it allows.'],
    ['ended', 'This code has ended.'],
  ])('a code added before that is %s is no good news', async (state, text) => {
    const old = coupon('old', { state, code: 'OLD' });
    answers[MINE] = mine([BAKERY, old]);
    answers[ADD] = { status: 200, body: { coupon: old, refusal: null } };
    await draw();
    const { part } = await typed('OLD');
    expect((await within(part).findByRole('alert')).textContent).toBe(text);
    expect(within(part).getByRole('status').textContent).toBe('');
    expect(within(part).getAllByRole('listitem')).toHaveLength(1);
  });

  it('asks nothing for an empty box', async () => {
    await draw();
    const { part } = await typed('  ');
    expect(within(part).getByRole('alert').textContent).toBe('Enter a code first.');
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });
});

describe('the menu', () => {
  it('marks Rewards on the club, store credit and invite pages too, and leads back to the account', () => {
    let current: string | undefined;
    const Current = () => {
      current = useAccountCurrent();
      return null;
    };
    for (const page of ['rewards', 'club', 'credit', 'invite']) {
      const path = `/account/${page}`;
      pathname = path;
      render(<Current />);
      expect(current).toBe('/account/rewards');
      expect(backTarget(path)).toEqual({ href: '/account', key: 'account' });
    }
  });
});
