import { Tabs } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { DeliveryCostsList } from '../../src/sales/delivery-costs/delivery-costs-list.tsx';
import {
  EMPTY_REPORT,
  INVOICED_REPORT,
  REPORT,
} from '../../src/sales/delivery-costs/report/report.fixture.ts';
import { ReportTab } from '../../src/sales/delivery-costs/report/report-tab.tsx';
import type { ReportSource } from '../../src/sales/delivery-costs/report/report-types.ts';

const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const money = (amount: string) => ({ amount, currency: 'AUD' });
const NOW = Date.parse('2026-12-04T03:00:00.000Z');
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const STORES = ['Al Noor Butchery', 'Sunrise Dates', 'Brisbane Halal Meats', 'Cedar Lane Grocers'];
const FLEETS = ['zoom2u', 'uber_direct', 'mondapac_drive', 'doordash_drive'];

const delivery = (n: number, over: Record<string, unknown>) => ({
  sellerOrderId: id(100 + n),
  reference: `MP-7K3D-9Q0${n}-1`,
  orderId: id(200 + n),
  sellerId: id(300 + (n % 4)),
  storeName: STORES[n % 4],
  accountId: id(400 + n),
  customer: { displayName: 'Amira Haddad', email: `c${n}@example.com` },
  paidAt: ago(300 + n * 40),
  deliveryMethod: n % 2 === 0 ? 'instant' : 'same_day',
  stage: 'shipped',
  fleet: FLEETS[n % 4],
  fleetPrice: money('900'),
  margin: money('150'),
  buyerPaid: money('1155'),
  costOverCap: false,
  extra: {
    fallbackFleet: null,
    bookedPrice: null,
    absorbed: null,
    capMinor: 800,
    overCap: false,
    feesPaid: null,
  },
  net: money('255'),
  netStatus: 'known',
  actions: ['view-order'],
  ...over,
});
const over = (n: number, booked: string, absorbed: string, fees: string | null, net: string) =>
  delivery(n, {
    costOverCap: true,
    stage: 'ready',
    extra: {
      fallbackFleet: FLEETS[(n + 1) % 4],
      bookedPrice: money(booked),
      absorbed: money(absorbed),
      capMinor: 800,
      overCap: true,
      feesPaid: fees === null ? null : money(fees),
    },
    net: money(net),
    netStatus: 'known',
  });
const BY_TAB: Record<string, Record<string, unknown>[]> = {
  'cost-over-cap': [over(1, '1700', '800', null, '-545'), over(2, '1500', '600', '200', '-545')],
  'in-progress': [
    over(1, '1700', '800', null, '-545'),
    over(2, '1500', '600', '200', '-545'),
    delivery(3, { stage: 'ready' }),
    delivery(4, { stage: 'to-prepare', net: null, netStatus: 'waiting' }),
    delivery(5, { stage: 'shipped' }),
  ],
  delivered: [6, 7, 8].map((n) =>
    delivery(n, {
      stage: 'delivered',
      extra: {
        fallbackFleet: n === 7 ? 'auspost' : null,
        bookedPrice: n === 7 ? money('1050') : null,
        absorbed: n === 7 ? money('150') : null,
        capMinor: 800,
        overCap: false,
        feesPaid: null,
      },
      // The last one had free delivery.
      buyerPaid: n === 8 ? money('0') : money('1155'),
      net: n === 7 ? money('105') : n === 8 ? money('-900') : money('255'),
    }),
  ),
  cancelled: [
    delivery(9, {
      stage: 'cancelled',
      buyerPaid: money('0'),
      net: null,
      netStatus: 'not-counted',
    }),
  ],
};
BY_TAB['all'] = Object.values(BY_TAB)
  .flat()
  .filter(
    (row, i, all) =>
      all.findIndex((other) => other['sellerOrderId'] === row['sellerOrderId']) === i,
  );
const COUNTS = { all: 9, costOverCap: 2, inProgress: 5, delivered: 3, cancelled: 1 };
const params = new URLSearchParams(location.search);
const start = params.get('tab');
const unavailable = params.get('costs') === 'off';
window.fetch = ((input: string) => {
  const url = new URL(input, 'http://x');
  const path = url.pathname.replace(/^\/api\//, '');
  if (path.startsWith('lists/admin/saved-filters')) {
    return Promise.resolve(new Response('{}', { status: 404 }));
  }
  const rows = (BY_TAB[url.searchParams.get('tab') ?? 'all'] ?? []).map((row) =>
    unavailable
      ? { ...row, extra: null, net: null, netStatus: null, fleetPrice: null, margin: null }
      : row,
  );
  const body = {
    deliveryCosts: rows,
    counts: COUNTS,
    total: rows.length,
    page: 1,
    pageSize: 25,
    nextCursor: null,
    searchCapped: false,
    searchScope: null,
    costsAvailable: !unavailable,
  };
  return Promise.resolve(
    new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } }),
  );
}) as typeof fetch;

const TITLE = messages['delivery-costs'].title;
const TAB = messages['delivery-costs']['page-tab'];
const report = params.get('report');
const REPORTS: Record<string, ReportSource> = {
  full: { kind: 'ok', value: REPORT },
  empty: { kind: 'ok', value: EMPTY_REPORT },
  invoiced: { kind: 'ok', value: INVOICED_REPORT },
  adding: {
    kind: 'ok',
    value: { ...REPORT, history: { finished: false, completeFrom: '2026-12-01' } },
  },
  error: { kind: 'error' },
  loading: new Promise(() => undefined),
};
const tabs = (
  <Tabs
    label={TAB.label}
    activeId={report === null ? 'deliveries' : 'report'}
    items={[
      { id: 'report', label: TAB.report, href: '?report=full' },
      { id: 'deliveries', label: TAB.deliveries, href: '?tab=all' },
    ]}
  />
);

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      {report === null ? (
        <>
          <h1 className="mb-4 text-2xl font-semibold">{TITLE}</h1>
          <div className="mb-4">{tabs}</div>
          <DeliveryCostsList
            paging="pages"
            accountId={id(99)}
            marketId="AU"
            csrfToken="tok"
            zone="Australia/Brisbane"
            tab={(start as never) ?? null}
          />
        </>
      ) : (
        <ReportTab
          title={TITLE}
          source={REPORTS[report] ?? null}
          selection={{ id: report === 'empty' ? 'today' : '30d' }}
          today="2026-12-23"
          zone="Australia/Brisbane"
          canExport
          canOpenOrders
          tabs={tabs}
        />
      )}
    </main>
  </NextIntlClientProvider>,
);
