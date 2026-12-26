// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import type { AdminSession } from '../server/session.ts';
import { AddedCards } from './added-cards.tsx';
import type { AheadItem, DashboardAhead, DashboardNow } from './added-types.ts';
import { comingFor, DASHBOARD_AHEAD, DASHBOARD_NOW, DASHBOARD_NOW_EARLY } from './added.fixture.ts';
import { AdminDashboard } from './dashboard.tsx';
import type { AdminDashboardSources } from './types.ts';

const mocks = vi.hoisted(() => ({ get: vi.fn(), refresh: vi.fn() }));
vi.mock('../server/server-fetch.ts', () => ({ serverGet: mocks.get }));
vi.mock('next/navigation', () => ({
  redirect: vi.fn(),
  useRouter: () => ({ refresh: mocks.refresh, push: vi.fn(), replace: vi.fn() }),
}));

import { startAdminDashboard } from './load.ts';

const MONEY = 'commission-payouts.settlement.view';
const ORDERS = 'ordering.order.view';
const PAYOUTS = 'commission-payouts.payout.view';
const CAMPAIGNS = 'marketing.campaign.view';
const PROMOTIONS = 'promotions.promotion.view';
const CERTIFICATES = 'certification.seller-certificate.view';
const KEYS = [MONEY, ORDERS, PAYOUTS, CAMPAIGNS, PROMOTIONS, CERTIFICATES];

const ok = <T,>(value: T) => ({ kind: 'ok' as const, value });
interface Shown {
  readonly now?: AdminDashboardSources['now'];
  readonly ahead?: AdminDashboardSources['ahead'];
  readonly keys?: readonly string[];
  readonly locale?: string;
}
const show = ({
  now = ok(DASHBOARD_NOW),
  ahead = ok(DASHBOARD_AHEAD),
  keys = KEYS,
  locale = 'en-AU',
}: Shown = {}) =>
  render(
    <NextIntlClientProvider locale={locale} messages={messages}>
      <AddedCards data={{ now, ahead }} permissionKeys={keys} zone="Australia/Brisbane" />
    </NextIntlClientProvider>,
  );
const titles = () => screen.queryAllByRole('heading', { level: 2 }).map((node) => node.textContent);
const card = (name: string) => within(screen.getByRole('region', { name }));
const rows = (name: string) =>
  card(name)
    .getAllByRole('listitem')
    .map((row) => row.textContent);
const href = (name: string, link: string) =>
  card(name).getByRole('link', { name: link }).getAttribute('href');
const nextDays = (part: Partial<Extract<DashboardAhead['nextDays'], { status: 'ok' }>>) =>
  ok<DashboardAhead>({
    ...DASHBOARD_AHEAD,
    nextDays: { ...DASHBOARD_AHEAD.nextDays, ...part },
  });

beforeEach(() => {
  mocks.get.mockReset();
  mocks.refresh.mockReset();
});
afterEach(cleanup);

describe('the added cards', () => {
  it('are the four cards in order', () => {
    show();
    expect(titles()).toEqual([
      'Today so far',
      'Orders in progress',
      'Money to sellers',
      'Next 7 days',
    ]);
  });

  it('compares today with the same weekday, in words and not only a colour', () => {
    show();
    const today = card('Today so far');
    expect(
      today.getByText(/^Until 1:00\spm, against last Monday until the same time$/),
    ).toBeTruthy();
    expect(today.getByText('$6,480.20')).toBeTruthy();
    const [sales, orders, first] = rows('Today so far');
    expect(sales).toContain('+8.4%');
    expect(sales).toContain('better, vs last Monday');
    expect(orders).toContain('92');
    expect(first).toContain('−12.5%');
    expect(first).toContain('worse, vs last Monday');
    expect(href('Today so far', 'Sales')).toBe('/analytics/sales?period=today');
    expect(href('Today so far', 'Seller orders')).toBe('/orders');
    expect(href('Today so far', 'First-time buyers')).toBe('/orders');
  });

  it('keeps signs, days and times whole on a right-to-left page', () => {
    show({ locale: 'fa-AU' });
    const [sales, , first] = rows('Today so far');
    expect(sales).toMatch(/\u2066\+\u2066?8\.4.*\u2069/u);
    expect(first).toMatch(/\u2066−\u2066?12\.5.*\u2069/u);
    // The day and the time of a campaign email are one island each.
    expect(rows('Next 7 days').some((row) => /^\u2068.+\u2069 \u2068.+\u2069/u.test(row!))).toBe(
      true,
    );
  });

  it('says why there is no percentage', () => {
    show({ now: ok(DASHBOARD_NOW_EARLY) });
    expect(card('Today so far').getAllByText('Too early to compare')).toHaveLength(3);
    cleanup();
    const { orders } = DASHBOARD_NOW.todayOrders;
    show({
      now: ok<DashboardNow>({
        ...DASHBOARD_NOW,
        todayOrders: {
          ...DASHBOARD_NOW.todayOrders,
          orders: {
            ...orders,
            change: { value: 0, direction: 'flat', state: 'na' },
            naReason: 'small-base',
          },
        },
      }),
    });
    expect(rows('Today so far')[1]).toContain('Last week is too small to compare');
  });

  it('opens each stage in the Orders list', () => {
    show();
    const stages = [
      ['Waiting for the shop to accept', 'awaiting-acceptance', '14'],
      ['To prepare', 'to-prepare', '62'],
      ['Ready', 'ready', '27'],
      ['Ready for pickup', 'pickup-waiting', '9'],
      ['On the way', 'shipped', '1,041'],
    ] as const;
    const shown = rows('Orders in progress');
    expect(shown).toHaveLength(stages.length);
    stages.forEach(([label, tab, count], index) => {
      expect(href('Orders in progress', label)).toBe(`/orders?tab=${tab}`);
      expect(shown[index]).toContain(count);
    });
    expect(
      card('Orders in progress').getByText(/^Paid orders not delivered yet, at 1:00\spm$/),
    ).toBeTruthy();
  });

  it('opens each payout row in its view', () => {
    show();
    expect(href('Money to sellers', 'On its way to banks')).toBe('/payouts?status=sending');
    expect(href('Money to sellers', 'Next payout run')).toBe('/payouts?status=all');
    expect(href('Money to sellers', 'Paid in the last 7 days')).toBe('/payouts?status=paid');
    const [sending, next, paid] = rows('Money to sellers');
    expect(sending).toContain('$31,905.40');
    expect(sending).toContain('88 payouts');
    expect(next).toMatch(/Tue,? 24 Nov/);
    expect(next).toContain('136 shops scheduled');
    expect(paid).toContain('$74,218.60');
  });

  it('says so when no payout run is known', () => {
    show({
      ahead: ok<DashboardAhead>({
        ...DASHBOARD_AHEAD,
        moneyToSellers: { ...DASHBOARD_AHEAD.moneyToSellers, nextRun: null },
      }),
    });
    expect(rows('Money to sellers')[1]).toBe('Next payout runNot planned yet');
  });

  it('lists what comes under its Market day, with a time only for what goes out', () => {
    show();
    const [email, coupon, second, campaign, certificates] = rows('Next 7 days');
    expect(email).toMatch(/^Today 5:00\spmEmail of "Weekend specials" goes outCampaign email$/);
    // It ends at midnight, so it stands under the day before, without a time.
    expect(coupon).toMatch(/^Wed,? 25 NovCoupon "Spring welcome" endsDiscount$/);
    // Two emails of one campaign are two rows.
    expect(second).toMatch(/^Thu,? 26 Nov 11:30\samEmail of "Weekend specials" goes out/);
    expect(campaign).toMatch(/^Fri,? 27 Nov"Black Friday" startsCampaign$/);
    expect(certificates).toMatch(/^Sun,? 29 Nov4 seller certificates expireCertificates$/);
    expect(href('Next 7 days', '"Black Friday" starts')).toBe(
      `/campaigns/${DASHBOARD_AHEAD.nextDays.items[3].targetId}`,
    );
    expect(href('Next 7 days', '4 seller certificates expire')).toBe('/analytics/catalogue');
  });

  it('opens a promotion only with the key its page needs, else the list', () => {
    show();
    expect(href('Next 7 days', 'Coupon "Spring welcome" ends')).toBe('/promotions');
    cleanup();
    show({ keys: [...KEYS, 'promotions.promotion.manage'] });
    expect(href('Next 7 days', 'Coupon "Spring welcome" ends')).toBe(
      `/promotions/${DASHBOARD_AHEAD.nextDays.items[1].targetId}`,
    );
  });

  it('has words for every kind the API sends', () => {
    const kinds = [
      'campaign-starts',
      'campaign-ends',
      'campaign-email',
      'campaign-push',
      'promotion-starts',
      'promotion-ends',
      'coupon-starts',
      'coupon-ends',
      'certificates-end',
    ];
    const items = kinds.map((kind): AheadItem => ({
      kind,
      at: '2026-11-25T01:00:00Z',
      day: '2026-11-25',
      name: 'Pantry',
      targetId: 'x',
      count: 1,
    }));
    show({ ahead: nextDays({ items }) });
    expect(rows('Next 7 days')).toHaveLength(kinds.length);
    expect(document.body.textContent).not.toContain('dashboard.next-days');
  });

  it('counts what does not fit, and a kind it does not know with it', () => {
    const [first] = DASHBOARD_AHEAD.nextDays.items;
    show({ ahead: nextDays({ items: [first, { ...first, kind: 'future' }], more: 2 }) });
    expect(rows('Next 7 days')).toHaveLength(1);
    expect(card('Next 7 days').getByText('And 3 more in these days.')).toBeTruthy();
  });

  it('never says nothing is planned when a part could not be read', () => {
    show({ ahead: nextDays({ items: [] }) });
    const empty = 'Nothing starts, ends or goes out in the next 7 days.';
    expect(card('Next 7 days').getByText(empty)).toBeTruthy();
    cleanup();
    show({ ahead: nextDays({ items: [], incomplete: true }) });
    expect(screen.queryByText(empty)).toBeNull();
    expect(card('Next 7 days').getByRole('alert').textContent).toContain(
      'Some items could not be loaded',
    );
  });

  it('fails one part in place, never as 0, and keeps the others', () => {
    show({
      now: ok<DashboardNow>({
        ...DASHBOARD_NOW,
        todaySales: { status: 'error' },
        ordersInProgress: { status: 'error' },
      }),
    });
    expect(rows('Today so far')).toHaveLength(2);
    expect(card('Today so far').getByRole('alert').textContent).toBe(
      'Sales could not be loaded. Reload the page to try again.',
    );
    card('Orders in progress').getByRole('button', { name: 'Try again' }).click();
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(rows('Money to sellers')).toHaveLength(3);
  });

  it('fails the cards of a read that failed, and only those', () => {
    show({ ahead: { kind: 'error' } });
    expect(titles()).toHaveLength(4);
    expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(2);
    expect(rows('Today so far')).toHaveLength(3);
  });

  const nowOf = (parts: Partial<DashboardNow>): DashboardNow => ({
    ...DASHBOARD_NOW,
    todaySales: null,
    todayOrders: null,
    ordersInProgress: null,
    ...parts,
  });
  it.each([
    [MONEY, ['Today so far'], ok(nowOf({ todaySales: DASHBOARD_NOW.todaySales })), null],
    [
      ORDERS,
      ['Today so far', 'Orders in progress'],
      ok(nowOf({ ...DASHBOARD_NOW, todaySales: null })),
      null,
    ],
    [PAYOUTS, ['Money to sellers'], null, ok({ ...DASHBOARD_AHEAD, nextDays: null })],
    ...[CAMPAIGNS, PROMOTIONS, CERTIFICATES].map(
      (key) =>
        [key, ['Next 7 days'], null, ok({ ...DASHBOARD_AHEAD, moneyToSellers: null })] as const,
    ),
  ] as const)(
    'shows %s alone its own cards, also while they load',
    async (key, own, now, ahead) => {
      show({ keys: [key], now, ahead });
      expect(titles()).toEqual(own);
      expect(screen.queryByRole('alert')).toBeNull();
      cleanup();
      const never = new Promise<never>(() => undefined);
      await act(async () => {
        show({ keys: [key], now: now && never, ahead: ahead && never });
        await Promise.resolve();
      });
      expect(titles()).toEqual(own);
    },
  );

  it.each([
    [CAMPAIGNS, ['Campaign email', 'Campaign email', 'Campaign']],
    [PROMOTIONS, ['Discount']],
    [CERTIFICATES, ['Certificates']],
  ])('lists with %s alone the items of that key', (key, kinds) => {
    show({ keys: [key], now: null, ahead: nextDays({ items: comingFor([key]) }) });
    const shown = rows('Next 7 days');
    expect(shown).toHaveLength(kinds.length);
    kinds.forEach((kind, index) => expect(shown[index]).toMatch(new RegExp(`${kind}$`)));
  });

  it('shows on a dashboard with none of the older cards, and says nothing is missing', () => {
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <AdminDashboard
          title="Dashboard"
          zone="Australia/Brisbane"
          marketZone="Australia/Brisbane"
          permissionKeys={[CAMPAIGNS]}
          data={{
            workQueue: null,
            sellerCounts: null,
            now: null,
            ahead: ok({ ...DASHBOARD_AHEAD, moneyToSellers: null }),
          }}
        />
      </NextIntlClientProvider>,
    );
    expect(titles()).toEqual(['Next 7 days']);
    expect(screen.queryByText('Nothing to show here yet')).toBeNull();
  });
});

describe('the reads of the added cards', () => {
  const session = (permissionKeys: string[]): AdminSession => ({
    accountId: 'a',
    roleId: 'r',
    permissionKeys,
    secondFactorActive: true,
    lastSignInAt: null,
    timezone: null,
    marketTimezone: 'UTC',
    locale: null,
    email: 'ada@example.test',
    displayName: 'Ada',
    csrfToken: 'csrf-1',
  });
  const asked = () =>
    mocks.get.mock.calls
      .map((call) => call[0] as string)
      .filter((path) => /admin\/(now|ahead)$/.test(path));

  it.each([
    [MONEY, ['dashboard/admin/now']],
    [ORDERS, ['dashboard/admin/now']],
    [PAYOUTS, ['dashboard/admin/ahead']],
    [CAMPAIGNS, ['dashboard/admin/ahead']],
    [PROMOTIONS, ['dashboard/admin/ahead']],
    [CERTIFICATES, ['dashboard/admin/ahead']],
    ['reviews.settings.view', []],
  ])('with %s alone asks for what it opens', (key, paths) => {
    mocks.get.mockResolvedValue({ kind: 'forbidden' });
    startAdminDashboard(session([key]));
    expect(asked()).toEqual(paths);
  });

  it('leaves out an answer without a part, and keeps a failure apart from the other read', async () => {
    mocks.get.mockImplementation((path: string) =>
      Promise.resolve(
        path.endsWith('now')
          ? {
              kind: 'ok',
              body: {
                generatedAt: '',
                todaySales: null,
                todayOrders: null,
                ordersInProgress: null,
              },
            }
          : { kind: 'unavailable' },
      ),
    );
    const data = startAdminDashboard(session([ORDERS, PAYOUTS]));
    expect(await data.now).toBeNull();
    expect(await data.ahead).toEqual({ kind: 'error' });
  });
});
