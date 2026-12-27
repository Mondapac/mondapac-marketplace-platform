// @vitest-environment jsdom
import { GENERAL_TERMS } from '../../../test/payout-terms-sample.ts';
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it } from 'vitest';
import messages from '../../../messages/en.json';
import type { SellerHealthRead } from '../health-types.ts';
import type { SellerProgress } from '../progress-types.ts';
import { goToLinksOf, OverviewTab } from './overview-tab.tsx';
import type { OverviewData } from './overview-types.ts';

const SELLER = '0190a000-0000-7000-8000-0000000000a1';
const health: SellerHealthRead = {
  sellerId: SELLER,
  current: {
    day: '2026-11-10',
    kind: 'scored',
    band: 'at-risk',
    score: 58,
    lowestMetric: 'late-ready',
    formulaVersion: '1',
    computedAt: '2026-11-11T02:00:00Z',
    orders: 40,
    metrics: [
      { metric: 'late-ready', kind: 'scored', band: 'at-risk', score: 58 },
      { metric: 'customer-rating', kind: 'scored', band: 'healthy', score: 90 },
      { metric: 'reports', kind: 'no-data' },
      { metric: 'unknown-metric', kind: 'no-data' },
    ],
  },
  trend: [
    { day: '2026-11-09', kind: 'scored', score: 70 },
    { day: '2026-11-10', kind: 'scored', score: 58 },
  ],
};
const progress: SellerProgress = {
  sellerId: SELLER,
  status: 'approved',
  storeName: 'Cedar Lane Halal Meats',
  slug: 'cedar-lane',
  origin: 'self',
  owner: { displayName: 'Sara K.', email: 's***@g***.com' },
  serviceAreaCode: 'bne',
  serviceAreaName: 'Greater Brisbane',
  outsideServiceArea: false,
  timezone: 'Australia/Brisbane',
  missing: [],
  steps: [],
  submitted: true,
  createdAt: '2026-11-28T00:00:00Z',
  lastChangedAt: '2026-12-01T00:00:00Z',
};
const quiet: SellerProgress = { ...progress, submitted: false };
const full: OverviewData = {
  health,
  money: { currency: 'AUD', sales: '1842000', commission: '147400' },
  terms: {
    sellerId: SELLER,
    now: '2026-12-27T02:00:00Z',
    currency: 'AUD',
    timeZone: 'Australia/Brisbane',
    settings: GENERAL_TERMS.map((term) =>
      term.setting === 'payout-days' ? { ...term, own: 0b1001 } : term,
    ),
    versions: [],
  },
  activeHolds: 1,
  rate: { sellerId: SELLER, rateBps: 800, source: 'seller', marketRateBps: 1000 },
  rating: {
    sellerId: SELLER,
    count: 31,
    minimumCount: 10,
    meetsMinimum: true,
    averageTimes100: 460,
  },
  ordersTotal: 128,
  plan: 'basic',
  trusted: true,
  aiOn: false,
  blogOn: true,
};
const empty: OverviewData = {
  health: null,
  money: null,
  terms: null,
  activeHolds: null,
  rate: null,
  rating: null,
  ordersTotal: null,
  plan: null,
  trusted: null,
  aiOn: null,
  blogOn: null,
};
const mount = (data: OverviewData, keys: string[], p: SellerProgress | null = progress) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <OverviewTab
        sellerId={SELLER}
        access="approved"
        progress={p}
        data={data}
        keys={keys}
        storeUrl="https://shop.example.test/s/cedar-lane"
      />
    </NextIntlClientProvider>,
  );
afterEach(cleanup);

describe('OverviewTab', () => {
  it('shows attention rows with their buttons, the health panel and the money tiles', () => {
    mount(full, ['sellers.seller.view', 'ordering.order.view']);
    const attention = screen
      .getByRole('heading', { name: 'Needs attention · 3' })
      .closest('section')!;
    expect(within(attention).getByText('Business details waiting for a decision')).toBeTruthy();
    expect(within(attention).getByText('1 payout hold is open')).toBeTruthy();
    expect(within(attention).getByRole('link', { name: 'Review' }).getAttribute('href')).toBe(
      `/sellers/${SELLER}?tab=business`,
    );
    expect(screen.getByText('At risk')).toBeTruthy();
    expect(screen.getByText('Reports')).toBeTruthy();
    expect(screen.queryByText('unknown-metric')).toBeNull();
    expect(screen.getByText('$18,420.00')).toBeTruthy();
    expect(screen.getByText('$1,474.00')).toBeTruthy();
    expect(screen.getByText('Mon, Thu')).toBeTruthy();
  });

  it('shows the owner only masked, with area, rate and chips', () => {
    mount(full, []);
    expect(screen.getByText('s***@g***.com')).toBeTruthy();
    expect(screen.queryByText(/@gmail/)).toBeNull();
    expect(screen.getByText('Greater Brisbane')).toBeTruthy();
    expect(screen.getByText('8% (default 10%)')).toBeTruthy();
    expect(screen.getByText('Trusted offers')).toBeTruthy();
    expect(screen.getByText('AI off')).toBeTruthy();
    expect(screen.getByText('4.6 ★')).toBeTruthy();
  });

  it('hides the health panel and the money tiles from a role that cannot read them', () => {
    mount({ ...empty, plan: 'basic' }, [], quiet);
    expect(screen.queryByText('Seller health')).toBeNull();
    expect(screen.queryByText('Sales to date')).toBeNull();
    // A role that could not read health or holds is not told that nothing needs attention.
    expect(screen.queryByText('Nothing needs attention.')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Needs attention' })).toBeNull();
  });

  it('says nothing needs attention only when every check was read and found nothing', () => {
    mount(
      {
        ...full,
        activeHolds: 0,
        health: { ...health, current: { ...health.current!, band: 'healthy', score: 90 } },
      },
      ['sellers.seller.view'],
      quiet,
    );
    expect(screen.getByText('Nothing needs attention.')).toBeTruthy();
  });

  it('says one panel is not available when its read failed, and keeps the rest', () => {
    mount({ ...empty, plan: 'basic' }, ['sellers.seller.view'], quiet);
    expect(screen.getByRole('heading', { name: 'Seller health' })).toBeTruthy();
    expect(screen.getByText('Not available right now.')).toBeTruthy();
    expect(screen.getByText('Cedar Lane Halal Meats')).toBeTruthy();
  });

  it('tells a role with nothing to see so', () => {
    mount(empty, [], null);
    expect(screen.getByText('Nothing to show here yet')).toBeTruthy();
  });

  it('shows "New" and no number for a new seller', () => {
    const fresh: SellerHealthRead = {
      sellerId: SELLER,
      trend: [],
      current: { ...health.current!, kind: 'new', band: null, score: null, metrics: [] },
    };
    mount({ ...full, health: fresh }, ['sellers.seller.view'], quiet);
    expect(screen.getByText('New seller')).toBeTruthy();
  });
});

describe('goToLinksOf', () => {
  it('offers only the lists the role may open, with the order count on Orders', () => {
    const links = goToLinksOf(SELLER, ['ordering.order.view', 'customers.customers.view'], 128);
    expect(links.map((l) => l.id)).toEqual([
      'orders',
      'customers',
      'refunds',
      'invoices',
      'shipments',
      'delivery-costs',
    ]);
    expect(links[0]).toEqual({ id: 'orders', href: `/orders?sellerId=${SELLER}`, count: 128 });
    expect(goToLinksOf(SELLER, [], null)).toEqual([]);
  });
});
