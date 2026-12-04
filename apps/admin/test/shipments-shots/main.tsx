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
  paidAt: ago(300 + n * 20),
  deliveryMethod: n % 2 === 0 ? 'instant' : 'same_day',
  deliveryWindow: null,
  stage: 'to-prepare',
  fulfilment: 'ready',
  acceptedAt: ago(250),
  acceptBy: null,
  readyAt: ago(120 + n * 7),
  collectBy: null,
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
  shipping: money('990'),
  total: money(String(4000 + n * 730)),
  refunded: money('0'),
  actions: ['view-order'],
  ...over,
});
const progress = (status: string, fleet: string, minutes: number) => ({
  progress: status,
  carrierStatus: status === 'picked-up' ? 'PICKUP_COMPLETE' : 'SCHEDULED',
  updatedAt: ago(minutes),
  proofOfDelivery: status === 'delivered',
  fleet,
});
const BY_TAB: Record<string, Record<string, unknown>[]> = {
  waiting: [1, 2, 3, 4].map((n) => part(n, { stage: 'ready', fulfilment: 'ready' })),
  problems: [
    part(5, { stage: 'ready', deliveryAttention: 'no-carrier' }),
    part(6, {
      stage: 'shipped',
      fulfilment: 'shipped',
      deliveryAttention: 'carrier-exception',
      fleet: 'uber_direct',
      shippedAt: ago(70),
      carrierProgress: progress('exception', 'Uber Direct', 35),
    }),
    part(7, { stage: 'ready', deliveryAttention: 'carrier-cancelled', fleet: 'zoom2u' }),
  ],
  booked: [8, 9].map((n) =>
    part(n, { fleet: 'mondapac_drive', carrierProgress: progress('booked', 'Mondapac Drive', 12) }),
  ),
  'on-the-way': [10, 11, 12].map((n) =>
    part(n, {
      stage: 'shipped',
      fulfilment: 'shipped',
      shippedAt: ago(40),
      fleet: 'uber_direct',
      carrierProgress: progress('picked-up', 'Uber Direct', 8),
    }),
  ),
  delivered: [13, 14].map((n) =>
    part(n, {
      stage: 'delivered',
      fulfilment: 'delivered',
      shippedAt: ago(200),
      deliveredAt: ago(150),
      carrierProgress: progress('delivered', 'Zoom2u', 150),
    }),
  ),
};
BY_TAB['all'] = Object.values(BY_TAB).flat();
const COUNTS = {
  awaitingAcceptance: 0,
  toPrepare: 0,
  ready: 4,
  pickupWaiting: 3,
  shipped: 3,
  delivered: 2,
  cancelled: 0,
  refunded: 0,
  attention: 3,
  costOverCap: 0,
  courier: { waiting: 4, problems: 3, booked: 2, 'on-the-way': 3, delivered: 2, all: 14 },
};
const start = new URLSearchParams(location.search).get('tab');
window.fetch = ((input: string) => {
  const url = new URL(input, 'http://x');
  const path = url.pathname.replace(/^\/api\//, '');
  if (path.startsWith('lists/admin/saved-filters')) {
    return Promise.resolve(new Response('{}', { status: 404 }));
  }
  const rows = BY_TAB[url.searchParams.get('courier') ?? 'all'] ?? [];
  const body = {
    shipments: rows,
    counts: COUNTS,
    carrierProgressAvailable: true,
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
      <h1 className="mb-4 text-2xl font-semibold">{messages.shipments.title}</h1>
      <ShipmentsList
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
