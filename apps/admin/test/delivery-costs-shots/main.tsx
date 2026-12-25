import { BackLink, PageHeader, Tabs } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { DeliveryCostsList } from '../../src/sales/delivery-costs/delivery-costs-list.tsx';
import { linkOf } from '../../src/sales/delivery-costs/list-link.ts';
import {
  EMPTY_REPORT,
  INVOICED_REPORT,
  REPORT,
} from '../../src/sales/delivery-costs/report/report.fixture.ts';
import { AddInvoice } from '../../src/sales/delivery-costs/invoices/add-invoice.tsx';
import { InvoiceCheck } from '../../src/sales/delivery-costs/invoices/invoice-check.tsx';
import {
  DETAIL,
  FILE,
  KINDS,
  LINES,
  invoiceList,
  lineList,
} from '../../src/sales/delivery-costs/invoices/invoice.fixture.ts';
import type { InvoiceDetail } from '../../src/sales/delivery-costs/invoices/invoice-types.ts';
import { InvoicesTab } from '../../src/sales/delivery-costs/invoices/invoices-tab.tsx';
import { ReportView } from '../../src/sales/delivery-costs/report/report-view.tsx';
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
  state: n % 3 === 0 ? 'NSW' : 'QLD',
  stage: 'shipped',
  fleet: FLEETS[n % 4],
  deliveryPrice: money('1155'),
  freeDelivery: money('0'),
  freeDeliveryReason: null,
  refunded: money('0'),
  buyerPaid: money('1155'),
  costOverCap: false,
  costs: costs(n, {}),
  actions: ['view-order'],
  ...over,
});
const costs = (n: number, over: Record<string, unknown>) => ({
  status: 'estimate',
  courier: FLEETS[n % 4],
  fleetPrice: money('900'),
  margin: money('255'),
  fallback: null,
  fees: money('0'),
  creditedByMistake: money('0'),
  courierPrice: money('900'),
  otherInvoiceCharges: money('0'),
  courierCost: money('900'),
  result: money('255'),
  wentOverCap: false,
  ...over,
});
const none = (n: number, status: string) =>
  costs(n, { status, courierPrice: null, courierCost: null, result: null });
const over = (n: number, booked: string, fees: string, cost: string, result: string) =>
  delivery(n, {
    costOverCap: true,
    stage: 'ready',
    costs: costs(n, {
      courier: FLEETS[(n + 1) % 4],
      fallback: { fleet: FLEETS[(n + 1) % 4], price: money(booked), absorbed: money('600') },
      fees: money(fees),
      courierPrice: money(booked),
      courierCost: money(cost),
      result: money(result),
      wentOverCap: true,
    }),
  });
const free = delivery(8, {
  stage: 'delivered',
  freeDelivery: money('1155'),
  freeDeliveryReason: 'threshold',
  buyerPaid: money('0'),
  costs: costs(8, { result: money('-900') }),
});
const overCap = [over(1, '1700', '0', '1700', '-545'), over(2, '1500', '200', '1700', '-545')];
const BY_TAB: Record<string, Record<string, unknown>[]> = {
  loss: [free, ...overCap],
  'cost-over-cap': overCap,
  'in-progress': [
    ...overCap,
    delivery(3, { stage: 'ready' }),
    delivery(4, { stage: 'to-prepare', costs: none(4, 'waiting') }),
    delivery(5, { stage: 'shipped', costs: none(5, 'unknown') }),
  ],
  delivered: [
    delivery(6, {
      stage: 'delivered',
      refunded: money('300'),
      buyerPaid: money('855'),
      costs: costs(6, { status: 'confirmed', result: money('-45') }),
    }),
    delivery(7, {
      stage: 'delivered',
      costs: { ...none(7, 'not-recorded'), courier: null, fleetPrice: null, margin: null },
    }),
    free,
  ],
  cancelled: [
    delivery(9, {
      stage: 'cancelled',
      refunded: money('1155'),
      buyerPaid: money('0'),
      costs: none(9, 'not-counted'),
    }),
  ],
};
BY_TAB['all'] = Object.values(BY_TAB)
  .flat()
  .filter(
    (row, i, all) =>
      all.findIndex((other) => other['sellerOrderId'] === row['sellerOrderId']) === i,
  );
const COUNTS = { all: 9, loss: 4, costOverCap: 2, inProgress: 5, delivered: 3, cancelled: 1 };
const params = new URLSearchParams(location.search);
const unavailable = params.get('costs') === 'off';
const json = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );
const DETAILS: Record<string, InvoiceDetail> = {
  open: DETAIL,
  ready: { ...DETAIL, undecidedCount: 0, decidedCount: 12 },
  mismatch: { ...DETAIL, fileTotalMinor: '192000' },
  'gst-some': { ...DETAIL, gst: { ...DETAIL.gst, knownMinor: '9040', unknownCount: 70 } },
  'gst-none': { ...DETAIL, gst: { ...DETAIL.gst, none: true, unknownCount: 0 } },
  'gst-known': { ...DETAIL, gst: { ...DETAIL.gst, knownMinor: '17511', unknownCount: 0 } },
  'gst-entered': {
    ...DETAIL,
    gst: {
      ...DETAIL.gst,
      entered: {
        minor: '17511',
        at: '2026-12-23T05:00:00Z',
        reason: 'The GST total on page 2 of the paper invoice.',
      },
    },
  },
  confirmed: {
    ...DETAIL,
    status: 'confirmed',
    undecidedCount: 0,
    decidedCount: 12,
    confirmedAt: '2026-12-23T05:00:00Z',
  },
  voided: {
    ...DETAIL,
    status: 'voided',
    voidedAt: '2026-12-23T05:00:00Z',
    voidReason: 'The courier sent a corrected file.',
    notOnInvoiceCount: null,
  },
};
const checked = DETAILS[params.get('check') ?? 'open'] ?? DETAIL;
/** The courier invoice routes, answered from the fixture. */
function invoiceAnswer(path: string, method: string, body: string): Promise<Response> {
  // `check=stale`: the header was read once, by the page; reading it again fails.
  if (params.get('check') === 'stale' && path.endsWith(DETAIL.id))
    return Promise.resolve(new Response('{}', { status: 503 }));
  if (path.endsWith('/file-columns'))
    return json({ ...FILE, kinds: body.includes('kindColumn') ? KINDS : null });
  if (path.endsWith('/lines/decisions'))
    return json({
      undecidedCount: 3,
      changedCount: 3,
      skipped: [
        { code: 'not-acceptable', count: 2 },
        { code: 'already-decided', count: 1 },
      ],
    });
  if (path.endsWith('/lines')) return json(lineList(LINES));
  if (path.endsWith('courier-invoices'))
    return method === 'POST'
      ? json(
          {
            code: 'shipping.courier-invoice-rows-invalid',
            details: {
              rows: [
                { rowNumber: 12, code: 'amount-invalid' },
                { rowNumber: 31, code: 'date-invalid' },
              ],
              rowCount: 6,
            },
          },
          422,
        )
      : json(invoiceList());
  return json(checked);
}
window.fetch = ((input: string, init?: RequestInit) => {
  const url = new URL(input, 'http://x');
  const path = url.pathname.replace(/^\/api\//, '');
  if (path.startsWith('lists/admin/saved-filters')) {
    return Promise.resolve(new Response('{}', { status: 404 }));
  }
  if (path.startsWith('shipping/admin/courier-invoices')) {
    return invoiceAnswer(
      path,
      init?.method ?? 'GET',
      typeof init?.body === 'string' ? init.body : '',
    );
  }
  const rows = (BY_TAB[url.searchParams.get('tab') ?? 'all'] ?? []).map((row) =>
    unavailable ? { ...row, costs: null } : row,
  );
  const body = {
    deliveries: rows,
    counts: unavailable ? { ...COUNTS, loss: null } : COUNTS,
    total: rows.length,
    page: 1,
    pageSize: 25,
    nextCursor: null,
    searchCapped: false,
    searchScope: null,
    costsAvailable: !unavailable,
    states: ['ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC', 'WA'],
    history: { finished: !params.has('adding'), completeFrom: '2026-12-01' },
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
const invoices = params.get('invoices');
const tabs = (
  <Tabs
    label={TAB.label}
    activeId={invoices !== null ? 'invoices' : 'deliveries'}
    items={[
      { id: 'deliveries', label: TAB.deliveries, href: '?tab=all' },
      { id: 'invoices', label: TAB.invoices, href: '?invoices=list' },
    ]}
  />
);

const header = (
  <PageHeader
    title={TITLE}
    className="mb-4"
    actions={
      <a
        className="inline-flex min-h-11 items-center text-sm font-medium text-link underline lg:min-h-0"
        href="?report=full"
      >
        {messages['delivery-costs']['view-report']}
      </a>
    }
  />
);

const who = {
  paging: 'pages',
  accountId: id(99),
  marketId: 'AU',
  csrfToken: 'tok',
  zone: 'Australia/Brisbane',
  canManage: true,
} as const;
/** The three screens of the courier invoices: `?invoices=list|new|check`. */
const invoiceScreen =
  invoices === 'check' ? (
    <InvoiceCheck {...who} initial={checked} canOpenOrders />
  ) : invoices === 'new' ? (
    <>
      <div className="mb-2">
        <BackLink href="?invoices=list" label={messages['delivery-costs'].invoices.add.back} />
      </div>
      <h1 className="mb-4 text-2xl font-semibold">
        {messages['delivery-costs'].invoices.add.title}
      </h1>
      <AddInvoice fleets={invoiceList().fleets} currency="AUD" today="2026-12-24" csrfToken="tok" />
    </>
  ) : (
    <>
      {header}
      <div className="mb-4">{tabs}</div>
      <InvoicesTab {...who} />
    </>
  );

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      {invoices !== null ? (
        invoiceScreen
      ) : report === null ? (
        <>
          {header}
          <div className="mb-4">{tabs}</div>
          <DeliveryCostsList
            paging="pages"
            accountId={id(99)}
            marketId="AU"
            csrfToken="tok"
            zone="Australia/Brisbane"
            marketZone="Australia/Brisbane"
            canSeeCosts={!unavailable}
            link={linkOf(Object.fromEntries(params))}
          />
        </>
      ) : (
        <ReportView
          title={messages.nav.analytics['delivery-costs']}
          source={REPORTS[report] ?? null}
          selection={{ id: report === 'empty' ? 'today' : '30d' }}
          today="2026-12-23"
          zone="Australia/Brisbane"
          canExport
          canOpenOrders
          canOpenRows
        />
      )}
    </main>
  </NextIntlClientProvider>,
);
