// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { AccountArea } from '../src/account/account-area.tsx';
import { forgetReviewsOpen } from '../src/account/account-nav.ts';
import { forgetClub } from '../src/account/club/club-api.ts';
import { forgetCsrfToken } from '../src/account/customer-api.ts';
import {
  earningOf,
  forgetEarning,
  pointsFor,
  shopPointsFor,
  type Earning,
} from '../src/account/rewards/earning-api.ts';
import { EarnPoints } from '../src/account/rewards/earn-points.tsx';
import { pointsOf } from '../src/account/rewards/points-api.ts';
import { RewardsPage } from '../src/account/rewards/rewards-page.tsx';
import { forgetWallet } from '../src/account/wallet-api.ts';
import { goodsOf, shopGoodsOf, type CartView } from '../src/cart/cart.ts';
import { StoreProvider } from '../src/shell/store-context.tsx';
import { isSessionPathAllowed } from '../src/storefront/session-relay.ts';
import { loadAccount } from '../src/storefront/source.ts';

// The buyer's points (marketing plan PR 6.4): the balance and the rewards on the Rewards page, the window
// before points are used and how it went, and what a purchase gives on the product page and in the cart.

const router = { push: vi.fn(), refresh: vi.fn(), replace: () => undefined };
vi.mock('next/navigation', () => ({
  usePathname: () => '/account/rewards',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => router,
  notFound: () => undefined,
}));

const POINTS = 'GET loyalty/mine';
const REDEEM = 'POST loyalty/redemptions';
const COUPONS = 'GET promotions/coupons/mine';
const uuid = (n: number) => `01990000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const [COUPON, CREDIT, GOLD_MONTH, REDEMPTION, GOLD] = [1, 2, 3, 4, 5].map(uuid) as [
  string,
  string,
  string,
  string,
  string,
];

type Answer = { status: number; body?: unknown };
let answers: Record<string, Answer | (() => Answer)>;
let sent: { call: string; body: unknown }[];
const fetchMock = vi.fn((url: string, init?: RequestInit) => {
  const call = `${init?.method ?? 'GET'} ${url.replace(/^\/api\//, '')}`;
  sent.push({ call, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
  const found = answers[call];
  const { status, body } = (typeof found === 'function' ? found() : found) ?? { status: 404 };
  if (status === 0) return Promise.reject(new TypeError('Failed to fetch'));
  return Promise.resolve(
    new Response(JSON.stringify(body ?? {}), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );
});

const couponBenefit = { kind: 'COUPON', amountMinor: '500', minSpendMinor: '4000', days: 30 };
const reward = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  points: 500,
  perMonth: null,
  perYear: null,
  benefit: couponBenefit,
  standing: 'AVAILABLE',
  ...over,
});
const REWARDS = [
  reward(COUPON),
  reward(CREDIT, {
    points: 600,
    perMonth: 1,
    benefit: { kind: 'STORE_CREDIT', amountMinor: '500' },
    standing: 'MONTH_LIMIT',
  }),
  reward(GOLD_MONTH, {
    points: 2000,
    perYear: 2,
    benefit: { kind: 'PLAN', planId: GOLD, months: 1, freeDeliveriesPerMonth: 1 },
    standing: 'NOT_ENOUGH_POINTS',
  }),
];
const redemption = (over: Record<string, unknown> = {}) => ({
  id: REDEMPTION,
  state: 'DONE',
  refusal: null,
  points: 500,
  currency: 'AUD',
  benefit: couponBenefit,
  createdAt: new Date().toISOString(),
  ...over,
});
const mine = (over: Record<string, unknown> = {}): Answer => ({
  status: 200,
  body: {
    name: 'Mondapoint',
    pending: '80',
    available: '1240',
    programVersion: 3,
    currency: 'AUD',
    rewards: REWARDS,
    expiryMonths: 12,
    redemptions: [],
    plans: [{ id: GOLD, names: { en: 'Gold' }, tone: 'gold' }],
    ...over,
  },
});
const off = { status: 404, body: { code: 'loyalty.disabled' } };

beforeEach(() => {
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
    [COUPONS]: { status: 200, body: { coupons: [], canAddCode: true, firstOrder: null } },
    'GET promotions/referral/me': { status: 404, body: { code: 'promotions.not-found' } },
    'GET promotions/referral/invite': { status: 200, body: { canJoin: false, invite: null } },
    'GET promotions/rewards/history?limit=10': {
      status: 200,
      body: { currency: 'AUD', items: [], nextCursor: null },
    },
    [POINTS]: mine(),
  };
  sent = [];
  forgetCsrfToken();
  forgetReviewsOpen();
  forgetWallet();
  forgetClub();
  forgetEarning();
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
});

async function draw() {
  const sample = await loadAccount();
  return render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider live initialLiveCart={null}>
        <main>
          <AccountArea
            source={{ ...sample, live: true, orders: [], marketTimezone: 'Australia/Brisbane' }}
          >
            <RewardsPage />
          </AccountArea>
        </main>
      </StoreProvider>
    </NextIntlClientProvider>,
  );
}
const section = (name = 'Mondapoint') => screen.findByRole('region', { name });
const calls = (call: string) => sent.filter((one) => one.call === call);

describe('the relay', () => {
  it('lets a buyer see and use their own points, and nothing of an admin', () => {
    const may = (method: string, path: string) => isSessionPathAllowed(method, path.split('/'));
    expect(may('GET', 'loyalty/mine')).toBe(true);
    expect(may('GET', 'loyalty/mine/earning')).toBe(true);
    expect(may('POST', 'loyalty/redemptions')).toBe(true);
    expect(may('GET', `loyalty/redemptions/${REDEMPTION}`)).toBe(true);
    expect(may('GET', 'loyalty/redemptions/x')).toBe(false);
    expect(may('GET', 'loyalty/redemptions')).toBe(false);
    expect(may('GET', 'loyalty/admin/program')).toBe(false);
    expect(may('PUT', 'loyalty/admin/program/redemption')).toBe(false);
  });
});

describe('reading the points', () => {
  const read = (over: Record<string, unknown>) =>
    pointsOf(mine(over).body as Record<string, unknown>);

  it('leaves out a reward that cannot be shown truly, and keeps the rest', () => {
    const points = read({
      plans: [],
      rewards: [
        ...REWARDS,
        reward('a', { benefit: { kind: 'MYSTERY' } }),
        reward('b', { benefit: { ...couponBenefit, minSpendMinor: '40.00' } }),
        reward('c', { points: 0 }),
        reward('d', { standing: 'SOMETHING_NEW' }),
        null,
      ],
      // Where the points went is said also when the plan cannot be named.
      redemptions: [
        redemption({ benefit: REWARDS[2]!.benefit }),
        redemption({ state: 'ENDED' }),
        redemption({ state: 'RETURNED', refusal: 'SOMETHING_NEW' }),
      ],
    });
    if (points === undefined || points === 'none') throw new Error('not read');
    expect(points.rewards.map(({ id }) => id)).toEqual([COUPON, CREDIT]);
    expect(points.redemptions.map(({ state, refusal }) => [state, refusal])).toEqual([
      ['DONE', null],
      ['RETURNED', 'NOT_AVAILABLE'],
    ]);
  });

  it('is no balance when that cannot be read, and none before the program begins', () => {
    expect(read({ available: 12 })).toBeUndefined();
    expect(read({ pending: '-1' })).toBeUndefined();
    expect(read({ programVersion: null, name: null, currency: null, rewards: [] })).toBe('none');
  });
});

describe('the points on the Rewards page', () => {
  it('shows the balance under the name of the setting, the rewards and what stops each', async () => {
    await draw();
    const points = within(await section());
    expect(points.getByText('1,240 points')).toBeTruthy();
    expect(points.getByText('80 more points are on the way from your orders.')).toBeTruthy();
    expect(
      points.getByText('Your points stay as long as you buy once every 12 months.'),
    ).toBeTruthy();
    const [coupon, credit, gold] = points.getAllByRole('listitem').map((row) => row.textContent);
    expect(coupon).toMatch(
      /^A\$5\.00 offOrders of A\$40\.00 or more · Use it within 30 days500 pointsGet$/u,
    );
    expect(credit).toMatch(/A\$5\.00 of store credit.*Once a month.*600 points.*Again next month/u);
    expect(gold).toMatch(/Gold for 1 month.*2 times a year.*2,000 points.*760 points to go/u);
    // Free deliveries of a level bought with points are not in force yet, so they are not promised.
    expect(gold).not.toMatch(/deliver/iu);
    const stat = screen.getByRole('link', { name: /Mondapoint/u });
    expect(stat.getAttribute('href')).toBe('#points');
    expect(stat.textContent).toContain('1,240');
    // The next step: the reward the points are enough for.
    expect(within(screen.getByRole('region', { name: 'Get A$5.00 off' })).getByRole('link')).toBe(
      screen.getByRole('link', { name: 'Use your points' }),
    );
  });

  it('says the last day of points that end soon, instead of how long points stay', async () => {
    answers[POINTS] = mine({ endsOn: '2027-03-12', rewards: [] });
    await draw();
    const points = within(await section());
    expect(
      points.getByText(
        'Your points end on March 12, 2027. To keep them, place and pay for an order by then.',
      ),
    ).toBeTruthy();
    expect(points.queryByText(/^Your points stay/u)).toBeNull();
    expect(points.queryByText(/Your points are safe/u)).toBeNull();
  });

  it('says what happens after the last day, until the points are gone', async () => {
    answers[POINTS] = mine({ endsOn: '2027-03-12', endIsOver: true });
    await draw();
    const points = within(await section());
    expect(points.getByText(/^The last day of your points was March 12, 2027\./u)).toBeTruthy();
    expect(points.queryByText(/^Your points (stay|end)/u)).toBeNull();
  });

  describe('with more ways to earn', () => {
    const way = (kind: string, over: Record<string, unknown> = {}) => ({
      kind,
      points: 30,
      perMonth: null,
      shops: null,
      done: 0,
      standing: 'OPEN',
      ...over,
    });
    const stores = (over: Record<string, unknown> = {}) =>
      way('SHOPS_IN_MONTH', { points: 100, shops: 3, done: 1, ...over });
    const newStore = (over: Record<string, unknown> = {}) =>
      way('NEW_SHOP', { perMonth: 3, done: 1, ...over });
    const show = async (ways: readonly unknown[], left = 200) => {
      answers[POINTS] = mine({ rewards: [], activities: { month: '2027-03-01', left, ways } });
      await draw();
      return within(await section());
    };
    const rows = (points: Awaited<ReturnType<typeof show>>) =>
      points.queryAllByRole('listitem').map((row) => row.textContent);

    it('shows what each gives and how far the buyer is', async () => {
      const points = await show([
        way('FIRST_ORDER', { standing: 'DONE' }),
        way('ACCOUNT_COMPLETE', { points: 50 }),
        stores(),
        newStore(),
        way('NEW_CATEGORY', { points: 20, perMonth: 2 }),
        way('OF_A_NEWER_API'),
      ]);
      expect(points.getByRole('heading', { name: 'Earn more this month' })).toBeTruthy();
      const [account, mission, store, category, ...rest] = rows(points);
      expect(account).toMatch(/^Complete your account.*with your next order\.\+50 points$/u);
      expect(mission).toMatch(/^Buy from 3 stores.*\+100 points1 of 3 done$/u);
      expect(store).toMatch(/^Try a new store.*\+30 points each1 of 3 done$/u);
      expect(category).toMatch(/^Try a new category.*\+20 points eachUp to 2 times$/u);
      // Not the first order of a buyer who ordered before the program.
      expect(rest).toEqual([]);
      expect(screen.queryByRole('region', { name: 'Buy from one more store' })).toBeNull();
    });

    it('promises no more than the month still gives', async () => {
      const points = await show([newStore({ perMonth: 5, points: 30 })], 40);
      expect(
        points.getByText(/^You can still get up to 40 of these points this month\./u),
      ).toBeTruthy();
      expect(rows(points)[0]).toMatch(/\+30 points1 of 5 done$/u);
    });

    it.each([
      ['LIMIT', /^You have all the extra points/u],
      ['PAUSED', /^The extra points of this month have run out/u],
    ])('says why they stop: %s', async (standing, why) => {
      const points = await show(
        [stores({ done: 3, standing: 'DONE' }), newStore({ standing })],
        standing === 'LIMIT' ? 0 : 100,
      );
      expect(points.getByText(why)).toBeTruthy();
      expect(points.queryByText(/^\+/u)).toBeNull();
      expect(rows(points)).toEqual([
        expect.stringMatching(/Done for this month$/u),
        expect.stringMatching(/Again next month$/u),
      ]);
    });

    it('says only of the ways it holds for that they stop', async () => {
      const stop = { standing: 'PAUSED' };
      const points = await show([
        way('FIRST_ORDER', { points: 100, ...stop }),
        way('ACCOUNT_COMPLETE', { points: 50, ...stop }),
        stores({ done: 3 }),
        newStore(),
      ]);
      expect(points.getByText(/^You get these points with your orders/u)).toBeTruthy();
      const [account, mission, ...rest] = rows(points);
      // A first order without its points is not made up for: nothing is said of it.
      expect(account).toBe('Complete your accountNot available this month');
      expect(mission).toMatch(/You get the points with your next order$/u);
      expect(rest).toHaveLength(1);
    });

    it('is the next step when one more store finishes the mission, before a ready reward', async () => {
      answers[POINTS] = mine({
        activities: { month: '2027-03-01', left: 200, ways: [stores({ done: 2 })] },
      });
      await draw();
      const card = await screen.findByRole('region', { name: 'Buy from one more store' });
      expect(card.textContent).toContain('get 100 more points');
      expect(screen.queryByRole('link', { name: 'Use your points' })).toBeNull();
    });

    it('has no trace without any, also with an API that does not know them', async () => {
      const points = await show([way('FIRST_ORDER', { standing: 'DONE' })]);
      expect(points.queryByText('Earn more this month')).toBeNull();
      expect(pointsOf(mine().body as Record<string, unknown>)).toMatchObject({ activities: null });
    });
  });

  it('has no trace while the program is off', async () => {
    answers[POINTS] = off;
    await draw();
    await screen.findByRole('region', { name: 'Coupons and vouchers' });
    expect(document.body.textContent).not.toMatch(/point/iu);
  });

  it('says that it could not read them, never zero, and tries again', async () => {
    answers[POINTS] = { status: 500 };
    await draw();
    const points = within(await section('Points'));
    expect(points.getByText('We can’t show your points right now.')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/No points yet|0 points/u);
    answers[POINTS] = mine();
    fireEvent.click(points.getByRole('button', { name: 'Try again' }));
    const heading = await screen.findByRole('heading', { name: 'Mondapoint' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it('is plain about nothing yet, about less than nothing, and about nothing to get', async () => {
    answers[POINTS] = mine({ available: '0', pending: '0' });
    const first = await draw();
    expect((await section()).textContent).toMatch(/No points yetYou get points when you buy/u);
    expect(screen.queryByRole('link', { name: /Mondapoint/u })).toBeNull();
    first.unmount();
    answers[POINTS] = mine({
      name: null,
      available: '-50',
      pending: '0',
      rewards: [reward(COUPON, { standing: 'NOT_AVAILABLE' })],
    });
    await draw();
    const points = await section('Points');
    expect(points.textContent).toContain('50 points below zero');
    expect(points.textContent).toContain('You can’t use points right now.');
    expect(points.textContent).not.toContain('A$5.00 off');
  });

  it('says where the points went, also what is still being made and what came back', async () => {
    answers[POINTS] = mine({
      redemptions: [
        redemption({ id: uuid(11), state: 'HELD' }),
        redemption({ id: uuid(12), state: 'RETURNED', refusal: 'EMAIL_NOT_VERIFIED' }),
        redemption({ id: uuid(13) }),
      ],
    });
    await draw();
    const list = (await section()).querySelector('.rw-log')!;
    const [held, returned, done] = [...list.children].map((row) => row.textContent);
    expect(held).toMatch(/A\$5\.00 offWe are getting it ready−500$/u);
    expect(returned).toMatch(
      /A\$5\.00 offYour email address is not confirmed yet\. Confirm it first\.$/u,
    );
    expect(done).toMatch(/A\$5\.00 off−500$/u);
  });
});

describe('using points', () => {
  const open = async () => {
    await draw();
    const get = within(await section()).getByRole('button', { name: 'Get A$5.00 off' });
    get.focus();
    fireEvent.click(get);
    return screen.findByRole('dialog', { name: 'Get A$5.00 off?' });
  };
  const press = (name = 'Use 500 points') =>
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name }));
  const says = (name: string) => screen.findByRole('dialog', { name }, { timeout: 3000 });

  it('says the cost, what is left and that the email must be confirmed, before anything is sent', async () => {
    const dialog = await open();
    expect(dialog.textContent).toMatch(/It costs500 points.*You will have left740 points/u);
    expect(dialog.textContent).toContain('Your email address must be confirmed.');
    expect(calls(REDEEM)).toEqual([]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls(REDEEM)).toEqual([]);
    expect(document.activeElement?.textContent).toBe('Get');
  });

  it('takes the points, waits until the reward is there, and reads the page again', async () => {
    answers[REDEEM] = { status: 200, body: redemption({ state: 'HELD' }) };
    let looks = 0;
    answers[`GET loyalty/redemptions/${REDEMPTION}`] = () => ({
      status: 200,
      body: redemption({ state: (looks += 1) < 2 ? 'HELD' : 'DONE' }),
    });
    await open();
    answers[POINTS] = mine({ available: '740', redemptions: [redemption()] });
    press();
    const working = await says('Getting your reward…');
    // Nothing to press twice.
    expect(within(working).queryByRole('button', { name: /Use/u })).toBeNull();
    const done = await says('It’s yours');
    expect(done.textContent).toContain('A$5.00 off is now in your coupons.');
    expect(document.activeElement?.textContent).toBe('It’s yours');
    expect(calls(REDEEM)[0]!.body).toEqual({
      rewardId: COUPON,
      programVersion: 3,
      requestKey: expect.stringMatching(/^[0-9a-f-]{36}$/u) as unknown,
    });
    await waitFor(() => expect(calls(POINTS)).toHaveLength(2));
    await waitFor(() => expect(calls(COUPONS)).toHaveLength(2));
    expect((await section()).textContent).toContain('740 points');
  });

  it('says why the points came back', async () => {
    answers[REDEEM] = {
      status: 200,
      body: redemption({ state: 'HELD' }),
    };
    answers[`GET loyalty/redemptions/${REDEMPTION}`] = {
      status: 200,
      body: redemption({ state: 'RETURNED', refusal: 'EMAIL_NOT_VERIFIED' }),
    };
    await open();
    press();
    expect((await says('Your points are back')).textContent).toContain(
      'Your email address is not confirmed yet. Confirm it first. You did not lose any points.',
    );
  });

  it('asks about the same redemption after a lost answer, also from a new window', async () => {
    answers[REDEEM] = { status: 0 };
    await open();
    press();
    const unknown = await says('We got no answer');
    expect(unknown.textContent).toContain('They are never taken twice.');
    press('Try again');
    await waitFor(() => expect(calls(REDEEM)).toHaveLength(2));
    await says('We got no answer');
    fireEvent.click(
      within(await says('We got no answer')).getAllByRole('button', { name: 'Close' })[0]!,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Get A$5.00 off' }));
    await says('Get A$5.00 off?');
    answers[REDEEM] = { status: 409, body: { code: 'loyalty.not-enough-points' } };
    press();
    await says('This did not work');
    const keys = calls(REDEEM).map(({ body }) => (body as { requestKey: string }).requestKey);
    expect(new Set(keys).size).toBe(1);
    // That answer was clear, so the next press is a new one.
    fireEvent.click(
      within(await says('This did not work')).getAllByRole('button', { name: 'Close' })[0]!,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Get A$5.00 off' }));
    await says('Get A$5.00 off?');
    press();
    await waitFor(() => expect(calls(REDEEM)).toHaveLength(4));
    expect((calls(REDEEM)[3]!.body as { requestKey: string }).requestKey).not.toBe(keys[0]);
  });

  it.each([
    [409, 'loyalty.program-changed', 'The rewards have changed.'],
    [409, 'loyalty.limit-reached', 'You have reached the limit for this reward.'],
    [409, 'loyalty.redemption-stopped', 'You can’t use points right now.'],
    [409, 'loyalty.reward-not-available', 'This reward is not available right now.'],
    [429, 'loyalty.too-many-redemptions', 'Try again tomorrow.'],
    [429, 'throttled', 'Try again in a moment.'],
    [403, 'request.csrf', 'Another account is logged in on this browser now.'],
  ])('words the refusal %s %s, and reads the points again', async (status, code, text) => {
    answers[REDEEM] = { status, body: { code } };
    await open();
    press();
    const refused = await says('This did not work');
    expect(refused.textContent).toContain(text);
    expect(refused.textContent).toContain('No points were used.');
    // What is read for another account does not belong on this page.
    const reads = code === 'request.csrf' ? 1 : 2;
    await waitFor(() => expect(calls(POINTS)).toHaveLength(reads));
    expect(calls(REDEEM)).toHaveLength(1);
  });

  it('takes nothing from another account that logged in on this browser meanwhile', async () => {
    await open();
    answers['GET identity/customer/session'] = {
      status: 200,
      body: { accountId: 'b2', email: 'sam@example.com', csrfToken: 'csrf-2' },
    };
    press();
    const refused = await says('This did not work');
    expect(refused.textContent).toContain('Another account is logged in on this browser now.');
    expect(calls(REDEEM)).toEqual([]);
  });

  it('logs out a buyer whose session has ended', async () => {
    answers[REDEEM] = { status: 401 };
    await open();
    press();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /reward|A\$5/u })).toBeNull());
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Mondapoint' })).toBeNull());
  });

  it('asks about the first request also when the prices changed after its answer was lost', async () => {
    answers[REDEEM] = { status: 0 };
    await open();
    answers[POINTS] = mine({ programVersion: 4 });
    press();
    const unknown = await says('We got no answer');
    await waitFor(() => expect(calls(POINTS)).toHaveLength(2));
    fireEvent.click(within(unknown).getAllByRole('button', { name: 'Close' })[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Get A$5.00 off' }));
    await says('Get A$5.00 off?');
    press();
    await waitFor(() => expect(calls(REDEEM)).toHaveLength(2));
    expect(calls(REDEEM)[1]!.body).toEqual(calls(REDEEM)[0]!.body);
  });

  it('keeps the key of a lost answer over refusals that say nothing about it', async () => {
    answers[REDEEM] = { status: 0 };
    await open();
    press();
    await says('We got no answer');
    answers[REDEEM] = { status: 429, body: { code: 'request.throttled' } };
    press('Try again');
    await waitFor(() => expect(calls(REDEEM)).toHaveLength(2));
    expect((await says('We got no answer')).textContent).not.toContain('No points were used');
    answers[REDEEM] = { status: 403, body: { code: 'request.csrf' } };
    press('Try again');
    const refused = await says('This did not work');
    expect(refused.textContent).toContain('Another account is logged in');
    expect(refused.textContent).not.toContain('No points were used');
    fireEvent.click(within(refused).getAllByRole('button', { name: 'Close' })[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Get A$5.00 off' }));
    await says('Get A$5.00 off?');
    press();
    await waitFor(() => expect(calls(REDEEM)).toHaveLength(4));
    const keys = calls(REDEEM).map(({ body }) => (body as { requestKey: string }).requestKey);
    expect(new Set(keys).size).toBe(1);
  });

  it('says how it went also when the program goes off in between, and then goes', async () => {
    answers[REDEEM] = { status: 200, body: redemption({ state: 'HELD' }) };
    answers[`GET loyalty/redemptions/${REDEMPTION}`] = { status: 200, body: redemption() };
    await open();
    answers[POINTS] = off;
    press();
    const done = await says('It’s yours');
    await waitFor(() => expect(calls(POINTS)).toHaveLength(2));
    expect(done.isConnected).toBe(true);
    fireEvent.click(within(done).getAllByRole('button', { name: 'Close' })[0]!);
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Mondapoint' })).toBeNull());
  });

  it('shows on the page a reward whose window was closed too early, once it is there', async () => {
    answers[REDEEM] = { status: 200, body: redemption({ state: 'HELD' }) };
    answers[`GET loyalty/redemptions/${REDEMPTION}`] = {
      status: 200,
      body: redemption({ state: 'HELD' }),
    };
    await open();
    const taken = { available: '740', rewards: [reward(COUPON, { standing: 'MONTH_LIMIT' })] };
    answers[POINTS] = mine({ ...taken, redemptions: [redemption({ state: 'HELD' })] });
    press();
    const working = await says('Getting your reward…');
    expect(working.textContent).toContain('You can close this window');
    await waitFor(() => expect(calls(`GET loyalty/redemptions/${REDEMPTION}`)).toHaveLength(1));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fireEvent.click(within(working).getByRole('button', { name: 'Close' }));
      await screen.findByText('We are getting it ready');
      expect((await section()).textContent).toContain('740 points');
      // The button it was opened with is gone, so the heading has the focus.
      await waitFor(() => expect(document.activeElement?.textContent).toBe('Mondapoint'));
      const before = calls(COUPONS).length;
      answers[POINTS] = mine({ ...taken, redemptions: [redemption()] });
      await act(() => vi.advanceTimersByTimeAsync(4000));
      await waitFor(() => expect(screen.queryByText('We are getting it ready')).toBeNull());
      await waitFor(() => expect(calls(COUPONS).length).toBeGreaterThan(before));
      const reads = calls(POINTS).length;
      await act(() => vi.advanceTimersByTimeAsync(600_000));
      expect(calls(POINTS).length).toBeLessThanOrEqual(reads + 1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('store credit that checkout does not take yet', () => {
  const credit = reward(CREDIT, {
    points: 600,
    benefit: { kind: 'STORE_CREDIT', amountMinor: '500' },
  });

  it.each([
    [false, 'Get A$5.00 off'],
    [true, 'Get A$5.00 of store credit'],
    // Not known: the wallet could not be read.
    [null, 'Get A$5.00 off'],
  ])('is said before the press, and is not the next step (taken: %s)', async (takes, next) => {
    answers[POINTS] = mine({ rewards: [reward(COUPON), credit] });
    answers['GET wallet/me'] = {
      status: takes === null ? 500 : 200,
      body: {
        marketStatus: 'active',
        currency: 'AUD',
        available: '0',
        held: '0',
        expiringSoon: [],
        spendsAtCheckout: takes,
      },
    };
    await draw();
    const points = within(await section());
    expect(screen.getByRole('region', { name: next })).toBeTruthy();
    fireEvent.click(points.getByRole('button', { name: 'Get A$5.00 of store credit' }));
    const dialog = await screen.findByRole('dialog', { name: 'Get A$5.00 of store credit?' });
    expect(dialog.textContent?.includes('You can’t use store credit at checkout yet.')).toBe(
      !takes,
    );
  });
});

describe('what a purchase gives', () => {
  const EARNING = 'GET loyalty/mine/earning';
  const body = {
    name: 'Mondapoint',
    currency: 'AUD',
    divisor: '10000',
    rates: [
      { fromMinor: '0', rate: 150 },
      { fromMinor: '10000', rate: 225 },
    ],
  };

  it('is rounded down at the rate of the amount, also with a currency without minor units', () => {
    const aud = earningOf(body)!;
    expect([0, 66, 67, 8000, 9999, 10_000].map((amount) => pointsFor(aud, amount))).toEqual([
      0, 0, 1, 120, 149, 225,
    ]);
    const jpy: Earning = { ...aud, currency: 'JPY', divisor: 100n };
    expect(pointsFor(jpy, 8000)).toBe(12_000);
    // Every row starts above this order.
    expect(pointsFor({ ...aud, rates: aud.rates.slice(1) }, 5000)).toBe(0);
    for (const wrong of [{ divisor: '0' }, { rates: [{ fromMinor: '0', rate: 1.5 }] }, { name: 1 }])
      expect(earningOf({ ...body, ...wrong })).toBeUndefined();
  });

  it('counts the goods after discounts, but not a discount on delivery', () => {
    const money = (amount: number) => ({ amount, currency: 'AUD' });
    const view = (lines: [string, number][], discount = 0) =>
      ({
        items: money(8000),
        discount: money(discount),
        discountLines: lines.map(([kind, amount]) => ({
          kind,
          sellerId: null,
          amount: money(amount),
        })),
      }) as unknown as CartView;
    const lines: [string, number][] = [
      ['code', 500],
      ['delivery', 700],
    ];
    expect(goodsOf(view(lines, 1200)).amount).toBe(7500);
    expect(goodsOf(view([], 1000)).amount).toBe(7000);
    expect(goodsOf(view([])).amount).toBe(8000);
  });

  const [SHOP, OTHER, HONEY, FLOUR] = [11, 12, 13, 14].map(uuid) as [
    string,
    string,
    string,
    string,
  ];
  const gives = [
    { sellerId: SHOP, perMajor: 2, productIds: null },
    { sellerId: OTHER, perMajor: 1, productIds: [HONEY] },
  ];

  it('adds what each shop gives on its own goods, rounded down for each shop', () => {
    const aud = earningOf({ ...body, shops: gives })!;
    const goods = [
      { sellerId: SHOP, amount: 1099 },
      { sellerId: SHOP, productId: FLOUR, amount: 150 },
      { sellerId: OTHER, productId: HONEY, amount: 599 },
      { sellerId: OTHER, productId: FLOUR, amount: 5000 },
      { sellerId: OTHER, amount: 5000 },
      { sellerId: uuid(15), amount: 5000 },
    ];
    expect(shopPointsFor(aud, goods)).toBe(24 + 5);
    expect(shopPointsFor({ ...aud, divisor: 100n }, [{ sellerId: SHOP, amount: 80 }])).toBe(160);
    expect(shopPointsFor(earningOf(body)!, goods)).toBe(0);
    for (const wrong of [
      {},
      [{ sellerId: SHOP, perMajor: 1.5, productIds: null }],
      [{ perMajor: 1 }],
    ])
      expect(earningOf({ ...body, shops: wrong })).toBeUndefined();
  });

  it('shares the discounts over the lines of the cart', () => {
    const view = {
      items: { amount: 10_000, currency: 'AUD' },
      discount: { amount: 1000, currency: 'AUD' },
      discountLines: [],
      groups: [
        {
          seller: { id: SHOP, name: 'Shop' },
          lines: [
            { item: { productId: HONEY }, total: { amount: 7500, currency: 'AUD' } },
            { item: {}, total: { amount: 2500, currency: 'AUD' } },
          ],
        },
      ],
    } as unknown as CartView;
    expect(shopGoodsOf(view)).toEqual([
      { sellerId: SHOP, productId: HONEY, amount: 6750 },
      { sellerId: SHOP, productId: undefined, amount: 2250 },
    ]);
  });

  it('says how many of them the shop gives', async () => {
    answers[`${EARNING}?shops=${SHOP}`] = { status: 200, body: { ...body, shops: gives } };
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <StoreProvider live initialLiveCart={null}>
          <EarnPoints
            goods={{ amount: 2000, currency: 'AUD' }}
            shops={[{ sellerId: SHOP, productId: HONEY, amount: 2000 }]}
            place="product"
          />
        </StoreProvider>
      </NextIntlClientProvider>,
    );
    await screen.findByText('About 40 of them are extra from this shop.');
    expect(document.body.textContent).toContain('Mondapoint: about 70 points');
  });

  const line = (signedIn = true) =>
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <StoreProvider live={signedIn} initialLiveCart={null}>
          <EarnPoints goods={{ amount: 8000, currency: 'AUD' }} shops={[]} place="cart" />
          <EarnPoints goods={{ amount: 2000, currency: 'AUD' }} shops={[]} place="product" />
          <EarnPoints goods={{ amount: 2000, currency: 'NZD' }} shops={[]} place="product" />
        </StoreProvider>
      </NextIntlClientProvider>,
    );

  it('tells a signed-in buyer, with one read for all places', async () => {
    answers[EARNING] = { status: 200, body };
    line();
    await screen.findByText('Mondapoint: about 120 points for this order');
    expect(screen.getAllByText(/points$/u).map((one) => one.textContent)).toEqual([
      'Mondapoint: about 30 points',
    ]);
    expect(calls(EARNING)).toHaveLength(1);
  });

  it.each([
    ['the program is off', off, 1],
    ['the level is not known', { status: 503, body: { code: 'loyalty.unavailable' } }, 2],
  ])('says nothing while %s', async (_name, answer, reads) => {
    answers[EARNING] = answer;
    const first = line();
    await waitFor(() => expect(calls(EARNING)).toHaveLength(1));
    expect(document.body.textContent).toBe('');
    first.unmount();
    // Off is remembered; a failure is asked again.
    line();
    await waitFor(() => expect(calls(EARNING).length).toBe(reads));
    expect(document.body.textContent).toBe('');
  });

  it('is read again for another buyer', async () => {
    answers[EARNING] = { status: 200, body };
    const first = line();
    await screen.findByText('Mondapoint: about 120 points for this order');
    first.unmount();
    answers['GET identity/customer/session'] = {
      status: 200,
      body: { accountId: 'b2', email: 'sam@example.com', displayName: 'Sam', csrfToken: 'csrf-2' },
    };
    answers[EARNING] = {
      status: 200,
      body: { ...body, rates: [{ fromMinor: '0', rate: 100 }] },
    };
    line();
    await screen.findByText('Mondapoint: about 80 points for this order');
    expect(calls(EARNING)).toHaveLength(2);
  });

  it('asks nothing for a visitor', async () => {
    answers['GET identity/customer/session'] = { status: 401 };
    line();
    await waitFor(() => expect(calls('GET identity/customer/session')).not.toEqual([]));
    expect(calls(EARNING)).toEqual([]);
  });
});
