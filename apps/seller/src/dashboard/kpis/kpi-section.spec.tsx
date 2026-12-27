// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import type { Widget } from '../types.ts';
import type { SellerKpiSources } from './load.ts';
import type { NextPayout } from '../../earnings/payout-types.ts';
import type { SellerDashboardSources } from '../types.ts';
import type { KpiTotals, SellerKpis, SellerNetEarnings } from './types.ts';

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => '/',
}));

import type { Selection } from './range.ts';
import { SellerDashboard } from '../dashboard.tsx';

afterEach(cleanup);

const ok = <T,>(value: T): Widget<T> => ({ kind: 'ok', value });
const CAT_A = '0190a000-0000-7000-8000-0000000000a1';
const totals = (over: Partial<KpiTotals> = {}): KpiTotals => ({
  salesInclTax: '220000',
  salesExclTax: '200000',
  orders: 20,
  units: 31,
  averageOrderValue: '11000',
  refundedInclTax: '5500',
  refunds: 1,
  refundRateBps: 250,
  ordersCancelled: 2,
  ordersShipped: 18,
  shippedOnTimeBps: 9444,
  ...over,
});
const kpis: SellerKpis = {
  period: {
    id: '7d',
    current: { from: '2026-11-16', to: '2026-11-22' },
    previous: { from: '2026-11-09', to: '2026-11-15' },
    days: 7,
  },
  timezone: 'Australia/Brisbane',
  currency: 'AUD',
  current: totals(),
  previous: totals({ salesInclTax: '110000', orders: 10 }),
  series: [
    { day: '2026-11-21', salesInclTax: '100000', orders: 9, refundedInclTax: '0' },
    { day: '2026-11-22', salesInclTax: '120000', orders: 11, refundedInclTax: '5500' },
  ],
  previousSeries: [
    { day: '2026-11-14', salesInclTax: '50000', orders: 5, refundedInclTax: '0' },
    { day: '2026-11-15', salesInclTax: '60000', orders: 5, refundedInclTax: '0' },
  ],
  topCategories: [{ categoryId: CAT_A, netSalesInclTax: '150000', orders: 12, units: 20 }],
  refreshedAt: '2026-11-22T01:00:00.000Z',
};

const net = (over: Partial<SellerNetEarnings> = {}): SellerNetEarnings => ({
  range: { from: '2026-11-16', to: '2026-11-22' },
  timezone: 'Australia/Brisbane',
  currency: 'AUD',
  ready: true,
  netEarnings: '180000',
  refreshedAt: '2026-11-22T01:00:00.000Z',
  ...over,
});
const payout = (over: Partial<NextPayout> = {}): NextPayout => ({
  slotAt: '2026-11-27T23:00:00.000Z',
  zone: 'Australia/Brisbane',
  estimatedAmount: { amountMinor: '231000', currency: 'AUD' },
  blockReason: null,
  ...over,
});
const NONE: SellerDashboardSources = {
  tasks: null,
  payout: null,
  sources: null,
  lowStock: null,
  certificates: null,
  health: null,
  getReady: null,
};
const KEYS = ['ordering.seller-order.view', 'commission-payouts.earnings.view'];

const mount = (sources: Partial<SellerKpiSources> = {}, locale = 'en-AU') =>
  render(
    <NextIntlClientProvider locale={locale} messages={messages}>
      <SellerDashboard
        title="Dashboard"
        data={NONE}
        permissionKeys={KEYS}
        selection={{ id: '7d' }}
        today="2026-11-23"
        kpis={{
          refused: false,
          kpis: ok(kpis),
          categories: { categories: [{ id: CAT_A, name: 'Fresh meat', depth: 3 }] },
          netEarnings: ok(net()),
          nextPayout: ok(payout()),
          ...sources,
        }}
      />
    </NextIntlClientProvider>,
  );
const card = (name: string) => {
  const found = document.querySelectorAll('[data-kpi-card]');
  const hit = [...found].find((el) => el.textContent?.includes(name));
  if (hit === undefined) throw new Error(`no card ${name}`);
  return within(hit as HTMLElement);
};

describe('the seller KPI cards', () => {
  it('shows the four headline cards, only Sales highlighted, with the change against the period before', () => {
    mount();
    expect(document.querySelectorAll('[data-kpi-card]')).toHaveLength(4);
    expect(document.querySelectorAll('[data-highlight]')).toHaveLength(1);
    const sales = card('Sales (incl. GST)');
    expect(sales.getByText(/\$2,200\.00/)).toBeTruthy();
    expect(sales.getByText('+100.0%')).toBeTruthy();
    expect(card('Orders paid').getByText('20')).toBeTruthy();
    expect(card('Net earnings').getByText(/\$1,800\.00/)).toBeTruthy();
    const next = card('Next payout');
    expect(next.getByText(/\$2,310\.00/)).toBeTruthy();
    expect(next.getByText(/Scheduled for/)).toBeTruthy();
  });

  it('formats money in its currency with the same marks in every language', () => {
    mount({ netEarnings: ok(net({ currency: 'JPY', netEarnings: '180000' })) }, 'de-DE');
    expect(card('Net earnings').getByText(/180,000/)).toBeTruthy();
    expect(card('Sales (incl. GST)').getByText(/2,200\.00/)).toBeTruthy();
  });

  it('withholds net earnings until a week of ledger records, never as a number', () => {
    mount({ netEarnings: ok(net({ ready: false, netEarnings: null })) });
    const earnings = card('Net earnings');
    expect(earnings.getByText('Shown after a week of earnings records')).toBeTruthy();
    expect(earnings.queryByText(/\$/)).toBeNull();
  });

  it('leaves the earnings cards out without the earnings key', () => {
    mount({ netEarnings: null, nextPayout: null });
    expect(document.querySelectorAll('[data-kpi-card]')).toHaveLength(2);
  });

  it('says why no payout is on its way, or that there is nothing yet', () => {
    mount({ nextPayout: ok(payout({ blockReason: 'account-not-ready', estimatedAmount: null })) });
    expect(card('Next payout').getByText('Payout account not ready')).toBeTruthy();
    cleanup();
    mount({ nextPayout: ok(payout({ estimatedAmount: null })) });
    expect(card('Next payout').getByText('Nothing to pay out yet')).toBeTruthy();
  });

  it('says a failed read in place and never shows a zero for it', () => {
    mount({ kpis: { kind: 'error' as const }, netEarnings: { kind: 'error' as const } });
    for (const name of ['Sales (incl. GST)', 'Orders paid', 'Net earnings']) {
      expect(card(name).getByRole('alert').textContent).toMatch(/could not be loaded/i);
    }
    expect(screen.queryByText('$0.00')).toBeNull();
  });

  it('opens a definition from the question mark', () => {
    mount();
    const button = screen.getByRole('button', { name: 'What is Net earnings?' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(
      screen.getByText(
        /after commission, any GST on that commission, refunds and cashback you fund/,
      ),
    ).toBeTruthy();
  });
});

describe('the seller KPI cards, more', () => {
  it('opens a definition from the question mark of every card', () => {
    mount();
    for (const name of ['Sales (incl. GST)', 'Orders paid', 'Net earnings', 'Next payout']) {
      const button = screen.getByRole('button', { name: `What is ${name}?` });
      expect(button.getAttribute('aria-expanded')).toBe('false');
      fireEvent.click(button);
      expect(button.getAttribute('aria-expanded')).toBe('true');
      const id = button.getAttribute('aria-controls') ?? '';
      expect(document.getElementById(id)?.textContent?.length).toBeGreaterThan(20);
    }
    expect(screen.getByText(/Orders later cancelled are still counted\./)).toBeTruthy();
    expect(screen.getByText(/before refunds/, { selector: 'p' })).toBeTruthy();
  });

  it('drops the commission fragment and shows a clock while net earnings are withheld', () => {
    mount({ netEarnings: ok(net({ ready: false, netEarnings: null })) });
    const earnings = card('Net earnings');
    expect(earnings.getByText('Shown after a week of earnings records')).toBeTruthy();
    expect(earnings.queryByText(/after commission/)).toBeNull();
    expect(document.querySelector('[data-kpi-card] svg')).toBeTruthy();
  });

  it('says why a change has no figure', () => {
    mount({ kpis: ok({ ...kpis, previous: totals({ orders: 3, salesInclTax: '0' }) }) });
    expect(
      screen.getAllByTitle('Too few orders in the previous period to compare.').length,
    ).toBeGreaterThan(0);
  });

  it('says there is nothing to compare, not -100.0%, when the period has no sales', () => {
    mount({ kpis: ok({ ...kpis, current: totals({ orders: 0, salesInclTax: '0' }) }) });
    expect(card('Sales (incl. GST)').getByText('No sales to compare')).toBeTruthy();
    expect(card('Orders paid').getByText('No sales to compare')).toBeTruthy();
    expect(screen.queryByText('-100.0%')).toBeNull();
  });

  it('links a blocked payout to the page that fixes it, else to the earnings page', () => {
    const link = (reason: string) => {
      mount({ nextPayout: ok(payout({ blockReason: reason, estimatedAmount: null })) });
      const href = card('Next payout')
        .getByRole('link', { name: 'Next payout' })
        .getAttribute('href');
      cleanup();
      return href;
    };
    expect(link('account-not-ready')).toBe('/accounting/payout-account');
    expect(link('cooling-off')).toBe('/accounting/payout-account');
    expect(link('second-factor-required')).toBe('/account/security');
    expect(link('below-minimum')).toBe('/earnings');
  });

  it('gives a member with only the earnings key the earnings cards, no sales', () => {
    mount({ kpis: null, categories: null });
    expect(document.querySelectorAll('[data-kpi-card]')).toHaveLength(2);
    expect(screen.queryByRole('region', { name: 'Sales' })).toBeNull();
  });
});

describe('the seller sales chart', () => {
  it('shows the same figures as a table with both periods when asked', () => {
    mount();
    const chart = within(screen.getByRole('region', { name: 'Sales' }));
    fireEvent.click(chart.getByRole('button', { name: 'View as table' }));
    const grid = chart.getByRole('table');
    const header = within(grid)
      .getAllByRole('columnheader')
      .map((th) => th.textContent);
    expect(header).toEqual(['Day', 'This period', 'Previous period']);
    // One row per day of the series, plus the header row.
    expect(within(grid).getAllByRole('row')).toHaveLength(3);
    expect(within(grid).getByText('$1,000.00')).toBeTruthy();
    expect(within(grid).getByText('$500.00')).toBeTruthy();
  });

  it('says only the current period is empty, and only says "or the one before" when both are', () => {
    const zero = (rows: SellerKpis['series']) =>
      rows.map((d) => ({ ...d, orders: 0, salesInclTax: '0' }));
    mount({
      kpis: ok({
        ...kpis,
        current: totals({ orders: 0, salesInclTax: '0' }),
        series: zero(kpis.series),
      }),
    });
    expect(screen.getByText('No paid orders in this period.')).toBeTruthy();
    cleanup();
    mount({
      kpis: ok({ ...kpis, series: zero(kpis.series), previousSeries: zero(kpis.previousSeries) }),
    });
    expect(screen.getByText('No paid orders in this period or the one before.')).toBeTruthy();
  });

  it.each([
    ['today', 'The chart needs two or more days. Choose 7 days or longer.'],
    ['30d', 'The line appears once you have orders on two or more days.'],
  ] as const)('says what a one-day chart needs on %s, never "pick a longer period"', (id, hint) => {
    const one = { ...kpis, series: kpis.series.slice(0, 1), previousSeries: [] };
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <SellerDashboard
          title="Dashboard"
          data={NONE}
          permissionKeys={KEYS}
          selection={{ id }}
          today="2026-11-23"
          kpis={{
            refused: false,
            kpis: ok(one),
            categories: { categories: [] },
            netEarnings: null,
            nextPayout: null,
          }}
        />
      </NextIntlClientProvider>,
    );
    expect(screen.getByText('Not enough data yet', { selector: 'p' })).toBeTruthy();
    expect(screen.getByText(hint)).toBeTruthy();
    expect(screen.queryByText(/Pick a longer period/)).toBeNull();
  });

  it('switches the measure from sales to orders', () => {
    mount();
    const chart = () => screen.getByRole('img', { name: /against the previous period/ });
    expect(chart().getAttribute('aria-label')).toMatch(/^Sales, Last 7 days/);
    fireEvent.click(screen.getByRole('radio', { name: 'Orders' }));
    expect(chart().getAttribute('aria-label')).toMatch(/^Orders, Last 7 days/);
  });

  it('says no data when the periods hold no paid order', () => {
    mount({
      kpis: ok({
        ...kpis,
        current: totals({ orders: 0, salesInclTax: '0' }),
        previous: totals({ orders: 0, salesInclTax: '0' }),
        series: kpis.series.map((d) => ({ ...d, orders: 0, salesInclTax: '0' })),
        previousSeries: kpis.previousSeries.map((d) => ({ ...d, orders: 0, salesInclTax: '0' })),
        topCategories: [],
      }),
    });
    expect(screen.getByText(/No paid orders in this period/)).toBeTruthy();
    expect(screen.getByText('No sales in this period.')).toBeTruthy();
  });

  it('says not enough data, not no data, when there is one day to draw', () => {
    mount({
      kpis: ok({
        ...kpis,
        series: kpis.series.slice(0, 1),
        previousSeries: kpis.previousSeries.slice(0, 1),
      }),
    });
    expect(screen.getByText('Not enough data yet')).toBeTruthy();
    expect(screen.queryByText(/No paid orders in this period/)).toBeNull();
  });

  it('says the Market zone and the update time', () => {
    mount();
    expect(screen.getByText(/Market time \(Australia\/Brisbane\)/)).toBeTruthy();
    expect(screen.getByText(/updated /)).toBeTruthy();
  });
});

describe('the seller top categories', () => {
  it('shows them as a table too, with a definition', () => {
    mount();
    const cats = within(screen.getByRole('region', { name: 'Top categories' }));
    fireEvent.click(cats.getByRole('button', { name: 'View as table' }));
    const list = cats.getByRole('table', { name: 'Top categories as a table' });
    expect(within(list).getByText('Fresh meat')).toBeTruthy();
    expect(within(list).getByText('$1,500.00')).toBeTruthy();
    expect(cats.getByRole('button', { name: 'What is Top categories?' })).toBeTruthy();
  });

  it('says not enough data for a ranking of fewer than five orders', () => {
    mount({ kpis: ok({ ...kpis, current: totals({ orders: 3 }) }) });
    const cats = within(screen.getByRole('region', { name: 'Top categories' }));
    expect(cats.getByText('Not enough data yet')).toBeTruthy();
    expect(cats.queryByRole('button', { name: 'View as table' })).toBeNull();
  });

  it('names categories, and numbers the bars when the category tree failed', async () => {
    mount();
    expect(screen.getByText('Fresh meat')).toBeTruthy();
    cleanup();
    await act(async () => {
      mount({ categories: Promise.resolve(null) });
      await Promise.resolve();
    });
    expect(await screen.findByText('Category 1')).toBeTruthy();
  });
});

describe('the seller dashboard layout', () => {
  const EMPTY_TASKS = ok({
    panel: 'seller',
    generatedAt: '2026-11-22T03:00:00.000Z',
    queues: [{ key: 'reviews.unanswered', level: 'review', status: 'ok', count: 0, overdue: 0 }],
  }) as SellerDashboardSources['tasks'];
  const full = (over: Partial<SellerDashboardSources> = {}) =>
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <SellerDashboard
          title="Dashboard"
          data={{
            ...NONE,
            tasks: EMPTY_TASKS,
            lowStock: ok({ items: [], nextCursor: null }),
            ...over,
          }}
          permissionKeys={KEYS}
          today="2026-11-23"
          kpis={{
            refused: false,
            kpis: ok({
              ...kpis,
              sellerGoal: { status: 'error' },
            }),
            categories: { categories: [] },
            netEarnings: ok(net()),
            nextPayout: ok(payout()),
          }}
        />
      </NextIntlClientProvider>,
    );
  const itemOf = (selector: string): Element => {
    let el = document.querySelector(selector);
    while (el !== null && !el.className.toString().includes('col-span-12')) el = el.parentElement;
    if (el === null) throw new Error(`no item of ${selector}`);
    return el;
  };

  it('has one order in the page: tasks, period, figures, chart, goal, categories, stock', () => {
    full();
    const parts = [
      'h1',
      '#dash-tasks',
      'input[type=radio]',
      '[data-kpi-card]',
      '#dash-kpi-sales',
      '#dash-kpi-goal',
      '#dash-kpi-categories',
      '#dash-low-stock',
    ].map((selector) => document.querySelector(selector)!);
    for (const [index, part] of parts.slice(1).entries()) {
      expect(
        parts[index]!.compareDocumentPosition(part) & Node.DOCUMENT_POSITION_FOLLOWING,
        `${part.id || part.tagName} comes after the one before`,
      ).toBeTruthy();
    }
    // Nothing is moved below the desktop width: an order class always carries `xl:`.
    for (const el of document.querySelectorAll('[data-dashboard-grid] *')) {
      const moved = el.className
        .toString()
        .split(/\s+/)
        .filter((name) => /(^|:)order-/.test(name));
      expect(moved.filter((name) => !name.startsWith('xl:'))).toEqual([]);
    }
  });

  it('puts the tasks beside the chart and the goal under them on a desktop', () => {
    full();
    expect(itemOf('#dash-kpi-sales').className).toContain('xl:col-span-8 xl:order-5');
    expect(itemOf('#dash-tasks').className).toContain('xl:col-span-4 xl:order-6');
    expect(itemOf('#dash-kpi-categories').className).toContain('xl:col-span-4 xl:order-7');
    expect(itemOf('#dash-low-stock').className).toContain('xl:col-span-4 xl:order-7');
    expect(itemOf('#dash-kpi-goal').className).toContain('xl:col-span-4 xl:order-8');
    expect(itemOf('[data-kpi-card]').className).toContain('xl:col-span-3');
  });

  it('gives the categories the width of an absent stock watch', () => {
    full({ lowStock: null });
    expect(itemOf('#dash-kpi-categories').className).toContain('xl:col-span-8');
  });

  it('keeps the period switch busy state on the figures only', () => {
    full();
    const figures = document.querySelector('[data-kpi-card]')!.closest('.contents')!;
    expect(figures.getAttribute('aria-busy')).toBe('false');
    expect(figures.querySelector('#dash-tasks')).toBeNull();
    expect(figures.querySelector('#dash-low-stock')).toBeNull();
  });

  it('offers the four periods and Custom with the chosen one checked', () => {
    mount();
    const group = screen.getByRole('group', { name: 'Period' });
    expect(within(group).getAllByRole('radio')).toHaveLength(5);
    expect(within(group).getByRole('radio', { name: '7 days' })).toHaveProperty('checked', true);
  });
});

describe('a custom range', () => {
  const mountRange = (
    selection: Selection,
    sources: Partial<SellerKpiSources>,
    keys: readonly string[] = KEYS,
  ) =>
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <SellerDashboard
          title="Dashboard"
          data={NONE}
          permissionKeys={keys}
          selection={selection}
          today="2026-11-23"
          kpis={{
            refused: false,
            kpis: ok({
              ...kpis,
              period: { ...kpis.period, id: 'custom' },
            }),
            categories: { categories: [] },
            netEarnings: null,
            nextPayout: ok(payout()),
            ...sources,
          }}
        />
      </NextIntlClientProvider>,
    );

  it('says "Custom range" and compares with the days just before', () => {
    mountRange({ id: 'custom', from: '2026-09-01', to: '2026-11-23' }, {});
    expect(card('Sales').getAllByText(/vs the days just before/).length).toBeGreaterThan(0);
    expect(card('Sales').getByText(/Custom range/)).toBeTruthy();
  });

  it('shows the net earnings card for the range', () => {
    mountRange(
      { id: 'custom', from: '2026-09-01', to: '2026-11-23' },
      { netEarnings: ok(net({ range: { from: '2026-09-01', to: '2026-11-23' } })) },
    );
    expect(document.querySelectorAll('[data-kpi-card]')).toHaveLength(4);
    expect(card('Net earnings').getByText(/Custom range/)).toBeTruthy();
  });

  it('shows the net earnings card in its error state when that read fails, never a vanished card', () => {
    mountRange(
      { id: 'custom', from: '2026-09-01', to: '2026-11-23' },
      { netEarnings: { kind: 'error' } },
    );
    expect(document.querySelectorAll('[data-kpi-card]')).toHaveLength(4);
    expect(card('Net earnings').getByRole('alert').textContent).toBe(messages.dashboard.error.card);
  });

  it('shows one line with the way out, and no figures, when the range is refused', () => {
    mountRange(
      { id: 'custom', from: '2024-01-01', to: '2026-11-23' },
      { refused: true, kpis: null, categories: null, netEarnings: null },
    );
    expect(screen.getByText('Choose a valid range to see figures, or').textContent).toContain(
      'go back to 30 days',
    );
    expect(screen.getByRole('link', { name: 'go back to 30 days' }).getAttribute('href')).toBe(
      '/?period=30d',
    );
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert').textContent).toBe('Start no earlier than 24 Oct 2025.');
    expect(document.querySelectorAll('[data-kpi-card]').length).toBe(1);
  });
});
