import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { ShipmentsList } from '../../src/sales/shipments/shipments-list.tsx';

const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const money = (amount: string) => ({ amount, currency: 'AUD' });
const NOW = Date.parse('2026-12-04T03:00:00.000Z');
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const STORES = ['Al Noor Butchery', 'Sunrise Dates', 'Brisbane Halal Meats', 'Cedar Lane Grocers'];
const CUSTOMERS = ['Amira Haddad', 'Omar Khalil', 'Layla Nasser', 'Yusuf Rahman', 'Mariam Said'];

const part = (n: number, over: Record<string, unknown>) => ({
  sellerOrderId: id(100 + n),
  reference: `MP-7K3D-9Q0${n}-1`,
  orderId: id(200 + n),
  sellerId: id(300 + (n % 4)),
  storeName: STORES[n % 4],
  accountId: id(400 + n),
  customer: { displayName: CUSTOMERS[n % 5], email: `c${n}@example.com` },
  paidAt: ago(600 + n * 20),
  deliveryMethod: 'pickup',
  deliveryWindow: null,
  stage: 'ready',
  fulfilment: 'to-ship',
  acceptedAt: ago(550),
  acceptBy: null,
  readyAt: ago(300 - n * 20),
  collectBy: new Date(NOW + (n % 3 === 0 ? -30 : 600 + n * 90) * 60_000).toISOString(),
  cancelledAt: null,
  cancelKind: null,
  rejectReason: null,
  shippedAt: null,
  deliveredAt: null,
  carrier: null,
  trackingRef: null,
  fleet: null,
  deliveryAttention: null,
  costOverCap: false,
  carrierProgress: null,
  shipping: money('0'),
  total: money(String(2500 + n * 430)),
  refunded: money('0'),
  actions: ['view-order'],
  ...over,
});
const BY_TAB: Record<string, Record<string, unknown>[]> = {
  waiting: [1, 2, 3].map((n) => part(n, {})),
  collected: [4, 5, 6, 7].map((n) =>
    part(n, {
      stage: 'delivered',
      fulfilment: 'delivered',
      collectBy: null,
      deliveredAt: ago(90 + n * 30),
    }),
  ),
  uncollected: [8, 9].map((n) =>
    part(n, {
      stage: 'cancelled',
      collectBy: null,
      cancelledAt: ago(40 + n * 10),
      cancelKind: 'uncollected',
      refunded: money(String(2500 + n * 430)),
    }),
  ),
};
BY_TAB['all'] = Object.values(BY_TAB).flat();
const COUNTS = {
  awaitingAcceptance: 0,
  toPrepare: 0,
  ready: 3,
  pickupWaiting: 3,
  shipped: 0,
  delivered: 4,
  cancelled: 2,
  refunded: 0,
  attention: 0,
  costOverCap: 0,
  courier: { waiting: 0, problems: 0, booked: 0, 'on-the-way': 0, delivered: 0, all: 0 },
  pickup: { waiting: 3, collected: 4, uncollected: 2, all: 9 },
};
const start = new URLSearchParams(location.search).get('tab');
window.fetch = ((input: string) => {
  const url = new URL(input, 'http://x');
  const path = url.pathname.replace(/^\/api\//, '');
  if (path.startsWith('lists/admin/saved-filters')) {
    return Promise.resolve(new Response('{}', { status: 404 }));
  }
  const rows = BY_TAB[url.searchParams.get('pickup') ?? 'all'] ?? [];
  const body = {
    shipments: rows,
    counts: COUNTS,
    carrierProgressAvailable: false,
    total: rows.length,
    page: 1,
    pageSize: 25,
    nextCursor: null,
    searchCapped: false,
    searchScope: null,
  };
  return Promise.resolve(
    new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } }),
  );
}) as typeof fetch;

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      <h1 className="mb-4 text-2xl font-semibold">{messages.pickups.title}</h1>
      <ShipmentsList
        scope="pickups"
        paging="pages"
        accountId={id(99)}
        marketId="AU"
        csrfToken="tok"
        zone="Australia/Brisbane"
        tab={(start as never) ?? null}
      />
    </main>
  </NextIntlClientProvider>,
);
