import { AppShell, NavBadgeProvider, Sidebar, Topbar, visibleNavItems } from '@mondapac/ui';
import { NextIntlClientProvider, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { AnalyticsFrame } from '../../src/analytics/analytics-frame.tsx';
import { CERTIFICATES_PERMISSION, CatalogueCards } from '../../src/analytics/catalogue.tsx';
import { CostsToCheckNote } from '../../src/analytics/costs-to-check.tsx';
import { CustomersCards } from '../../src/analytics/customers.tsx';
import { FinanceCards } from '../../src/analytics/finance.tsx';
import { marketingAnswer } from '../../src/analytics/marketing.fixture.ts';
import { MarketingCards } from '../../src/analytics/marketing.tsx';
import { OrdersCards } from '../../src/analytics/orders.tsx';
import type { AnalyticsPageId } from '../../src/analytics/pages.ts';
import { SalesCards } from '../../src/analytics/sales.tsx';
import { SellersCards, type SellerCountsSource } from '../../src/analytics/sellers.tsx';
import { EMPTY_REPORT, REPORT } from '../../src/sales/delivery-costs/report/report.fixture.ts';
import type { ReportSource } from '../../src/sales/delivery-costs/report/report-types.ts';
import {
  OWN_FIGURES,
  REFUND_FIGURES,
  NOT_CLAIMED_FIGURES,
  WAITING_FIGURES,
  SELLER_TOTALS,
  TAX_REPORT,
} from '../../src/analytics/tax/fixture.ts';
import { TaxSkeleton, TaxView } from '../../src/analytics/tax/tax-view.tsx';
import type { TaxReport } from '../../src/analytics/tax/types.ts';
import { ReportView } from '../../src/sales/delivery-costs/report/report-view.tsx';
import { addedCards } from '../../src/dashboard/added-types.ts';
import {
  comingFor,
  DASHBOARD_AHEAD,
  DASHBOARD_NOW,
  DASHBOARD_NOW_EARLY,
} from '../../src/dashboard/added.fixture.ts';
import { AdminDashboard } from '../../src/dashboard/dashboard.tsx';
import { allowedOf, netRevenueSections } from '../../src/dashboard/kpi-types.ts';
import { adminNav } from '../../src/nav.ts';
import { validateRange, type KpiSelection } from '../../src/dashboard/kpi-range.ts';
import type {
  AdminKpis,
  KpiDelta,
  KpiResult,
  KpiSection,
  NetRevenueKpis,
  DeliveryCostsKpis,
  MarketTargetKpis,
  SameDayShare,
  SellerSignUpsKpis,
} from '../../src/dashboard/kpi-types.ts';
import { HIGHLIGHTS, THIN_HIGHLIGHTS } from '../../src/dashboard/highlights.fixture.ts';
import {
  COMMISSION,
  COMPLETE,
  NET,
  okSection,
  withheldNet,
} from '../../src/dashboard/net-revenue.fixture.ts';
import { dashboardSections } from '../../src/dashboard/sections.ts';
import { mayHaveWorkQueue, type WorkQueueAnswer } from '../../src/work-queue/queues.ts';

const scenario = new URLSearchParams(window.location.search).get('s') ?? 'full';
const selection: KpiSelection =
  scenario === 'custom'
    ? { id: 'custom', from: '2026-09-01', to: '2026-11-23' }
    : scenario === 'custom-bad'
      ? { id: 'custom', from: '2024-01-01', to: '2026-11-23' }
      : { id: '30d' };
const NOW = '2026-11-23T03:00:00.000Z';
const ago = (h: number) => new Date(Date.parse(NOW) - h * 3_600_000).toISOString();
const ID = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const aud = (n: number) => ({ amountMinor: String(n), currency: 'AUD' });
const day = (offset: number) =>
  new Date(Date.UTC(2026, 10, 23 - offset)).toISOString().slice(0, 10);
const ok = { value: 1240, direction: 'up' as const, state: 'ok' as const };
const down = { value: -310, direction: 'down' as const, state: 'ok' as const };

const money = (days: number, base: number, shift: number) =>
  Array.from({ length: days }, (_, i) => {
    const wave = 1 + 0.25 * Math.sin((i + shift) / 2.2) + (i / days) * 0.2;
    const gmv = Math.round(base * wave);
    return {
      day: day(days - 1 - i),
      gmvWithTax: String(gmv),
      gmvWithoutTax: String(Math.round(gmv / 1.1)),
      refundedWithTax: String(Math.round(gmv * 0.02)),
    };
  });
const counts = (days: number, base: number, shift: number) =>
  Array.from({ length: days }, (_, i) => ({
    day: day(days - 1 - i),
    ordersPaid: Math.max(1, Math.round(base * (1 + 0.25 * Math.sin((i + shift) / 2.2)))),
    ordersCancelled: 1,
    refunds: 1,
  }));
// A custom range shows as many days as its inputs say (1 Sep to 23 Nov is 84 days).
const N = scenario === 'custom' ? 84 : 30;
const cur = money(N, 610000, 0);
const prev = money(N, 560000, 3);
const gmvTotal = cur.reduce((n, r) => n + Number(r.gmvWithTax), 0);
const values = (gmv: number) => ({
  gmvWithTax: aud(gmv),
  gmvWithoutTax: aud(Math.round(gmv / 1.1)),
  refundedWithTax: aud(Math.round(gmv * 0.025)),
  refundRateBp: 250,
  netSalesWithTax: aud(Math.round(gmv * 0.975)),
  averageOrderWithTax: aud(7640),
});
const ops = (orders: number) => ({
  ordersPaid: orders,
  ordersCancelled: 60,
  cancelRateBp: 250,
  ordersShipped: 2200,
  onTimeRateBp: 9420,
  ordersDelivered: 1840,
  refunds: 47,
});
const finance = (kind: string) => ({
  status: 'ok' as const,
  refreshedAt: ago(0.07),
  kpis: {
    currency: 'AUD',
    current: values(gmvTotal),
    previous: values(Math.round(gmvTotal * 0.89)),
    deltas: {
      gmvWithTax: ok,
      gmvWithoutTax: ok,
      refundedWithTax: down,
      refundRateBp: down,
      netSalesWithTax: ok,
      averageOrderWithTax: ok,
    },
    series: kind === 'sparse' ? cur.slice(-1) : cur,
    previousSeries: kind === 'sparse' ? prev.slice(-1) : prev,
  },
});
const operations = {
  status: 'ok' as const,
  refreshedAt: ago(0.07),
  kpis: {
    sellersWithOrders: 212,
    current: ops(2412),
    previous: ops(2230),
    deltas: {
      ordersPaid: ok,
      ordersCancelled: ok,
      cancelRateBp: { value: -30, direction: 'down' as const, state: 'ok' as const },
      ordersShipped: ok,
      onTimeRateBp: { value: 80, direction: 'up' as const, state: 'ok' as const },
      ordersDelivered: ok,
      refunds: down,
    },
    series: counts(N, 80, 0),
    previousSeries: counts(N, 74, 3),
  },
};
const sellerRows = [
  ['Al-Noor Butchery', 1842000, 311, 9700, 60],
  ['Tehran Grocer', 1290500, 244, 9300, 110],
  ['Saffron House', 988000, 187, 9500, 40],
  ['Bosphorus Bakery', 721500, 402, 8800, 150],
  ['Medina Fresh', 653000, 129, 9600, 30],
] as const;
const topSellers = {
  status: 'ok' as const,
  kpis: {
    rows: sellerRows.map(([name, gmv, orders, onTime, refund], i) => ({
      sellerId: ID(0x50 + i),
      storeName: name,
      gmvWithTax: aud(gmv),
      ordersPaid: orders,
      onTimeRateBp: onTime,
      refundRateBp: refund,
    })),
  },
};
const cats = [
  ['Meat & poultry', 6120000, 700],
  ['Pantry & spices', 3890000, 520],
  ['Fresh produce', 2740000, 410],
  ['Bakery & sweets', 2180000, 330],
  ['Dairy & frozen', 1610000, 280],
] as const;
/** What each category sold less in the period before. */
const catChange = [790000, 410000, -120000, 230000, 90000];
const otherSales = gmvTotal - cats.reduce((sum, [, sales]) => sum + sales, 0);
const topCategories = {
  status: 'ok' as const,
  kpis: {
    rows: cats.map(([name, sales, orders], i) => ({
      categoryId: ID(0x60 + i),
      name,
      salesWithTax: aud(sales),
      previousSalesWithTax: aud(sales - catChange[i]!),
      orders,
    })),
    // The rest of GMV, so the categories add up to the card above them.
    other: { salesWithTax: aud(otherSales), previousSalesWithTax: aud(otherSales - 15000) },
  },
};
const status = (paid: number, same: SameDayShare) => ({
  status: 'ok' as const,
  kpis: {
    paid,
    toShip: Math.round(paid * 0.06),
    shipped: Math.round(paid * 0.13),
    delivered: Math.round(paid * 0.76),
    cancelled: Math.round(paid * 0.025),
    refunded: Math.round(paid * 0.019),
    cancelledRateBp: 250,
    refundedRateBp: 190,
    sameDayShare: same,
  },
});
const health = {
  uncertifiedListings: { status: 'ok' as const, count: 2 },
  sellersAtRisk: { status: 'ok' as const, count: 0 },
  listings: { status: 'ok' as const, active: 8412, outOfStock: 260, outOfStockRateBp: 310 },
  certificatesExpiring: { status: 'ok' as const, count: 6, withinDays: 30 },
  payoutsOnHold: {
    status: 'ok' as const,
    count: 4,
    amount: { status: 'not-available' as const, reason: 'not-recorded' as const },
  },
  disputeRate: { status: 'ok' as const, disputes: 7, paidSellerOrders: 2412, rateBp: 29 },
};
// Dashboards v2, phase 2 sections (the cards PR).
const fstep = (
  count: number | null,
  rateBp: number | null,
  change: KpiDelta = ok,
  rateChange: KpiDelta = ok,
) => ({
  count,
  rateBp,
  change,
  rateChange,
});
const targetKpis: MarketTargetKpis = {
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
  refreshedAt: ago(0.1),
};
const phase2: Partial<AdminKpis> = {
  marketTarget: { status: 'ok', kpis: targetKpis },
  shoppingFunnel: {
    status: 'ok',
    kpis: {
      status: 'available',
      viewed: fstep(21480, null, { value: 900, direction: 'up', state: 'ok' }),
      carted: fstep(4120, 1918, ok, { value: 60, direction: 'up', state: 'ok' }),
      checkedOut: fstep(2210, 5364, ok, { value: -120, direction: 'down', state: 'ok' }),
      paid: fstep(1730, 7828, ok, { value: 40, direction: 'up', state: 'ok' }),
      recordedDays: 29,
      periodDays: 30,
    },
  },
  abandonedCarts: {
    status: 'ok',
    kpis: {
      status: 'available',
      carts: 708,
      approximateValue: aud(4126000),
      asOfDay: day(1),
      change: { value: 420, direction: 'up', state: 'ok' },
      recordedDays: 29,
      periodDays: 30,
    },
  },
  zeroResultSearches: {
    status: 'ok',
    kpis: {
      status: 'available',
      queries: [
        ['barberry', 688, 120, 12],
        ['sangak bread', 512, 98, 9],
        ['sumac', 398, 61, 7],
        ['halal gelatin gummies', 220, 44, 4],
        ['<img src=x onerror=alert(1)>', 41, 22, 2],
        ['fresh dates medjool', 37, 20, 2],
      ].map(([query, searches, searcherDays, days]) => ({
        query: query as string,
        searches: searches as number,
        searcherDays: searcherDays as number,
        days: days as number,
      })),
      recordedDays: 29,
      periodDays: 30,
    },
  },
  ordersByState: {
    status: 'ok',
    kpis: {
      status: 'available',
      paid: 2412,
      states: [
        { state: 'NSW', orders: 1012, shareBp: 4196 },
        { state: 'VIC', orders: 698, shareBp: 2894 },
        { state: 'QLD', orders: 338, shareBp: 1401 },
        { state: 'WA', orders: 193, shareBp: 800 },
        { state: 'SA', orders: 120, shareBp: 498 },
      ],
      other: { orders: 25, shareBp: 104 },
      unknown: { orders: 26, shareBp: 107 },
    },
  },
  discountCost: {
    status: 'ok',
    kpis: {
      status: 'available',
      orders: 412,
      amount: aud(1840000),
      platformShare: aud(920000),
      sellerShare: aud(920000),
      platformShareBp: 5000,
      change: { value: 1200, direction: 'up', state: 'ok' },
      previousAmount: aud(1640000),
      byKind: [
        {
          kind: 'promotion',
          uses: 380,
          amount: aud(1500000),
          platformShare: aud(600000),
          shareBp: 8152,
        },
        { kind: 'first-order', uses: null, amount: null, platformShare: null, shareBp: null },
        {
          kind: 'free-shipping',
          uses: 30,
          amount: aud(340000),
          platformShare: aud(320000),
          shareBp: 1848,
        },
      ],
      released: { orders: 12, amount: aud(48000) },
    },
  },
};
const phase2Thin: Partial<AdminKpis> = {
  marketTarget: {
    status: 'ok',
    kpis: {
      ...targetKpis,
      dayOfMonth: 2,
      daysLeft: 29,
      monthToDate: '1203000',
      forecast: { status: 'not-enough-data', daysElapsed: 1, minimumDays: 3 },
      target: null,
      progressBp: null,
      paceBp: null,
      toGo: null,
      perDayToGo: null,
    },
  },
  shoppingFunnel: {
    status: 'ok',
    kpis: { status: 'not-enough-data', minimum: 20, recordedDays: 1, periodDays: 30 },
  },
  abandonedCarts: {
    status: 'ok',
    kpis: { status: 'not-enough-data', minimum: 5, recordedDays: 1, periodDays: 30 },
  },
  zeroResultSearches: {
    status: 'ok',
    kpis: { status: 'not-enough-data', minimumSearchers: 10, recordedDays: 1, periodDays: 30 },
  },
  ordersByState: { status: 'ok', kpis: { status: 'not-enough-data', paid: 3, minimum: 5 } },
  discountCost: { status: 'ok', kpis: { status: 'not-enough-data', orders: 2, minimum: 5 } },
};
// The reviews and delivery costs row (delivery cost report, PR 2.2).
const deliveryKpis: DeliveryCostsKpis = {
  deliveries: 412,
  result: aud(-114850),
  previousResult: aud(-87400),
  previousDeliveries: 385,
  buyersPaid: aud(364350),
  courierCost: aud(479200),
  freeDelivery: aud(144150),
  freeDeliveries: 137,
  averageCost: aud(1163),
  notInResult: { waiting: 14, unknown: 3, notRecorded: 0, notCounted: 5 },
  history: { finished: true, completeFrom: null },
  costsToCheck: { status: 'ok', count: 2 },
};
const lastRow: Partial<AdminKpis> = {
  reviews: {
    status: 'ok',
    period: {
      current: { from: day(29), to: day(0) },
      previous: { from: day(59), to: day(30) },
    },
    kpis: {
      status: 'available',
      reviews: 148,
      reviewsChange: ok,
      averageTimes100: 433,
      averageChangeTimes100: { value: 12, direction: 'up', state: 'ok' },
      histogram: [5, 7, 14, 34, 88],
      lowStarShareBp: 811,
      lowStarShareChange: down,
    },
  },
  deliveryCosts: { status: 'ok', kpis: deliveryKpis },
  guestSignUps: {
    status: 'ok',
    kpis: {
      status: 'available',
      from: day(118),
      to: day(35),
      withForm: {
        guests: 12_480,
        accounts: 312,
        accountRateBp: 250,
        ordered: 41,
        orderRateBp: 33,
      },
      withoutForm: {
        guests: 12_395,
        accounts: 236,
        accountRateBp: 190,
        ordered: null,
        orderRateBp: null,
      },
      enoughGuests: true,
      minimumGuests: 10_000,
    },
  },
};
const phase2Failed: Partial<AdminKpis> = {
  marketTarget: { status: 'error' },
  shoppingFunnel: { status: 'error' },
  abandonedCarts: { status: 'error' },
  zeroResultSearches: { status: 'error' },
  ordersByState: { status: 'error' },
  discountCost: { status: 'error' },
};
const base: AdminKpis = {
  generatedAt: NOW,
  periodId: selection.id,
  period: {
    id: selection.id,
    current: { from: day(N - 1), to: day(0) },
    previous: { from: day(2 * N - 1), to: day(N) },
  },
  operations,
  finance: finance(scenario),
  ordersByStatus: status(2412, { status: 'available', sameDay: 748, paid: 2412, rateBp: 3100 }),
  topSellers,
  topCategories,
  health,
  ...phase2,
  ...lastRow,
};
const empty: AdminKpis = {
  ...base,
  health: {
    ...health,
    disputeRate: { status: 'ok', disputes: 0, paidSellerOrders: 0, rateBp: null },
  },
  operations: {
    ...operations,
    kpis: {
      ...operations.kpis,
      sellersWithOrders: 0,
      current: {
        ...ops(0),
        ordersCancelled: 0,
        cancelRateBp: null,
        ordersShipped: 0,
        onTimeRateBp: null,
        ordersDelivered: 0,
        refunds: 0,
      },
      previous: ops(0),
      series: counts(N, 0, 0).map((r) => ({ ...r, ordersPaid: 0 })),
      previousSeries: counts(N, 0, 0).map((r) => ({ ...r, ordersPaid: 0 })),
    },
  },
  finance: {
    ...finance('full'),
    kpis: {
      ...finance('full').kpis,
      current: { ...values(0), averageOrderWithTax: null, refundRateBp: null },
      previous: { ...values(0), averageOrderWithTax: null, refundRateBp: null },
      series: cur.map((r) => ({ ...r, gmvWithTax: '0', refundedWithTax: '0' })),
      previousSeries: prev.map((r) => ({ ...r, gmvWithTax: '0', refundedWithTax: '0' })),
    },
  },
  ordersByStatus: status(0, { status: 'not-enough-data', paid: 0, minimum: 5 }),
  ordersByState: { status: 'ok', kpis: { status: 'not-enough-data', paid: 0, minimum: 5 } },
  topSellers: { status: 'ok', kpis: { rows: [] } },
  topCategories: { status: 'ok', kpis: { rows: [] } },
};
const sparse: AdminKpis = {
  ...base,
  operations: {
    ...operations,
    kpis: {
      ...operations.kpis,
      series: operations.kpis.series.slice(-1),
      previousSeries: operations.kpis.previousSeries.slice(-1),
    },
  },
  ordersByStatus: status(4, { status: 'not-enough-data', paid: 4, minimum: 5 }),
  topCategories: {
    status: 'ok',
    kpis: {
      rows: cats.slice(0, 2).map(([n, s], i) => ({
        categoryId: ID(0x60 + i),
        name: n,
        salesWithTax: aud(s),
        orders: 2,
      })),
    },
  },
};
/** Four paid orders: too few for a rate or a split (Analytics > Orders). */
const thin: AdminKpis = {
  ...sparse,
  operations: {
    ...operations,
    kpis: {
      ...operations.kpis,
      sellersWithOrders: 2,
      current: {
        ...ops(4),
        ordersCancelled: 1,
        cancelRateBp: 2500,
        ordersShipped: 0,
        onTimeRateBp: null,
        ordersDelivered: 0,
        refunds: 0,
      },
    },
  },
  ...phase2Thin,
};
const partial: AdminKpis = {
  ...base,
  ordersByStatus: status(2412, {
    status: 'not-available',
    reason: 'method-unknown',
    unknownMethod: 318,
  }),
  topSellers: { status: 'error' },
  topCategories: null,
  health: {
    ...health,
    certificatesExpiring: { status: 'error' },
    listings: null,
    disputeRate: null,
  },
};
const picked =
  scenario === 'p2-thin'
    ? { ...base, ...phase2Thin }
    : scenario === 'p2-failed'
      ? { ...base, ...phase2Failed }
      : scenario === 'empty'
        ? empty
        : scenario === 'sparse'
          ? sparse
          : scenario === 'thin'
            ? thin
            : scenario === 'partial'
              ? partial
              : base;
const kpis: KpiResult =
  selection.id === 'custom' &&
  validateRange({ from: selection.from, to: selection.to, today: '2026-11-23' }).length > 0
    ? {
        kind: 'invalid',
        fields: validateRange({ from: selection.from, to: selection.to, today: '2026-11-23' }),
      }
    : { kind: 'ok', value: picked };

const LIMIT: Record<string, number> = { critical: 60, today: 48 * 60, review: 7 * 24 * 60 };
const q = (key: string, level: string, count: number, overdue: number, hours: number) => ({
  key,
  level,
  status: 'ok',
  count,
  overdue,
  oldestAt: ago(hours),
  limitMinutes: LIMIT[level],
  countedAt: NOW,
});
// Needs action v2 scenarios: `na-clear` (nothing waits), `na-added` (below), `na-busy` (more than six queues, one
// that could not be read, all of them overdue).
const busy = [
  { key: 'security.open-alerts', level: 'critical', status: 'error' },
  q('catalog.claims-without-certificate', 'critical', 2, 2, 5),
  q('commission-payouts.disputes-due', 'critical', 2, 2, -6),
  q('ordering.late-deliveries', 'critical', 38, 38, 8 * 24),
  q('ordering.failed-payments', 'today', 2, 2, 5 * 24),
  q('payments.failed-webhooks', 'today', 3, 3, 4 * 24),
  q('reviews.held', 'today', 6, 2, 61),
  q('reviews.reported', 'today', 3, 0, 20),
  q('sellers.applications', 'review', 17, 17, 9 * 24),
  q('ordering.pending-refunds', 'review', 4, 0, 9),
  q('catalog.pending-offers', 'review', 128, 0, 24),
];
// `na-added`: the queues that joined the card with the added cards (PR 1), among older ones.
const added = [
  q('commission-payouts.disputes-due', 'critical', 2, 0, -6),
  q('commission-payouts.payouts-to-approve', 'today', 6, 2, 61),
  q('wallet.credit-requests', 'today', 2, 0, 9),
  { ...q('ordering.cost-over-cap', 'today', 3, 0, 0), oldestAt: null },
  q('sellers.applications', 'today', 17, 0, 40),
  q('catalog.offer-changes', 'today', 14, 0, 20),
  q('catalog.offer-post-reviews', 'review', 32, 0, 90),
  q('catalog.diet-reviews', 'review', 5, 1, 9 * 24),
  q('customers.deletion-requests', 'review', 4, 0, -5 * 24),
  q('system-requests.to-review', 'review', 2, 0, -30),
];
const clear = [
  q('catalog.claims-without-certificate', 'critical', 0, 0, 0),
  q('ordering.failed-payments', 'today', 0, 0, 0),
  q('sellers.applications', 'review', 0, 0, 0),
];
const queue = {
  panel: 'admin',
  generatedAt: NOW,
  queues:
    scenario === 'na-busy'
      ? busy
      : scenario === 'na-added'
        ? added
        : scenario === 'na-clear'
          ? clear
          : [
              q('catalog.claims-without-certificate', 'critical', 2, 2, 5),
              q('commission-payouts.disputes-due', 'critical', 2, 0, -6),
              q('ordering.failed-payments', 'today', 2, 0, 3),
              q('ordering.late-deliveries', 'today', 11, 0, 48),
              q('reviews.held', 'today', 6, 2, 61),
              q('reviews.reported', 'today', 3, 0, 20),
              q('sellers.applications', 'review', 17, 0, 72),
              q('ordering.pending-refunds', 'review', 4, 0, 9),
              q('catalog.pending-offers', 'review', 128, 0, 24),
            ],
} as unknown as WorkQueueAnswer;
const EVERY_KEY = [
  'ordering.order.view',
  'commission-payouts.settlement.view',
  'sellers.seller.view',
  'reviews.moderation.queue',
  'catalog.product.view',
  'reporting.delivery-report.view',
  'reporting.tax-report.view',
  'certification.seller-certificate.view',
  'reporting.marketplace-report.export',
  'settings.monthly-revenue-target.view',
  'settings.monthly-revenue-target.manage',
  'promotions.promotion.manage',
  'reviews.settings.view',
  'storefront.popup.read',
  'reporting.delivery-report.view',
  'identity.seller-access.view',
  'promotions.promotion.view',
  'promotions.settings.view',
  'customers.customers.view',
  'marketing.campaign.view',
  'promotions.referral.view',
  'marketing.seller-referral.view',
  'loyalty.program.view',
  'loyalty.member.view',
  'commission-payouts.payout.view',
];

// Analytics pages (`?page=sales`, `orders`, `sellers`, `catalogue`, `customers`, `finance`,
// `marketing`), drawn inside the real panel shell: the menu takes its width from the cards. Scenarios beside the dashboard's:
// `failed` (sales failed), `cat-failed`, `loading`, `one-failed` (one count, one card), and what the
// API answers a session with only some keys (`SOME_KEYS`). Finance also has `partial`,
// `net-history`, `net-too-early`, `net-not-ready` and `holds-failed`; Marketing (marketing.fixture.ts)
// `full` is phase 0 before the tax answer, `mk-all` every discount on, `mk-preparing`, `p2-thin`,
// `p2-failed`, `mk-empty`;
// Orders and Sellers `ops-failed` (the order figures); Sellers `counts-failed` (the sellers list).
const analytics = new URLSearchParams(window.location.search).get('page') as AnalyticsPageId | null;
/** The keys of the seeded Viewer role that open a card of these pages (platform-roles.seed.ts). */
const VIEWER_KEYS = [
  'ordering.order.view',
  'commission-payouts.settlement.view',
  'commission-payouts.dispute.view',
  'sellers.seller.view',
  'identity.seller-access.view',
  'catalog.product.view',
  'certification.seller-certificate.view',
  'promotions.promotion.view',
  'settings.monthly-revenue-target.view',
  'pricing.price-hold.view',
  'payments.connected-account.view',
];
const SOME_KEYS: Readonly<Record<string, readonly string[]>> = {
  'money-only': ['commission-payouts.settlement.view'],
  'orders-only': ['ordering.order.view'],
  'sellers-only': ['sellers.seller.view'],
  'products-only': ['catalog.product.view'],
  'certificates-only': [CERTIFICATES_PERMISSION],
  'reviews-only': ['reviews.settings.view'],
  'disputes-only': ['ordering.order.view', 'commission-payouts.dispute.view'],
  'dc-report-only': ['reporting.delivery-report.view'],
  // The seeded Viewer role's keys that open a card .
  viewer: VIEWER_KEYS,
  'added-only': ['marketing.campaign.view'],
  // A role without one dashboard card.
  'no-card': ['notifications.support-contact.view'],
};
const analyticsKeys = SOME_KEYS[scenario] ?? EVERY_KEY;
const WAITING = { waiting: 36, disputed: 1, unknown: 0, notRecorded: 0 };
const NO_COVERAGE = {
  orders: 0,
  counted: 0,
  leftOut: { waiting: 0, disputed: 0, unknown: 0, notRecorded: 0 },
};
/** Net revenue by scenario; every other one shows the whole figure. */
const NET_BY_SCENARIO: Readonly<Record<string, KpiSection<NetRevenueKpis>>> = {
  partial: okSection(withheldNet('history-not-loaded', { missing: ['cashbackAndCredits'] })),
  'net-history': okSection(withheldNet('history-not-loaded')),
  'net-too-early': okSection(
    withheldNet('too-few-orders', { coverage: { orders: 40, counted: 3, leftOut: WAITING } }),
  ),
  'net-not-ready': okSection(withheldNet('ledger-not-ready')),
  failed: { status: 'error' },
  empty: okSection({
    ...NET,
    current: {
      ...COMPLETE,
      total: aud(0),
      parts: {
        commission: aud(0),
        deliveryResult: aud(0),
        platformDiscounts: aud(0),
        cashbackAndCredits: aud(0),
        platformRefunds: aud(0),
        fees: aud(0),
        lostDisputes: aud(0),
      },
      creditsWithoutOrder: aud(0),
      takeRateBp: null,
      coverage: NO_COVERAGE,
    },
    estimatedDeliveries: 0,
  }),
};
/** As the API answers these keys: the figure with all three, else the commission. */
const netSections = (keys: readonly string[]): Partial<AdminKpis> => {
  const [asked] = netRevenueSections(allowedOf(keys));
  return {
    netRevenue: asked === 'net-revenue' ? (NET_BY_SCENARIO[scenario] ?? okSection(NET)) : null,
    commission: asked === 'commission' ? okSection(COMMISSION) : null,
  };
};
const noKey = {
  uncertifiedListings: null,
  sellersAtRisk: null,
  listings: null,
  certificatesExpiring: null,
};
/** Mondapac's GST under net revenue: `gst-waiting`, `gst-unregistered`, `gst-failed`, else in full. */
const gstBeside = (): AdminKpis['highlights'] => {
  if (!allowedOf(analyticsKeys).ownTax) return null;
  const { kpis: full } = HIGHLIGHTS.tax;
  const none = { collected: null, paid: null, toPay: null };
  const tax: NonNullable<AdminKpis['highlights']>['tax'] =
    scenario === 'gst-failed'
      ? { status: 'error' }
      : scenario === 'gst-unregistered'
        ? { status: 'ok', kpis: { ...full, ...none, status: 'not-registered' } }
        : scenario === 'gst-waiting'
          ? {
              status: 'ok',
              kpis: {
                ...full,
                paid: null,
                toPay: null,
                waiting: 2,
                waitingSides: ['paid'] as const,
                incomplete: true,
              },
            }
          : HIGHLIGHTS.tax;
  return { ...HIGHLIGHTS, tax };
};
const financeAnswer = (): Partial<AdminKpis> => {
  const shown = { ...netSections(analyticsKeys), highlights: gstBeside() };
  if (scenario === 'money-only') {
    return { ...shown, health: { ...health, ...noKey, disputeRate: null } };
  }
  if (scenario === 'disputes-only') {
    return { ...shown, health: { ...health, ...noKey, payoutsOnHold: null } };
  }
  if (scenario === 'holds-failed') {
    return {
      ...shown,
      health: { ...health, payoutsOnHold: { status: 'error' }, disputeRate: { status: 'error' } },
    };
  }
  return shown;
};
const cardsAnswer: Partial<AdminKpis> =
  scenario === 'failed'
    ? { finance: { status: 'error' }, topCategories: { status: 'error' } }
    : scenario === 'cat-failed'
      ? { topCategories: { status: 'error' } }
      : scenario === 'ops-failed'
        ? { operations: { status: 'error' } }
        : scenario === 'sellers-only'
          ? { operations: null, finance: null, topSellers: null }
          : scenario === 'money-only'
            ? { operations: null, marketTarget: null, health: null }
            : scenario === 'orders-only'
              ? {
                  finance: null,
                  topCategories: null,
                  marketTarget: null,
                  topSellers: null,
                  health: null,
                  reviews: null,
                }
              : scenario === 'products-only'
                ? { health: { ...health, certificatesExpiring: null } }
                : scenario === 'certificates-only'
                  ? {
                      health: { ...health, listings: null, uncertifiedListings: null },
                      zeroResultSearches: null,
                    }
                  : scenario === 'reviews-only'
                    ? { shoppingFunnel: null, abandonedCarts: null, guestSignUps: null }
                    : scenario === 'one-failed'
                      ? {
                          health: { ...health, listings: { status: 'error' } },
                          abandonedCarts: { status: 'error' },
                        }
                      : scenario === 'p2-thin'
                        ? {
                            reviews: {
                              status: 'ok',
                              kpis: { status: 'not-enough-data', minimum: 5 },
                            },
                            guestSignUps: {
                              status: 'ok',
                              kpis: { status: 'no-data', from: day(118), to: day(35) },
                            },
                          }
                        : {};
/** The seller sign-ups of the period; `few` is below the five the API needs for a share or a time. */
const signUps = (counts: readonly number[], medians: readonly number[]): SellerSignUpsKpis => {
  const started = counts[0] ?? 0;
  const bp = (n: number, of: number) => (of < 5 ? null : Math.round((n / of) * 10_000));
  return {
    stages: SIGN_UP_STAGES.map((stage, i) => ({
      stage,
      count: counts[i] ?? 0,
      ofStartedBp: bp(counts[i] ?? 0, started),
      ofPreviousBp: i === 0 ? null : bp(counts[i] ?? 0, counts[i - 1] ?? 0),
      medianSeconds: i === 0 || (counts[i] ?? 0) < 5 ? null : (medians[i - 1] ?? null),
    })),
    startToSubmittedSeconds: (counts[5] ?? 0) < 5 ? null : 345_600,
  };
};
const SIGN_UP_STAGES = [
  'started',
  'emailProven',
  'business',
  'store',
  'address',
  'submitted',
  'approved',
  'firstProduct',
  'firstSale',
] as const;
const SIGN_UP_MEDIANS = [95, 9000, 700, 260, 260_000, 90_000, 400_000, 1_100_000];
const sellerSignUps: AdminKpis['sellerSignUps'] = !allowedOf(analyticsKeys).sellerSignUps
  ? null
  : scenario === 'ops-failed'
    ? { status: 'error' }
    : {
        status: 'ok',
        kpis: signUps(
          scenario === 'empty'
            ? []
            : scenario === 'sign-ups-few'
              ? [4, 3, 2, 1, 1, 1, 0, 0, 0]
              : [1286, 1071, 652, 544, 541, 433, 320, 104, 12],
          SIGN_UP_MEDIANS,
        ),
      };
const analyticsAnswer =
  analytics === 'finance'
    ? financeAnswer()
    : analytics === 'marketing'
      ? marketingAnswer(scenario)
      : cardsAnswer;
const analyticsSource =
  scenario === 'loading'
    ? new Promise<KpiResult>(() => undefined)
    : kpis.kind === 'ok'
      ? { ...kpis, value: { ...kpis.value, sellerSignUps, ...analyticsAnswer } }
      : kpis;

function PanelShell({ children }: { readonly children: ReactNode }) {
  const t = useTranslations();
  const label = (key: string) => t(key as 'nav.home');
  return (
    <NavBadgeProvider>
      <AppShell
        labels={{
          menu: t('nav.menu'),
          close: t('nav.close'),
          more: t('nav.more'),
          main: t('nav.main'),
          collapse: t('nav.collapse'),
          expand: t('nav.expand'),
          toasts: { region: t('toast.region'), close: t('toast.close') },
        }}
        sidebar={
          <Sidebar
            panelName={t('panel.name')}
            items={visibleNavItems(adminNav, new Set(analyticsKeys))}
            groups={adminNav.groups ?? []}
            activeId={analytics === null ? 'home' : `analytics-${analytics}`}
            label={label}
            openGroups={analytics === null ? [] : ['analytics']}
          />
        }
        topbar={
          <Topbar
            {...(analytics === null
              ? { pageTitle: t('nav.home') }
              : {
                  pageTitle: label(`nav.analytics.${analytics}`),
                  trail: [{ label: t('nav.group.analytics') }],
                  trailLabel: t('nav.breadcrumb'),
                })}
            hidePhoneTitle
          />
        }
      >
        {children}
      </AppShell>
    </NavBadgeProvider>
  );
}

const analyticsCards = {
  source: analyticsSource,
  allowed: allowedOf(analyticsKeys),
  period: selection.id,
};
/** The counts of the sellers list, as the Sellers page reads them. */
const sellerCounts: SellerCountsSource =
  !analyticsKeys.includes('identity.seller-access.view') || kpis.kind === 'invalid'
    ? null
    : scenario === 'loading'
      ? new Promise<never>(() => undefined)
      : scenario === 'counts-failed'
        ? { kind: 'error' }
        : {
            kind: 'ok',
            value: {
              counts: {
                awaitingReview: { onboarding: 7, identityChange: 2 },
                incomplete: 13,
                all: 340,
              },
              stateCounts: { approved: 291, changesNeeded: 14, notApproved: 6, suspended: 9 },
            },
          };
const analyticsPageCards: Partial<Record<AnalyticsPageId, ReactNode>> = {
  sales: (
    <SalesCards {...analyticsCards} editToken={analyticsKeys === EVERY_KEY ? 'shots' : undefined} />
  ),
  orders: <OrdersCards {...analyticsCards} />,
  sellers: (
    <SellersCards
      {...analyticsCards}
      sellers={sellerCounts}
      canOpenSellers={analyticsKeys.includes('sellers.seller.view')}
    />
  ),
  catalogue: (
    <CatalogueCards
      {...analyticsCards}
      mayCertificates={analyticsKeys.includes(CERTIFICATES_PERMISSION)}
    />
  ),
  customers: <CustomersCards {...analyticsCards} />,
  finance: <FinanceCards {...analyticsCards} />,
  marketing: (
    <MarketingCards {...analyticsCards} permissionKeys={analyticsKeys} zone="Australia/Brisbane" />
  ),
};
// Delivery costs: `?s=` full, `dc-none` (nothing to check), `dc-check-failed`, `dc-report-only` (the
// report key alone), `loading`, `failed`, `empty`, `custom-bad`.
const toCheck = scenario === 'dc-none' ? 0 : 2;
const deliveryCheck: KpiResult | Promise<KpiResult> =
  scenario === 'loading'
    ? new Promise<KpiResult>(() => undefined)
    : scenario === 'dc-check-failed'
      ? { kind: 'error' }
      : {
          kind: 'ok',
          value: {
            ...base,
            deliveryCosts: {
              status: 'ok',
              kpis: { ...deliveryKpis, costsToCheck: { status: 'ok', count: toCheck } },
            },
          },
        };
const deliveryReport: ReportSource =
  scenario === 'loading'
    ? new Promise(() => undefined)
    : scenario === 'failed'
      ? { kind: 'error' }
      : kpis.kind === 'invalid'
        ? kpis
        : { kind: 'ok', value: scenario === 'empty' ? EMPTY_REPORT : REPORT };
const reportOnly = scenario === 'dc-report-only';
const deliveryView = (
  <PanelShell>
    <ReportView
      title="Delivery costs"
      source={deliveryReport}
      selection={selection.id === 'custom' ? selection : { id: '30d' }}
      today="2026-12-23"
      zone="Australia/Brisbane"
      canExport={!reportOnly}
      canOpenOrders={!reportOnly}
      canOpenRows={!reportOnly}
      above={
        reportOnly ? null : <CostsToCheckNote source={deliveryCheck} selection={{ id: '30d' }} />
      }
    />
  </PanelShell>
);
// Analytics > Tax: `?s=` full, `tax-incomplete`, `tax-waiting`, `tax-not-registered`, `tax-unknown`, `tax-history`,
// `loading`, `failed`.
const taxScenario: Partial<Record<string, Partial<TaxReport>>> = {
  'tax-incomplete': {
    own: { ...TAX_REPORT.own, figures: REFUND_FIGURES },
    sellers: {
      history: 'complete',
      totals: { ...SELLER_TOTALS, known: 'partial', withoutTax: 14 },
    },
  },
  'tax-not-claimed': { own: { ...TAX_REPORT.own, figures: NOT_CLAIMED_FIGURES } },
  'tax-waiting': { own: { ...TAX_REPORT.own, figures: WAITING_FIGURES } },
  'tax-not-registered': {
    own: {
      status: 'not-registered',
      history: 'complete',
      figures: null,
      income: {
        days: { from: '2025-12-28', to: '2026-12-27' },
        ...{ income: '6720000', refunded: '184000', refundsTakenOff: false },
        ...{ limit: '7500000', state: 'near' as const },
      },
    },
  },
  'tax-unknown': { own: { status: 'unknown', history: null, figures: null, income: null } },
  'tax-history': {
    own: { ...TAX_REPORT.own, history: 'running', figures: null },
    sellers: { history: 'failed', totals: null },
  },
};
const taxSeller = (n: number, name: string | null, over: object = {}) => ({
  ...SELLER_TOTALS,
  ...{ id: `s${n}:registered`, sellerId: `s${n}`, name, status: 'registered' },
  ...{ sales: String(18_400_000 - n * 3_100_000), tax: String(1_050_000 - n * 170_000) },
  ...{ netTax: String(1_030_000 - n * 170_000), refundedTax: '20000' },
  ...over,
});
if (analytics === 'tax') {
  const items = [
    taxSeller(0, 'Al Noor Butchery'),
    taxSeller(1, 'Brisbane Halal Meats and Family Grocery'),
    taxSeller(2, 'Cedar Lane Grocers', { withoutTax: 14, known: 'partial' }),
    taxSeller(3, 'Bilal Bakes', { status: 'not-registered', known: 'not-registered' }),
    taxSeller(4, 'Sunrise Dates', { status: 'unknown', known: 'unknown' }),
  ];
  window.fetch = (input) =>
    Promise.resolve(
      Response.json(
        (input instanceof Request ? input.url : input.toString()).endsWith('sellers/list')
          ? { items, total: 5, page: 1, pageSize: 25, paging: 'pages', hasNext: false }
          : { items: [], canShare: false },
      ),
    );
}
const taxView = (
  <PanelShell>
    {scenario === 'loading' ? (
      <TaxSkeleton title="Tax" />
    ) : (
      <TaxView
        title="Tax"
        asked={null}
        result={
          scenario === 'failed'
            ? { kind: 'error' }
            : {
                kind: 'ok',
                value: {
                  ...TAX_REPORT,
                  own: { ...TAX_REPORT.own, figures: OWN_FIGURES },
                  ...taxScenario[scenario],
                },
              }
        }
        today="2026-12-27"
        zone="Australia/Brisbane"
        keys={{ sellers: true, export: true, settings: true }}
        csrfToken="shots"
        accountId="shots"
        marketId="AU"
        paging="pages"
      />
    )}
  </PanelShell>
);
const kpiPageView = (
  <PanelShell>
    <AnalyticsFrame
      pageId={analytics ?? 'sales'}
      source={analyticsSource}
      selection={selection}
      today="2026-11-23"
      zone="Australia/Brisbane"
      canExport={analytics === 'sales' && analyticsKeys === EVERY_KEY}
    >
      {analyticsPageCards[analytics ?? 'sales']}
    </AnalyticsFrame>
  </PanelShell>
);

// The dashboard (no `?page=`): each session gets what the API would answer it, by its keys. `loading`,
// `tile-failed` (one highlight and the target failed), `all-failed` (the whole read failed).
const asked = new Set<string>(dashboardSections(analyticsKeys));
const FIELDS = {
  sales: 'sales',
  orders: 'orders',
  deliveryCosts: 'delivery-costs',
  sellers: 'sellers',
  catalogue: 'catalogue',
  customers: 'customers',
  marketing: 'marketing',
  finance: 'finance',
  tax: 'tax',
} as const;
const allHighlights = {
  ...(scenario === 'thin' || scenario === 'empty' ? THIN_HIGHLIGHTS : HIGHLIGHTS),
  ...(scenario === 'tile-failed' ? { deliveryCosts: { status: 'error' as const } } : {}),
};
const homeKpis = (value: AdminKpis): AdminKpis => ({
  ...value,
  operations: asked.has('operations') ? value.operations : null,
  finance: asked.has('finance') ? value.finance : null,
  ...netSections(analyticsKeys),
  marketTarget: !asked.has('market-target')
    ? null
    : scenario === 'tile-failed'
      ? { status: 'error' }
      : (value.marketTarget ?? null),
  highlights: Object.fromEntries(
    Object.entries(FIELDS).map(([field, page]) => [
      field,
      asked.has(`highlight-${page}`) ? allHighlights[field as keyof typeof FIELDS] : null,
    ]),
  ) as unknown as NonNullable<AdminKpis['highlights']>,
});
const never = new Promise<never>(() => undefined);
const homeSource =
  asked.size === 0
    ? null
    : scenario === 'loading'
      ? never
      : scenario === 'all-failed'
        ? ({ kind: 'error' } as const)
        : kpis.kind === 'ok'
          ? { ...kpis, value: homeKpis(kpis.value) }
          : kpis;
// The added cards, each part as the API would answer these keys. `added-early` (too early to compare,
// nothing in the next days), `added-failed` (one part of each card or the whole card), `added-long`
// (long names, more than fit), `added-only` (a role with none of the older figures).
const mayAdd = addedCards(analyticsKeys);
const keyed = <T,>(key: string, part: T): T | null => (analyticsKeys.includes(key) ? part : null);
const FAILED = { status: 'error' } as const;
const nowAnswer = scenario === 'added-early' ? DASHBOARD_NOW_EARLY : DASHBOARD_NOW;
const addedNow =
  !mayAdd.today && !mayAdd.inProgress
    ? null
    : scenario === 'loading'
      ? never
      : scenario === 'all-failed'
        ? ({ kind: 'error' } as const)
        : ({
            kind: 'ok',
            value: {
              ...nowAnswer,
              todaySales: keyed(
                'commission-payouts.settlement.view',
                scenario === 'added-failed' ? FAILED : nowAnswer.todaySales,
              ),
              todayOrders: keyed('ordering.order.view', nowAnswer.todayOrders),
              ordersInProgress: keyed(
                'ordering.order.view',
                scenario === 'added-failed' ? FAILED : nowAnswer.ordersInProgress,
              ),
            },
          } as const);
const { nextDays } = DASHBOARD_AHEAD;
const comingUp =
  scenario === 'added-early'
    ? { ...nextDays, items: [] }
    : scenario === 'added-failed'
      ? { ...nextDays, incomplete: true }
      : scenario === 'added-long'
        ? {
            ...nextDays,
            more: 12,
            // The API sends `more` only beside seven rows.
            items: [...nextDays.items, ...nextDays.items.slice(3)].map((item) =>
              item.name === null
                ? item
                : { ...item, name: `${item.name} for every pantry, kitchen and family table` },
            ),
          }
        : nextDays;
const addedAhead =
  !mayAdd.money && !mayAdd.nextDays
    ? null
    : scenario === 'loading'
      ? never
      : scenario === 'all-failed'
        ? ({ kind: 'error' } as const)
        : ({
            kind: 'ok',
            value: {
              ...DASHBOARD_AHEAD,
              moneyToSellers: keyed(
                'commission-payouts.payout.view',
                DASHBOARD_AHEAD.moneyToSellers,
              ),
              nextDays: mayAdd.nextDays
                ? { ...comingUp, items: comingFor(analyticsKeys, comingUp.items) }
                : null,
            },
          } as const);
const dashboardView = (
  <PanelShell>
    <AdminDashboard
      title="Dashboard"
      data={{
        workQueue: !mayHaveWorkQueue(analyticsKeys)
          ? null
          : scenario === 'loading'
            ? never
            : { kind: 'ok', value: queue },
        sellerCounts,
        now: addedNow,
        ahead: addedAhead,
      }}
      zone="Australia/Brisbane"
      marketZone="Australia/Brisbane"
      permissionKeys={analyticsKeys}
      csrfToken="shots"
      kpis={homeSource}
      selection={selection}
      today="2026-11-23"
    />
  </PanelShell>
);

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
    {analytics === null
      ? dashboardView
      : analytics === 'delivery-costs'
        ? deliveryView
        : analytics === 'tax'
          ? taxView
          : kpiPageView}
  </NextIntlClientProvider>,
);
