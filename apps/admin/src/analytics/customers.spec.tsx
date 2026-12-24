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
} from '../dashboard/kpi-types.ts';
import { AnalyticsFrame } from './analytics-frame.tsx';
import { CustomersCards } from './customers.tsx';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }),
}));

afterEach(cleanup);

const ORDERS = 'ordering.order.view';
const REVIEWS = 'reviews.settings.view';
const EVERY = [ORDERS, REVIEWS];
const CARDS = ['Shopping funnel', 'Abandoned carts', 'Reviews'];

const up = (value: number): KpiDelta => ({ value, direction: 'up', state: 'ok' });
const step = (count: number, rateBp: number | null) => ({
  count,
  rateBp,
  change: up(900),
  rateChange: up(60),
});
const kpis: AdminKpis = {
  generatedAt: '2026-11-23T03:00:00.000Z',
  periodId: '7d',
  period: {
    id: '7d',
    current: { from: '2026-11-17', to: '2026-11-23' },
    previous: { from: '2026-11-10', to: '2026-11-16' },
  },
  shoppingFunnel: {
    status: 'ok',
    kpis: {
      status: 'available',
      viewed: step(21480, null),
      carted: step(4120, 1918),
      checkedOut: step(2210, 5364),
      paid: step(1730, 7828),
      recordedDays: 6,
      periodDays: 7,
    },
  },
  abandonedCarts: {
    status: 'ok',
    kpis: {
      status: 'available',
      carts: 708,
      approximateValue: { amountMinor: '4126000', currency: 'AUD' },
      asOfDay: '2026-11-22',
      change: up(420),
      recordedDays: 6,
      periodDays: 7,
    },
  },
  reviews: {
    status: 'ok',
    period: {
      current: { from: '2026-10-25', to: '2026-11-23' },
      previous: { from: '2026-09-25', to: '2026-10-24' },
    },
    kpis: {
      status: 'available',
      reviews: 148,
      reviewsChange: up(1240),
      averageTimes100: 433,
      averageChangeTimes100: up(12),
      histogram: [5, 7, 14, 34, 88],
      lowStarShareBp: 811,
      lowStarShareChange: { value: -310, direction: 'down', state: 'ok' },
    },
  },
  operations: null,
  finance: null,
  ordersByStatus: null,
  topSellers: null,
  topCategories: null,
  health: null,
};
const answer = (over: Partial<AdminKpis> = {}): KpiResult => ({
  kind: 'ok',
  value: { ...kpis, ...over },
});
/** As the API answers a session: a section without its key is null. */
const answerFor = (keys: readonly string[]): KpiResult =>
  answer({
    ...(keys.includes(ORDERS) ? {} : { shoppingFunnel: null, abandonedCarts: null }),
    ...(keys.includes(REVIEWS) ? {} : { reviews: null }),
  });

const page = (
  source: AdminKpiSource,
  keys: readonly string[] = EVERY,
  selection: KpiSelection = { id: '7d' },
) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <Suspense>
        <AnalyticsFrame
          pageId="customers"
          source={source}
          selection={selection}
          today="2026-11-23"
          zone="Australia/Brisbane"
        >
          <CustomersCards source={source} allowed={allowedOf(keys)} period={selection.id} />
        </AnalyticsFrame>
      </Suspense>
    </NextIntlClientProvider>,
  );

const region = (name: string) => screen.queryByRole('region', { name });
const card = (name: string) => within(screen.getByRole('region', { name }));
const shown = () => CARDS.filter((name) => region(name) !== null);
/** The grid item a card stands in. */
const place = (name: string) =>
  region(name)!.closest('[data-dashboard-grid] > div')!.className.split(' ');

describe('Analytics > Customers', () => {
  it('shows the funnel, the carts and the reviews, under a name that says the section', () => {
    page(answer());
    expect(screen.getByRole('heading', { level: 1, name: 'Customers' })).toBeTruthy();
    expect(region('Analytics / Customers')).not.toBeNull();
    expect(shown()).toEqual(CARDS);
    expect(card('Shopping funnel').getByText('21,480')).toBeTruthy();
    expect(card('Abandoned carts').getByText('708')).toBeTruthy();
    expect(card('Reviews').getByText('4.33')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Export' })).toBeNull();
  });

  it('says on each card what it covers, the reviews and the carts not being the period', () => {
    page(answer());
    expect(card('Shopping funnel').getByText(/17 Nov - 23 Nov/)).toBeTruthy();
    expect(card('Abandoned carts').getByText('Untouched 24h+ as of 22 Nov')).toBeTruthy();
    expect(card('Reviews').getByText('Last 30 days · 25 Oct - 23 Nov')).toBeTruthy();
    // Beside a 7-day period the reviews still compare 30 days with 30 days.
    expect(region('Reviews')!.textContent).not.toContain('previous 7 days');
  });

  it('says what is missing when there is too little data, never a zero', () => {
    page(
      answer({
        shoppingFunnel: {
          status: 'ok',
          kpis: { status: 'not-enough-data', minimum: 20, recordedDays: 1, periodDays: 7 },
        },
        abandonedCarts: {
          status: 'ok',
          kpis: { status: 'not-enough-data', minimum: 5, recordedDays: 1, periodDays: 7 },
        },
        reviews: { status: 'ok', kpis: { status: 'not-enough-data', minimum: 5 } },
      }),
    );
    for (const name of CARDS) {
      expect(card(name).getByText(/Not enough data yet/), name).toBeTruthy();
      expect(card(name).queryByText('0'), name).toBeNull();
    }
  });

  it.each([
    ['shoppingFunnel', 'Shopping funnel'],
    ['abandonedCarts', 'Abandoned carts'],
    ['reviews', 'Reviews'],
  ] as const)('keeps the other cards when %s fails', (section, name) => {
    page(answer({ [section]: { status: 'error' } }));
    expect(card(name).getByRole('alert')).toBeTruthy();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(shown()).toEqual(CARDS);
  });

  it('shows an error in each card when the whole read fails', () => {
    page({ kind: 'error' });
    expect(screen.getAllByRole('alert')).toHaveLength(3);
  });

  it('holds the place of every card while the read runs', () => {
    page(new Promise<KpiResult>(() => undefined));
    expect(shown()).toEqual(CARDS);
  });

  it('puts the carts under the funnel, beside the reviews', () => {
    page(answer());
    expect(place('Shopping funnel')).toContain('lg:col-span-6');
    expect(place('Reviews')).toContain('lg:col-span-6');
    expect(region('Shopping funnel')!.closest('[data-dashboard-grid] > div')).toBe(
      region('Abandoned carts')!.closest('[data-dashboard-grid] > div'),
    );
  });

  it('fills the row with the cards of the one key a session holds', () => {
    page(answerFor([ORDERS]), [ORDERS]);
    expect(shown()).toEqual(['Shopping funnel', 'Abandoned carts']);
    expect(place('Shopping funnel')).toContain('lg:col-span-6');
    expect(place('Abandoned carts')).toContain('lg:col-span-6');
    cleanup();
    page(answerFor([REVIEWS]), [REVIEWS]);
    expect(shown()).toEqual(['Reviews']);
    expect(place('Reviews')).toContain('lg:col-span-12');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says so when the API refuses the read after all, and leads a refused range back', () => {
    page(null);
    expect(screen.getByText("You don't have access to these figures.")).toBeTruthy();
    expect(shown()).toEqual([]);
    cleanup();
    page({ kind: 'invalid', fields: [{ path: 'from', code: 'after-to' }] }, EVERY, {
      id: 'custom',
      from: '2026-11-20',
      to: '2026-11-01',
    });
    expect(shown()).toEqual([]);
    expect(document.querySelector('a[href="/analytics/customers?period=30d"]')).not.toBeNull();
  });
});
