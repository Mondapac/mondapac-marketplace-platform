// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import {
  allowedOf,
  type AdminKpis,
  type AdminKpiSource,
  type FinanceKpis,
  type KpiDelta,
  type KpiResult,
  type OperationsKpis,
  type SellerSignUpsKpis,
} from '../dashboard/kpi-types.ts';
import type { SellerCounts } from '../dashboard/seller-states.tsx';
import type { Widget } from '../dashboard/types.ts';
import { AnalyticsFrame } from './analytics-frame.tsx';
import { SellersCards, type SellerCountsSource } from './sellers.tsx';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }) }));
afterEach(cleanup);

const MONEY = 'commission-payouts.settlement.view';
const ORDERS = 'ordering.order.view';
const SELLERS = 'sellers.seller.view';
const ACCESS = 'identity.seller-access.view';
const EVERY = [MONEY, ORDERS, SELLERS, ACCESS];

const aud = (amountMinor: string) => ({ amountMinor, currency: 'AUD' });
const up: KpiDelta = { value: 80, direction: 'up', state: 'ok' };
const orderValues = {
  ordersPaid: 2412,
  ordersCancelled: 61,
  cancelRateBp: 253,
  ordersShipped: 2200,
  onTimeRateBp: 9420,
  ordersDelivered: 1840,
  refunds: 47,
};
const operations = (sellersWithOrders: number | null): AdminKpis['operations'] => ({
  status: 'ok',
  refreshedAt: null,
  kpis: {
    sellersWithOrders,
    current: orderValues,
    previous: orderValues,
    deltas: Object.fromEntries(
      Object.keys(orderValues).map((key) => [key, up]),
    ) as OperationsKpis['deltas'],
    series: [],
    previousSeries: [],
  },
});
const money = {
  gmvWithTax: aud('20173516'),
  gmvWithoutTax: aud('18339560'),
  refundedWithTax: aud('504338'),
  refundRateBp: 250,
  netSalesWithTax: aud('19669178'),
  averageOrderWithTax: aud('7640'),
};
const signUps: SellerSignUpsKpis = {
  stages: [
    {
      stage: 'started',
      count: 86,
      ofStartedBp: 10000,
      ofPreviousBp: null,
      medianSeconds: null,
    },
    {
      stage: 'emailProven',
      count: 71,
      ofStartedBp: 8256,
      ofPreviousBp: 8256,
      medianSeconds: 95,
    },
    { stage: 'business', count: 52, ofStartedBp: 6047, ofPreviousBp: 7324, medianSeconds: 9000 },
    { stage: 'store', count: 44, ofStartedBp: 5116, ofPreviousBp: 8462, medianSeconds: 700 },
    { stage: 'address', count: 41, ofStartedBp: 4767, ofPreviousBp: 9318, medianSeconds: 30 },
    { stage: 'submitted', count: 33, ofStartedBp: 3837, ofPreviousBp: 8049, medianSeconds: 260000 },
    { stage: 'approved', count: 20, ofStartedBp: 2326, ofPreviousBp: 6061, medianSeconds: 90000 },
    { stage: 'firstProduct', count: 4, ofStartedBp: 465, ofPreviousBp: 2000, medianSeconds: null },
    { stage: 'firstSale', count: 0, ofStartedBp: 0, ofPreviousBp: null, medianSeconds: null },
  ],
  startToSubmittedSeconds: 345600,
};
const kpis: AdminKpis = {
  generatedAt: '2026-11-23T03:00:00.000Z',
  periodId: '30d',
  period: {
    id: '30d',
    current: { from: '2026-10-25', to: '2026-11-23' },
    previous: { from: '2026-09-25', to: '2026-10-24' },
  },
  operations: operations(212),
  finance: {
    status: 'ok',
    refreshedAt: null,
    kpis: {
      currency: 'AUD',
      current: money,
      previous: money,
      deltas: Object.fromEntries(
        Object.keys(money).map((key) => [key, up]),
      ) as FinanceKpis['deltas'],
      series: [],
      previousSeries: [],
    },
  },
  topSellers: {
    status: 'ok',
    kpis: {
      rows: [
        {
          sellerId: '01990000-0000-7000-8000-000000000050',
          storeName: 'Al-Noor Butchery',
          gmvWithTax: aud('1842000'),
          ordersPaid: 311,
          onTimeRateBp: 9700,
          refundRateBp: 60,
        },
      ],
    },
  },
  health: {
    sellersAtRisk: { status: 'ok', count: 0 },
    uncertifiedListings: null,
    listings: null,
    certificatesExpiring: null,
    payoutsOnHold: null,
    disputeRate: null,
  },
  ordersByStatus: null,
  topCategories: null,
  sellerSignUps: { status: 'ok', kpis: signUps },
};
const answer = (over: Partial<AdminKpis> = {}): KpiResult => ({
  kind: 'ok',
  value: { ...kpis, ...over },
});
/** As the API answers a session: a section without its key is null. */
const answerFor = (keys: readonly string[]): KpiResult =>
  answer({
    ...(keys.includes(MONEY) ? {} : { finance: null, topSellers: null }),
    ...(keys.includes(ORDERS) ? {} : { operations: null }),
    ...(keys.includes(SELLERS) ? {} : { health: null }),
    ...(keys.includes(SELLERS) && keys.includes(ACCESS) ? {} : { sellerSignUps: null }),
  });
const counts: SellerCounts = {
  counts: { awaitingReview: { onboarding: 7, identityChange: 2 }, incomplete: 20, all: 340 },
  stateCounts: { approved: 291, changesNeeded: 14, notApproved: 6, suspended: 9 },
};
const ok: Widget<SellerCounts> = { kind: 'ok', value: counts };

const view = (
  source: AdminKpiSource,
  keys: readonly string[] = EVERY,
  sellers: SellerCountsSource = keys.includes(SELLERS) && keys.includes(ACCESS) ? ok : null,
) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <Suspense>
      <AnalyticsFrame
        pageId="sellers"
        source={source}
        selection={{ id: '30d' }}
        today="2026-11-23"
        zone="Australia/Brisbane"
      >
        <SellersCards
          source={source}
          allowed={allowedOf(keys)}
          period="30d"
          sellers={sellers}
          canOpenSellers={keys.includes(SELLERS)}
        />
      </AnalyticsFrame>
    </Suspense>
  </NextIntlClientProvider>
);
const page = (...args: Parameters<typeof view>) => render(view(...args));
const cards = () => [...document.querySelectorAll<HTMLElement>('[data-kpi-card]')];
const labels = () =>
  cards().map((node) => node.querySelector('button')?.getAttribute('aria-label')?.slice(8, -1));
const card = (label: string) => {
  const found = cards().find((node) => node.textContent?.startsWith(label));
  if (found === undefined) throw new Error(`no card ${label}`);
  return within(found);
};
const region = (name: string) => screen.queryByRole('region', { name });
const ALL = ['Sellers with orders', 'GMV per seller', 'Approved sellers', 'Sellers at risk'];
const STATES = 'Sellers by access state';
const SIGN_UPS = 'Seller sign-ups';

/** What a session with only these keys sees: headline cards, then the wide ones. */
const ONE_ROLE = [
  ['money', [MONEY], [], ['Top sellers']],
  ['orders', [ORDERS], ['Sellers with orders'], []],
  ['sellers', [SELLERS], ['Sellers at risk'], []],
  ['access state', [ACCESS], [], []],
  ['money and orders', [MONEY, ORDERS], ['Sellers with orders', 'GMV per seller'], ['Top sellers']],
  [
    'sellers and access state',
    [SELLERS, ACCESS],
    ['Approved sellers', 'Sellers at risk'],
    [SIGN_UPS, STATES],
  ],
] as const;

describe('Analytics > Sellers', () => {
  it('shows its seven cards in order; a figure of now says so', () => {
    page(answer());
    expect(region('Analytics / Sellers')).not.toBeNull();
    expect(labels()).toEqual(ALL);
    expect(card('Sellers with orders').getByText('212')).toBeTruthy();
    expect(card('Sellers with orders').getByText('Of 291 sellers approved now')).toBeTruthy();
    // $201,735.16 of GMV over 212 sellers.
    expect(card('GMV per seller').getByText('$951.58')).toBeTruthy();
    expect(card('Approved sellers').getByText('291')).toBeTruthy();
    expect(card('Approved sellers').getByText('Now, of 340 seller accounts')).toBeTruthy();
    expect(card('Sellers at risk').getByText('0')).toBeTruthy();
    expect(card('Sellers at risk').getByText('Now, in the health queue')).toBeTruthy();
    expect(within(region('Top sellers')!).getByText('Al-Noor Butchery')).toBeTruthy();
    expect(within(region(STATES)!).getByText('Now · 320 sellers with a decision')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Export' })).toBeNull();
  });

  it('counts no seller asked for changes as decided once the API leaves it out', () => {
    render(
      view(answer(), EVERY, {
        kind: 'ok',
        value: {
          counts: { ...counts.counts, changesNeeded: 14 },
          stateCounts: { approved: 291, notApproved: 6, suspended: 9 },
        },
      }),
    );
    expect(within(region(STATES)!).getByText('Now · 306 sellers with a decision')).toBeTruthy();
    expect(within(region(STATES)!).queryByText(/Changes needed/)).toBeNull();
  });

  it.each(ONE_ROLE)(
    'with the %s key(s) alone leaves the other cards out',
    (_, keys, shown, regions) => {
      page(answerFor(keys), keys);
      expect(labels()).toEqual(shown);
      for (const name of [SIGN_UPS, 'Top sellers', STATES]) {
        expect(region(name) !== null, name).toBe((regions as readonly string[]).includes(name));
      }
      expect(screen.queryByRole('alert')).toBeNull();
    },
  );

  it.each(ONE_ROLE)('with the %s key(s) alone holds no place for the others', (_, keys, shown) => {
    page(new Promise<KpiResult>(() => undefined), keys);
    for (const name of ALL.filter((label) => !(shown as readonly string[]).includes(label))) {
      expect(screen.queryByText(name), name).toBeNull();
    }
  });

  it.each(ONE_ROLE)('with the %s key(s) alone never says the others failed', (_, keys, shown) => {
    page({ kind: 'error' }, keys);
    expect(labels()).toEqual(shown);
  });

  it('opens the sellers pages only with their key', () => {
    page(answerFor([MONEY, ORDERS]), [MONEY, ORDERS]);
    expect(document.querySelectorAll('a[href^="/sellers"]')).toHaveLength(0);
    cleanup();
    page(answer());
    expect(card('Sellers at risk').getByRole('link').getAttribute('href')).toBe(
      '/sellers/needs-a-look',
    );
    expect(card('Approved sellers').getByRole('link').getAttribute('href')).toBe('/sellers');
  });

  it('says in words that no seller sold, and never divides by zero', () => {
    page(answer({ operations: operations(0) }));
    expect(card('Sellers with orders').getByText('0')).toBeTruthy();
    expect(
      card('GMV per seller').getByText('No seller had a paid order in this period.'),
    ).toBeTruthy();
  });

  it('fails each card alone', () => {
    page(answer({ operations: operations(null) }));
    expect(card('Sellers with orders').getByRole('alert')).toBeTruthy();
    expect(card('GMV per seller').getByRole('alert')).toBeTruthy();
    expect(card('Approved sellers').getByText('291')).toBeTruthy();
    cleanup();
    page(answer({ finance: { status: 'error' }, topSellers: { status: 'error' } }));
    expect(card('GMV per seller').getByRole('alert')).toBeTruthy();
    expect(within(region('Top sellers')!).getByRole('alert')).toBeTruthy();
    expect(card('Sellers with orders').getByText('212')).toBeTruthy();
    cleanup();
    page(answer({ health: { ...kpis.health!, sellersAtRisk: { status: 'error' } } }));
    expect(card('Sellers at risk').getByRole('alert')).toBeTruthy();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('says the counts of the sellers list failed, and keeps the figures of the period', () => {
    page(answer(), EVERY, { kind: 'error' });
    expect(card('Approved sellers').getByRole('alert')).toBeTruthy();
    expect(within(region(STATES)!).getByRole('alert')).toBeTruthy();
    expect(within(region(STATES)!).getByText('Now')).toBeTruthy();
    expect(card('Sellers with orders').getByText('212')).toBeTruthy();
    expect(
      card('Sellers with orders').getByText('At least one paid order in the period'),
    ).toBeTruthy();
  });

  it('leaves the access state out when the API does not send it after all', () => {
    page(answer(), EVERY, { kind: 'ok', value: { ...counts, stateCounts: null } });
    expect(labels()).toEqual(ALL.filter((label) => label !== 'Approved sellers'));
    expect(region(STATES)).toBeNull();
  });

  it('rounds GMV per seller half up: 5 cents over 2 sellers is 3 cents', () => {
    const { finance } = kpis;
    if (finance?.status !== 'ok') throw new Error('no finance figures');
    const current = { ...money, gmvWithTax: aud('5') };
    page(
      answer({
        operations: operations(2),
        finance: { ...finance, kpis: { ...finance.kpis, current } },
      }),
    );
    expect(card('GMV per seller').getByText('$0.03')).toBeTruthy();
  });

  it('shows the figures of the period while the sellers list still loads', async () => {
    let answerCounts: (widget: Widget<SellerCounts>) => void = () => undefined;
    const slow = new Promise<Widget<SellerCounts>>((resolve) => (answerCounts = resolve));
    await act(async () => {
      page(answer(), EVERY, slow);
      await Promise.resolve();
    });
    expect(card('Sellers with orders').getByText('212')).toBeTruthy();
    expect(
      card('Sellers with orders').getByText('At least one paid order in the period'),
    ).toBeTruthy();
    expect(screen.getByText('Approved sellers')).toBeTruthy();
    await act(async () => {
      answerCounts(ok);
      await Promise.resolve();
    });
    expect(card('Sellers with orders').getByText('Of 291 sellers approved now')).toBeTruthy();
    expect(card('Approved sellers').getByText('291')).toBeTruthy();
  });

  it('holds the place of every card while the read runs', () => {
    const never = new Promise<never>(() => undefined);
    page(never, EVERY, never);
    for (const label of [...ALL, SIGN_UPS, 'Top sellers', STATES]) {
      expect(screen.getAllByText(label).length, label).toBeGreaterThan(0);
    }
  });
});

describe('the seller sign-ups', () => {
  const rows = () =>
    within(screen.getByRole('list', { name: 'Stages of a seller sign-up' }))
      .getAllByRole('listitem')
      .map((node) => node.textContent);
  const withStages = (count: number, over: Partial<SellerSignUpsKpis> = {}) =>
    answer({
      sellerSignUps: {
        status: 'ok',
        kpis: {
          stages: signUps.stages.map(({ stage }) => ({
            stage,
            count: stage === 'started' ? count : 0,
            ofStartedBp: null,
            ofPreviousBp: null,
            medianSeconds: null,
          })),
          startToSubmittedSeconds: null,
          ...over,
        },
      },
    });

  it('shows how many reached each stage, in order, with shares and times', () => {
    page(answer());
    expect(rows()).toEqual([
      'Asked for a code86',
      'Confirmed their email7182.6% of all · 82.6% of the stage before · median 2 minutes',
      'Completed “Your business”5260.5% of all · 73.2% of the stage before · median 3 hours',
      'Completed “Your store”4451.2% of all · 84.6% of the stage before · median 12 minutes',
      'Completed the address4147.7% of all · 93.2% of the stage before · median under a minute',
      'Sent for review3338.4% of all · 80.5% of the stage before · median 3 days',
      'Approved2023.3% of all · 60.6% of the stage before · median 25 hours',
      'Put a first product on sale44.7% of all · 20% of the stage before',
      'Made a first sale00% of all',
    ]);
    expect(
      screen.getByText('Median time from asking for a code to sending for review: 4 days.'),
    ).toBeTruthy();
  });

  it('says why shares and times are missing with fewer than five', () => {
    page(withStages(4));
    expect(rows()[0]).toBe('Asked for a code4');
    expect(
      screen.getByText('Shares and times show when 5 or more sellers started in the period.'),
    ).toBeTruthy();
  });

  it('says in words that nobody started', () => {
    page(withStages(0));
    expect(screen.getByText('No seller started a sign-up in this period')).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Stages of a seller sign-up' })).toBeNull();
  });

  it('fails alone', () => {
    page(answer({ sellerSignUps: { status: 'error' } }));
    expect(within(region(SIGN_UPS)!).getByRole('alert')).toBeTruthy();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it.each([SELLERS, ACCESS])('is left out without the key %s', (missing) => {
    const keys = EVERY.filter((key) => key !== missing);
    page(answerFor(keys), keys);
    expect(region(SIGN_UPS)).toBeNull();
  });
});
