import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { OrdersList } from '../../src/orders/orders-list.tsx';

const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const money = (amount: string) => ({ amount, currency: 'AUD' });
const NOW = Date.parse('2026-12-04T03:00:00.000Z');
const soon = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();

interface Part {
  stage: string | null;
  store: string;
  method?: string;
  attention?: string | null;
  costOverCap?: boolean;
  acceptBy?: string | null;
  collectBy?: string | null;
}
const STORES = ['Al Noor Butchery', 'Sunrise Dates', 'Brisbane Halal Meats', 'Cedar Lane Grocers'];
const ORDERS: { n: number; status: string; customer: string; total: string; parts: Part[] }[] = [
  {
    n: 1,
    status: 'confirmed',
    customer: 'Amira Haddad',
    total: '8450',
    parts: [
      { stage: 'awaiting-acceptance', store: STORES[0]!, acceptBy: soon(42) },
      { stage: 'to-prepare', store: STORES[1]! },
    ],
  },
  {
    n: 2,
    status: 'confirmed',
    customer: 'Omar Khalil',
    total: '3200',
    parts: [{ stage: 'ready', store: STORES[2]!, method: 'pickup', collectBy: soon(26 * 60) }],
  },
  {
    n: 3,
    status: 'confirmed',
    customer: 'Layla Nasser',
    total: '12990',
    parts: [{ stage: 'shipped', store: STORES[3]!, attention: 'carrier-exception' }],
  },
  {
    n: 4,
    status: 'confirmed',
    customer: 'Yusuf Rahman',
    total: '5600',
    parts: [{ stage: 'to-prepare', store: STORES[0]!, costOverCap: true }],
  },
  {
    n: 5,
    status: 'pending-payment',
    customer: 'Mariam Said',
    total: '2400',
    parts: [{ stage: null, store: STORES[1]! }],
  },
  {
    n: 6,
    status: 'confirmed',
    customer: 'Hassan Ali',
    total: '9100',
    parts: [{ stage: 'delivered', store: STORES[2]! }],
  },
  {
    n: 7,
    status: 'confirmed',
    customer: 'Zainab Karim',
    total: '4100',
    parts: [{ stage: 'cancelled', store: STORES[3]! }],
  },
  {
    n: 8,
    status: 'cancelled',
    customer: 'Ibrahim Tariq',
    total: '1800',
    parts: [{ stage: null, store: STORES[0]! }],
  },
];
const CHIP_OF: Record<string, (p: Part) => boolean> = {
  'awaiting-acceptance': (p) => p.stage === 'awaiting-acceptance',
  'pickup-waiting': (p) => p.stage === 'ready' && p.method === 'pickup',
  'courier-problems': (p) => !!p.attention,
  'cost-over-cap': (p) => !!p.costOverCap,
  'to-prepare': (p) => p.stage === 'to-prepare',
  ready: (p) => p.stage === 'ready',
  shipped: (p) => p.stage === 'shipped',
  delivered: (p) => p.stage === 'delivered',
  cancelled: (p) => p.stage === 'cancelled',
};

const row = (order: (typeof ORDERS)[number]) => ({
  orderId: id(order.n),
  reference: `MP-7K3D-9Q${String(order.n).padStart(2, '0')}`,
  status: order.status,
  cancelReason: order.status === 'cancelled' ? 'expired' : null,
  paymentState: order.status === 'confirmed' ? 'captured' : 'none',
  total: money(order.total),
  tax: money('300'),
  createdAt: soon(-60 * order.n),
  confirmedAt: order.status === 'confirmed' ? soon(-60 * order.n + 5) : null,
  cancelledAt: null,
  payBy: null,
  accountId: id(500 + order.n),
  customer: { displayName: order.customer, email: 'x@example.com' },
  paymentIntentId: null,
  taxStrategyId: null,
  sellerOrders: order.parts.map((part, index) => ({
    sellerOrderId: id(order.n * 10 + index),
    reference: `MP-7K3D-9Q${String(order.n).padStart(2, '0')}-${index + 1}`,
    sellerId: id(900 + STORES.indexOf(part.store)),
    storeName: part.store,
    subtotal: money('2000'),
    shipping: money('500'),
    discount: money('0'),
    shippingDiscount: money('0'),
    shippingGross: money('500'),
    tax: money('182'),
    total: money('2500'),
    fulfilment:
      part.stage === 'delivered' ? 'delivered' : part.stage === 'shipped' ? 'shipped' : 'to-ship',
    carrier: null,
    trackingRef: null,
    shippedAt: null,
    deliveredAt: null,
    deliveryMethod: part.method ?? 'scheduled',
    deliveryWindowStart: null,
    deliveryWindowEnd: null,
    acceptedAt: null,
    readyAt: null,
    deliveryAttention: part.attention ?? null,
    cancelledAt: null,
    lines: Array.from({ length: (order.n % 3) + 1 }, (_, k) => ({
      lineId: id(order.n * 100 + index * 10 + k),
      offerId: id(700 + k),
      variantId: id(800 + k),
      quantity: 1,
      unitPrice: money('1000'),
      lineAmount: money('1000'),
      discount: money('0'),
      taxInclusive: true,
      taxRateBps: 1000,
      tax: money('91'),
      productName: ['Zam Zam dates', 'Halal beef mince', 'Saffron 1 g'][k] ?? 'Item',
      variantLabel: null,
      // Odd lines carry a photo (the run script serves one), even ones the package tile.
      ...(k % 2 === 0 ? { productId: id(600 + k), primaryImageId: id(650 + k) } : {}),
    })),
  })),
  parts: order.parts.map((part, index) => ({
    sellerOrderId: id(order.n * 10 + index),
    reference: `MP-7K3D-9Q${String(order.n).padStart(2, '0')}-${index + 1}`,
    sellerId: id(900 + STORES.indexOf(part.store)),
    storeName: part.store,
    stage: part.stage,
    deliveryMethod: part.method ?? 'scheduled',
    deliveryAttention: part.attention ?? null,
    costOverCap: part.costOverCap ?? false,
    acceptBy: part.acceptBy ?? null,
    collectBy: part.collectBy ?? null,
  })),
  nextDeadline:
    order.parts
      .map((p) => p.acceptBy ?? p.collectBy)
      .filter(Boolean)
      .sort()[0] ?? null,
  actions: ['open', 'copy-number'],
});

const countOf = (chip: string) =>
  ORDERS.filter((o) => o.parts.some(CHIP_OF[chip] ?? (() => false))).length;
const stages = {
  all: ORDERS.length,
  'needs-action': ORDERS.filter((o) =>
    o.parts.some((p) =>
      ['awaiting-acceptance', 'pickup-waiting', 'courier-problems', 'cost-over-cap'].some((c) =>
        CHIP_OF[c]!(p),
      ),
    ),
  ).length,
  'in-progress': 5,
  closed: 3,
  'awaiting-acceptance': countOf('awaiting-acceptance'),
  'pickup-waiting': countOf('pickup-waiting'),
  'courier-problems': countOf('courier-problems'),
  'cost-over-cap': countOf('cost-over-cap'),
  'awaiting-payment': 1,
  'to-prepare': countOf('to-prepare'),
  ready: countOf('ready'),
  shipped: countOf('shipped'),
  delivered: countOf('delivered'),
  cancelled: 2,
  refunded: 0,
};

const view = new URLSearchParams(location.search).get('view') ?? 'needs';
window.fetch = ((input: string) => {
  const url = new URL(input, 'http://x');
  const path = url.pathname.replace(/^\/api\//, '');
  if (path === 'ordering/admin/saved-filters') {
    return Promise.resolve(
      new Response(
        JSON.stringify({
          items: [
            {
              id: id(700),
              listKey: 'admin.ordering.orders',
              name: 'Brisbane pickups',
              visibility: 'me',
              payload: { v: 1, tab: 'pickup-waiting' },
              ownedByMe: true,
              canManage: true,
              createdAt: '2026-12-01T00:00:00Z',
              updatedAt: '2026-12-01T00:00:00Z',
            },
          ],
          canShare: true,
          limits: { perOwner: 50, shared: 20 },
        }),
        { status: 200 },
      ),
    );
  }
  if (path !== 'ordering/admin/orders') {
    return Promise.resolve(new Response('{"code":"not-found"}', { status: 404 }));
  }
  const stage = url.searchParams.get('stage');
  const test = stage === null ? null : CHIP_OF[stage];
  const rows = ORDERS.filter((o) =>
    test === null || test === undefined ? true : o.parts.some(test),
  ).map(row);
  return Promise.resolve(
    new Response(
      JSON.stringify({
        orders: rows,
        nextCursor: null,
        counts: { pendingPayment: 1, confirmed: 6, cancelled: 1 },
        stages,
        total: rows.length,
        paging: 'pages',
        hasNext: false,
        page: 1,
        pageSize: 25,
        searchCapped: false,
        searchScope: null,
      }),
      { status: 200 },
    ),
  );
}) as typeof fetch;

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      <OrdersList
        paging="pages"
        accountId={id(99)}
        marketId="AU"
        csrfToken="tok"
        zone="Australia/Brisbane"
        title={messages.orders.title}
        opened={view === 'all'}
      />
    </main>
  </NextIntlClientProvider>,
);
