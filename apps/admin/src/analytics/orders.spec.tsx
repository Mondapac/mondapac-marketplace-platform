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
  type OperationsKpis,
  type OperationsValues,
} from '../dashboard/kpi-types.ts';
import { AnalyticsFrame } from './analytics-frame.tsx';
import { OrdersCards } from './orders.tsx';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }) }));
afterEach(cleanup);

const ORDERS = 'ordering.order.view';
const up: KpiDelta = { value: 80, direction: 'up', state: 'ok' };
const down: KpiDelta = { value: -30, direction: 'down', state: 'ok' };

const now: OperationsValues = {
  ordersPaid: 2412,
  ordersCancelled: 61,
  cancelRateBp: 253,
  ordersShipped: 2200,
  onTimeRateBp: 9420,
  ordersDelivered: 1840,
  refunds: 47,
};
const before: OperationsValues = { ...now, ordersPaid: 2000, refunds: 42 };
const operations = (over: Partial<OperationsKpis> = {}): AdminKpis['operations'] => ({
  status: 'ok',
  refreshedAt: '2026-11-23T02:56:00.000Z',
  kpis: {
    sellersWithOrders: 212,
    current: now,
    previous: before,
    deltas: {
      ordersPaid: up,
      ordersCancelled: up,
      cancelRateBp: down,
      ordersShipped: up,
      onTimeRateBp: up,
      ordersDelivered: up,
      // The change of the count, not of the rate the card shows.
      refunds: up,
    },
    series: [],
    previousSeries: [],
    ...over,
  },
});
const kpis: AdminKpis = {
  generatedAt: '2026-11-23T03:00:00.000Z',
  periodId: '30d',
  period: {
    id: '30d',
    current: { from: '2026-10-25', to: '2026-11-23' },
    previous: { from: '2026-09-25', to: '2026-10-24' },
  },
  operations: operations(),
  ordersByStatus: {
    status: 'ok',
    kpis: {
      paid: 2412,
      toShip: 145,
      shipped: 314,
      delivered: 1847,
      cancelled: 60,
      refunded: 46,
      cancelledRateBp: 249,
      refundedRateBp: 191,
      sameDayShare: { status: 'available', sameDay: 748, paid: 2412, rateBp: 3100 },
    },
  },
  ordersByState: {
    status: 'ok',
    kpis: {
      status: 'available',
      paid: 2412,
      states: [{ state: 'NSW', orders: 2412, shareBp: 10000 }],
      other: null,
      unknown: null,
    },
  },
  finance: null,
  topSellers: null,
  topCategories: null,
  health: null,
};
const answer = (over: Partial<AdminKpis> = {}): KpiResult => ({
  kind: 'ok',
  value: { ...kpis, ...over },
});

const page = (source: AdminKpiSource, selection: KpiSelection = { id: '30d' }) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <Suspense>
        <AnalyticsFrame
          pageId="orders"
          source={source}
          selection={selection}
          today="2026-11-23"
          zone="Australia/Brisbane"
        >
          <OrdersCards source={source} allowed={allowedOf([ORDERS])} period={selection.id} />
        </AnalyticsFrame>
      </Suspense>
    </NextIntlClientProvider>,
  );
const cards = () => [...document.querySelectorAll<HTMLElement>('[data-kpi-card]')];
const card = (label: string) => {
  const found = cards().find((node) => node.textContent?.startsWith(label));
  if (found === undefined) throw new Error(`no card ${label}`);
  return within(found);
};
const region = (name: string) => screen.queryByRole('region', { name });

describe('Analytics > Orders', () => {
  it('shows its six cards in order, with only the orders key', () => {
    page(answer());
    expect(region('Analytics / Orders')).not.toBeNull();
    expect(cards().map((node) => node.querySelector('a, span span')?.textContent)).toEqual([
      'Seller orders paid',
      'Shipped on time',
      'Cancelled',
      'Refunded',
    ]);
    expect(region('Orders by status')).not.toBeNull();
    expect(region('Orders by state')).not.toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Export' })).toBeNull();
  });

  it('gives each rate, what it is made of, and its change in points', () => {
    page(answer());
    const onTime = card('Shipped on time');
    expect(onTime.getByText('94.2%')).toBeTruthy();
    expect(onTime.getByText('2,200 shipped')).toBeTruthy();
    expect(onTime.getByText('+0.8 pts')).toBeTruthy();
    expect(onTime.getByText(/^better, /)).toBeTruthy();
    const cancelled = card('Cancelled');
    expect(cancelled.getByText('2.5%')).toBeTruthy();
    expect(cancelled.getByText('61 cancelled · 2,412 paid')).toBeTruthy();
    expect(cancelled.getByText('−0.3 pts')).toBeTruthy();
    expect(cancelled.getByText(/^better, /)).toBeTruthy();
    // 47 of 2,412 is 1.95%; 42 of 2,000 was 2.1%. The count rose, the rate fell: better.
    const refunded = card('Refunded');
    expect(refunded.getByText('2%')).toBeTruthy();
    expect(refunded.getByText('47 refunds · 2,412 paid')).toBeTruthy();
    expect(refunded.getByText('−0.2 pts')).toBeTruthy();
    expect(refunded.getByText(/^better, /)).toBeTruthy();
  });

  it('says a rise in refunds is worse, and compares with too few orders not at all', () => {
    page(answer({ operations: operations({ previous: { ...before, refunds: 10 } }) }));
    expect(card('Refunded').getByText(/^worse, /)).toBeTruthy();
    cleanup();
    page(answer({ operations: operations({ previous: { ...before, ordersPaid: 4 } }) }));
    expect(card('Refunded').getByText('n/a')).toBeTruthy();
  });

  it('opens the cancelled orders of the same days, and the refunds', () => {
    page(answer());
    expect(card('Cancelled').getByRole('link').getAttribute('href')).toBe(
      '/orders?status=cancelled&from=2026-10-25&to=2026-11-23',
    );
    expect(card('Refunded').getByRole('link').getAttribute('href')).toBe('/refunds');
  });

  it('says why there is no rate on too few orders, and keeps the counts', () => {
    const current = {
      ...now,
      ordersPaid: 4,
      ordersCancelled: 1,
      cancelRateBp: 2500,
      refunds: 1,
      ordersShipped: 0,
      onTimeRateBp: null,
    };
    page(
      answer({
        operations: operations({ current }),
        ordersByState: { status: 'ok', kpis: { status: 'not-enough-data', paid: 4, minimum: 5 } },
      }),
    );
    expect(
      card('Shipped on time').getByText('No orders were shipped in this period.'),
    ).toBeTruthy();
    expect(card('Cancelled').getByText('Shown once 5 or more orders were paid.')).toBeTruthy();
    expect(card('Cancelled').getByText('1 cancelled · 4 paid')).toBeTruthy();
    expect(card('Refunded').getByText('1 refund · 4 paid')).toBeTruthy();
    expect(document.body.textContent).not.toContain('25%');
  });

  it('keeps every other card when one section fails, and never shows a zero for it', () => {
    page(answer({ operations: { status: 'error' } }));
    for (const label of ['Seller orders paid', 'Shipped on time', 'Cancelled', 'Refunded']) {
      expect(card(label).getByRole('alert'), label).toBeTruthy();
    }
    expect(within(region('Orders by state')!).getByText('NSW')).toBeTruthy();
    cleanup();
    page(answer({ ordersByState: { status: 'error' } }));
    expect(within(region('Orders by state')!).getByRole('alert')).toBeTruthy();
    expect(card('Cancelled').getByText('2.5%')).toBeTruthy();
  });

  it('shows an error in each card when the whole read fails', () => {
    page({ kind: 'error' });
    expect(screen.getAllByRole('alert')).toHaveLength(6);
  });

  it('holds the place of every card while the read runs', () => {
    page(new Promise<KpiResult>(() => undefined));
    for (const label of ['Shipped on time', 'Cancelled', 'Refunded', 'Orders by state']) {
      expect(screen.getAllByText(label).length, label).toBeGreaterThan(0);
    }
  });

  it('shows no card for a refused read or a refused range', () => {
    page(null);
    expect(screen.getByText("You don't have access to these figures.")).toBeTruthy();
    expect(cards()).toHaveLength(0);
    cleanup();
    page(
      { kind: 'invalid', fields: [{ path: 'from', code: 'after-to' }] },
      { id: 'custom', from: '2026-11-20', to: '2026-11-01' },
    );
    expect(cards()).toHaveLength(0);
    expect(
      screen
        .getAllByRole('link')
        .some((link) => link.getAttribute('href') === '/analytics/orders?period=30d'),
    ).toBe(true);
  });
});
