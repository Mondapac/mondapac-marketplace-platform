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
const POPUPS = 'storefront.popup.read';
const EVERY = [ORDERS, REVIEWS, POPUPS];
const SIGN_UPS = 'Guest sign-up form';
const CARDS = ['Shopping funnel', 'Abandoned carts', 'Reviews', SIGN_UPS];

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
  guestSignUps: {
    status: 'ok',
    kpis: {
      status: 'available',
      from: '2026-07-27',
      to: '2026-10-18',
      withForm: {
        guests: 12000,
        accounts: 312,
        accountRateBp: 260,
        ordered: 40,
        orderRateBp: 1282,
      },
      withoutForm: {
        guests: 11900,
        accounts: 238,
        accountRateBp: 200,
        ordered: null,
        orderRateBp: null,
      },
      enoughGuests: true,
      minimumGuests: 10000,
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
    ...(keys.includes(ORDERS) && keys.includes(POPUPS) ? {} : { guestSignUps: null }),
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
  it('shows the funnel, the carts, the reviews and the sign-up form, under a name that says the section', () => {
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
    for (const name of CARDS.slice(0, 3)) {
      expect(card(name).getByText(/Not enough data yet/), name).toBeTruthy();
      expect(card(name).queryByText('0'), name).toBeNull();
    }
  });

  it.each([
    ['shoppingFunnel', 'Shopping funnel'],
    ['abandonedCarts', 'Abandoned carts'],
    ['reviews', 'Reviews'],
    ['guestSignUps', SIGN_UPS],
  ] as const)('keeps the other cards when %s fails', (section, name) => {
    page(answer({ [section]: { status: 'error' } }));
    expect(card(name).getByRole('alert')).toBeTruthy();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(shown()).toEqual(CARDS);
  });

  it('shows an error in each card when the whole read fails', () => {
    page({ kind: 'error' });
    expect(screen.getAllByRole('alert')).toHaveLength(4);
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

  describe('the guest sign-up form (guest sign-up PR 3.1b)', () => {
    const row = (name: string) =>
      within(card(SIGN_UPS).getByRole('row', { name: new RegExp(`^${name}`, 'u') }))
        .getAllByRole('cell')
        .map((cell) => cell.textContent);
    const signUps = (over: object) => {
      const { guestSignUps } = kpis;
      if (guestSignUps?.status !== 'ok') throw new Error('no figures');
      return answer({
        guestSignUps: { status: 'ok', kpis: { ...guestSignUps.kpis, ...over } },
      });
    };

    it('sets the two groups side by side, over its own weeks, and hides a small one', () => {
      page(answer());
      expect(card(SIGN_UPS).getByText(/27 July? - 18 Oct/)).toBeTruthy();
      expect(row('May see the form')).toEqual([
        '12,000',
        '3122.6% of guests',
        '4012.8% of accounts',
      ]);
      expect(row('Never sees the form')).toEqual(['11,900', '2382% of guests', 'Hidden']);
      expect(
        card(SIGN_UPS)
          .getByRole('link', { name: /Popups/ })
          .getAttribute('href'),
      ).toBe('/content/popups');
      expect(place(SIGN_UPS)).toContain('lg:col-span-12');
    });

    it('names no winner: only whether the groups are big enough to compare', () => {
      page(answer());
      expect(card(SIGN_UPS).getByText(/^Both groups have enough guests/u)).toBeTruthy();
      expect(region(SIGN_UPS)!.textContent).not.toMatch(/winner|better|worse|\+/iu);
      cleanup();
      page(signUps({ enoughGuests: false }));
      expect(card(SIGN_UPS).getByText(/^Not clear yet.*about 10,000 guests/u)).toBeTruthy();
    });

    it('says when there are no results, without a zero', () => {
      page(signUps({ status: 'no-data', withForm: undefined, withoutForm: undefined }));
      expect(card(SIGN_UPS).getByText('No results yet')).toBeTruthy();
      expect(card(SIGN_UPS).queryByRole('table')).toBeNull();
    });

    it.each([[ORDERS], [POPUPS]])('is left out with %s alone', (key) => {
      page(answerFor([key]), [key]);
      expect(region(SIGN_UPS)).toBeNull();
    });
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
