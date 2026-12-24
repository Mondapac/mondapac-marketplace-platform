// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import type { KpiSelection } from '../dashboard/kpi-range.ts';
import {
  allowedOf,
  type AdminKpis,
  type AdminKpiSource,
  type KpiDelta,
  type KpiResult,
  type TopCategoriesKpis,
} from '../dashboard/kpi-types.ts';
import { AnalyticsFrame } from './analytics-frame.tsx';
import { SalesCards } from './sales.tsx';

const router = vi.hoisted(() => ({ refresh: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const MONEY = 'commission-payouts.settlement.view';
const ORDERS = 'ordering.order.view';
const TARGET = 'settings.monthly-revenue-target.view';
const EVERY = [MONEY, ORDERS, TARGET];

const aud = (amountMinor: string) => ({ amountMinor, currency: 'AUD' });
const up: KpiDelta = { value: 1240, direction: 'up', state: 'ok' };
const down: KpiDelta = { value: -310, direction: 'down', state: 'ok' };
const id = (n: number) => `01990000-0000-7000-8000-0000000000${String(n)}`;

const values = {
  gmvWithTax: aud('20173516'),
  gmvWithoutTax: aud('18339560'),
  refundedWithTax: aud('504338'),
  refundRateBp: 250,
  netSalesWithTax: aud('19669178'),
  averageOrderWithTax: aud('7640'),
};
const orderValues = {
  ordersPaid: 2412,
  ordersCancelled: 1,
  cancelRateBp: 10,
  ordersShipped: 4,
  onTimeRateBp: 7500,
  ordersDelivered: 2,
  refunds: 2,
};
const categories: TopCategoriesKpis = {
  rows: [
    {
      categoryId: id(61),
      name: 'Meat & poultry',
      salesWithTax: aud('6120000'),
      previousSalesWithTax: aud('5330000'),
      orders: 700,
    },
    {
      categoryId: id(62),
      name: 'Fresh produce',
      salesWithTax: aud('2740000'),
      previousSalesWithTax: aud('2860000'),
      orders: 410,
    },
    {
      categoryId: '00000000-0000-0000-0000-000000000000',
      name: null,
      salesWithTax: aud('740000'),
      previousSalesWithTax: aud('740000'),
      orders: 30,
    },
  ],
  other: { salesWithTax: aud('400000'), previousSalesWithTax: aud('0') },
};
const range = {
  current: { from: '2026-10-25', to: '2026-11-23' },
  previous: { from: '2026-09-25', to: '2026-10-24' },
};
const kpis: AdminKpis = {
  generatedAt: '2026-11-23T03:00:00.000Z',
  periodId: '30d',
  period: { id: '30d', ...range },
  finance: {
    status: 'ok',
    refreshedAt: '2026-11-23T02:56:00.000Z',
    kpis: {
      currency: 'AUD',
      current: values,
      previous: { ...values, refundedWithTax: aud('520000') },
      deltas: {
        gmvWithTax: up,
        gmvWithoutTax: up,
        refundedWithTax: down,
        refundRateBp: down,
        netSalesWithTax: up,
        averageOrderWithTax: up,
      },
      series: [
        { day: '2026-11-22', gmvWithTax: '50000', gmvWithoutTax: '45000', refundedWithTax: '0' },
        { day: '2026-11-23', gmvWithTax: '73456', gmvWithoutTax: '67233', refundedWithTax: '50' },
      ],
      previousSeries: [],
      net: null,
    },
  },
  operations: {
    status: 'ok',
    refreshedAt: '2026-11-23T02:56:00.000Z',
    kpis: {
      sellersWithOrders: 2,
      current: orderValues,
      previous: orderValues,
      deltas: {
        ordersPaid: up,
        ordersCancelled: up,
        cancelRateBp: up,
        ordersShipped: up,
        onTimeRateBp: up,
        ordersDelivered: up,
        refunds: up,
      },
      series: [{ day: '2026-11-23', ordersPaid: 3, ordersCancelled: 1, refunds: 2 }],
      previousSeries: [],
    },
  },
  marketTarget: {
    status: 'ok',
    kpis: {
      month: '2026-11',
      lastMonth: '2026-10',
      timezone: 'Australia/Brisbane',
      currency: 'AUD',
      daysInMonth: 30,
      dayOfMonth: 23,
      daysLeft: 8,
      monthToDate: '19056000',
      lastMonthTotal: '22104000',
      forecast: { status: 'estimate', amount: '24860000' },
      target: '24000000',
      progressBp: 7940,
      paceBp: 10358,
      toGo: '4944000',
      perDayToGo: '618000',
      refreshedAt: '2026-11-23T02:56:00.000Z',
    },
  },
  topCategories: { status: 'ok', kpis: categories },
  ordersByStatus: null,
  topSellers: null,
  health: null,
};

const answer = (over: Partial<AdminKpis> = {}): KpiResult => ({
  kind: 'ok',
  value: { ...kpis, ...over },
});
/** As the API answers a session: a section without its key is null. */
const answerFor = (keys: readonly string[]): KpiResult => {
  const allowed = allowedOf(keys);
  return answer({
    ...(allowed.money ? {} : { finance: null, topCategories: null }),
    ...(allowed.orders ? {} : { operations: null }),
    ...(allowed.target ? {} : { marketTarget: null }),
  });
};

const page = (
  source: AdminKpiSource,
  keys: readonly string[] = EVERY,
  selection: KpiSelection = { id: '30d' },
  canExport = false,
) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <Suspense>
        <AnalyticsFrame
          pageId="sales"
          source={source}
          selection={selection}
          today="2026-11-23"
          zone="Australia/Brisbane"
          canExport={canExport}
        >
          <SalesCards source={source} allowed={allowedOf(keys)} period={selection.id} />
        </AnalyticsFrame>
      </Suspense>
    </NextIntlClientProvider>,
  );

/** The headline cards, by the label they start with. */
const cards = () =>
  [...document.querySelectorAll<HTMLElement>('[data-kpi-card]')].map((card) => card.textContent);
const card = (label: string): HTMLElement => {
  const found = [...document.querySelectorAll<HTMLElement>('[data-kpi-card]')].find((node) =>
    node.textContent?.startsWith(label),
  );
  if (found === undefined) throw new Error(`no card ${label}`);
  return found;
};
const region = (name: string) => screen.queryByRole('region', { name });
const table = () => within(screen.getByRole('table', { name: 'Sales by category' }));
const cells = (row: HTMLElement) =>
  [...row.querySelectorAll('th, td')].map((cell) => cell.textContent?.trim());

describe('Analytics > Sales', () => {
  it('shows its seven cards, under a name that says the section', () => {
    page(answer());
    expect(screen.getByRole('heading', { level: 1, name: 'Sales' })).toBeTruthy();
    expect(region('Analytics / Sales')).not.toBeNull();
    expect(cards()).toHaveLength(4);
    expect(within(card('GMV (incl. GST)')).getByText('$201,735.16')).toBeTruthy();
    expect(within(card('Seller orders paid')).getByText('2,412')).toBeTruthy();
    expect(within(card('Average order')).getByText('$76.40')).toBeTruthy();
    expect(region('Revenue analytics')).not.toBeNull();
    expect(region('Monthly target')).not.toBeNull();
    expect(region('Sales by category')).not.toBeNull();
  });

  it('shows what was refunded as a share of GMV, and a fall as good news', () => {
    page(answer());
    const refunded = within(card('Refunded'));
    expect(refunded.getByText('$5,043.38')).toBeTruthy();
    expect(refunded.getByText('2.5% of GMV')).toBeTruthy();
    expect(refunded.getByText('−3.1%')).toBeTruthy();
    expect(refunded.getByText(/^better, /)).toBeTruthy();
    expect(refunded.getByRole('link', { name: 'Refunded' }).getAttribute('href')).toBe('/refunds');
  });

  it('says a rise in refunds is worse, and gives no share without sales', () => {
    const { finance } = kpis;
    if (finance?.status !== 'ok') throw new Error('fixture');
    page(
      answer({
        finance: {
          ...finance,
          kpis: {
            ...finance.kpis,
            current: { ...finance.kpis.current, refundRateBp: null },
            deltas: { ...finance.kpis.deltas, refundedWithTax: up },
          },
        },
      }),
    );
    const refunded = within(card('Refunded'));
    expect(refunded.getByText(/^worse, /)).toBeTruthy();
    expect(refunded.getByText('Goods refunded, incl. GST')).toBeTruthy();
  });

  it('compares each category with itself, with Other last and shares of every sale', () => {
    page(answer());
    const rows = table().getAllByRole('row');
    expect(cells(rows[0]!).slice(0, 3)).toEqual(['Category', 'Sales', 'Share']);
    expect(rows.slice(1).map(cells)).toEqual([
      ['Meat & poultry', '$61,200.00', '61.2%', '▲ +$7,900.00'],
      ['Fresh produce', '$27,400.00', '27.4%', '▼ −$1,200.00'],
      ['Uncategorised', '$7,400.00', '7.4%', '$0.00'],
      ['Other', '$4,000.00', '4.0%', '▲ +$4,000.00'],
    ]);
    // The donut says the same shares, and its own legend and table are not drawn twice.
    expect(screen.getByRole('img', { name: 'Meat & poultry: $61,200.00, 61.2%' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Other: $4,000.00, 4%' })).toBeTruthy();
    expect(within(region('Sales by category')!).queryByText('View as table')).toBeNull();
  });

  it('gives no change, and no Other, from an API that does not send them yet', () => {
    const older = {
      rows: categories.rows.map(({ categoryId, name, salesWithTax, orders }) => ({
        categoryId,
        name,
        salesWithTax,
        orders,
      })),
    };
    page(answer({ topCategories: { status: 'ok', kpis: older } }));
    const rows = table().getAllByRole('row').slice(1).map(cells);
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row[3] === 'Not available')).toBe(true);
  });

  it('says in words that there were no sales, or too few to rank', () => {
    page(answer({ topCategories: { status: 'ok', kpis: { rows: [], other: null } } }));
    expect(
      within(region('Sales by category')!).getByText('No sales in this period yet.'),
    ).toBeTruthy();
    expect(screen.queryByRole('table', { name: 'Sales by category' })).toBeNull();
    cleanup();
    const few = categories.rows.slice(0, 1).map((row) => ({ ...row, orders: 4 }));
    page(answer({ topCategories: { status: 'ok', kpis: { rows: few, other: null } } }));
    expect(within(region('Sales by category')!).getByText('Not enough data yet')).toBeTruthy();
  });

  it('keeps every other card when one section fails, and never shows a zero for it', () => {
    page(answer({ topCategories: { status: 'error' } }));
    expect(within(region('Sales by category')!).getByRole('alert')).toBeTruthy();
    expect(within(card('GMV (incl. GST)')).getByText('$201,735.16')).toBeTruthy();
    cleanup();
    page(answer({ finance: { status: 'error' } }));
    expect(within(card('Refunded')).getByRole('alert')).toBeTruthy();
    expect(card('Refunded').textContent).not.toContain('$0.00');
    expect(within(card('Seller orders paid')).getByText('2,412')).toBeTruthy();
    expect(table().getAllByRole('row').length).toBeGreaterThan(1);
  });

  it('shows an error in each card when the whole read fails', () => {
    page({ kind: 'error' });
    expect(cards()).toHaveLength(4);
    expect(screen.getAllByRole('alert').length).toBeGreaterThanOrEqual(6);
  });

  it('holds the place of every card while the read runs', () => {
    page(new Promise<KpiResult>(() => undefined));
    expect(screen.getByRole('heading', { level: 1, name: 'Sales' })).toBeTruthy();
    for (const label of ['GMV (incl. GST)', 'Refunded', 'Revenue analytics', 'Sales by category']) {
      expect(screen.getAllByText(label).length, label).toBeGreaterThan(0);
    }
  });

  it.each([
    ['only the money key', [MONEY], ['GMV', 'Average', 'Refunded'], ['Sales by category']],
    ['only the order key', [ORDERS], ['Seller orders paid'], []],
    [
      'the money and target keys',
      [MONEY, TARGET],
      ['GMV', 'Average', 'Refunded'],
      ['Monthly target', 'Sales by category'],
    ],
  ] as const)('with %s leaves the other cards out', (_, keys, headline, regions) => {
    page(answerFor(keys), keys);
    const shown = cards();
    expect(shown).toHaveLength(headline.length);
    headline.forEach((label, index) => expect(shown[index]?.startsWith(label), label).toBe(true));
    for (const name of ['Monthly target', 'Sales by category']) {
      expect(region(name) !== null, name).toBe((regions as readonly string[]).includes(name));
    }
    // The chart shows the lines the session may see, in either case.
    expect(region('Revenue analytics')).not.toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('links to the orders and the refunds only with the key of those lists', () => {
    const links = () => document.querySelectorAll('a[href^="/orders"], a[href^="/refunds"]').length;
    page(answerFor([MONEY]), [MONEY]);
    expect(within(card('GMV (incl. GST)')).queryByRole('link')).toBeNull();
    expect(within(card('Refunded')).queryByRole('link')).toBeNull();
    expect(links()).toBe(0);
    cleanup();
    page(answer());
    expect(within(card('GMV (incl. GST)')).queryByRole('link')).not.toBeNull();
    expect(within(card('Refunded')).queryByRole('link')).not.toBeNull();
    expect(links()).toBeGreaterThan(4);
  });

  it('gives the chart the whole row when no target stands beside it', () => {
    const wide = () => region('Revenue analytics')!.parentElement!.className;
    page(answerFor([MONEY]), [MONEY]);
    expect(wide()).toContain('col-span-12');
    cleanup();
    page(answer());
    expect(wide()).toContain('col-span-8');
  });

  it('says so when the API refuses the read after all', () => {
    page(null);
    expect(screen.getByText("You don't have access to these figures.")).toBeTruthy();
    expect(cards()).toHaveLength(0);
  });

  it('keeps the period in its own address, and leads a refused range back to it', () => {
    page({ kind: 'invalid', fields: [{ path: 'from', code: 'after-to' }] }, EVERY, {
      id: 'custom',
      from: '2026-11-20',
      to: '2026-11-01',
    });
    expect(cards()).toHaveLength(0);
    expect(
      screen
        .getAllByRole('link')
        .some((link) => link.getAttribute('href') === '/analytics/sales?period=30d'),
    ).toBe(true);
    cleanup();
    page(answer());
    screen.getByRole('radio', { name: '7 days' }).click();
    expect(router.replace).toHaveBeenCalledWith('/analytics/sales?period=7d', { scroll: false });
  });
});
