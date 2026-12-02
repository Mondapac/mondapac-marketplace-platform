import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { SellerOrders } from '../../src/orders/seller-orders.tsx';
import type { OrderStage, SellerOrderPage, SellerOrderRow } from '../../src/orders/types.ts';

const aud = (amount: string) => ({ amount, currency: 'AUD' });
const now = Date.now();
const iso = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
let n = 0;
const row = (
  stage: OrderStage,
  actions: string[],
  over: Partial<SellerOrderRow> = {},
): SellerOrderRow => {
  n += 1;
  const hex = n.toString(16).padStart(2, '0');
  return {
    sellerOrderId: `0190a000-0000-7000-8000-0000000000${hex}`,
    reference: `MP-7K3D-9QX${String.fromCharCode(64 + n)}-1`,
    orderId: `0190a000-0000-7000-8000-0000000001${hex}`,
    paidAt: iso(-20 * n),
    subtotal: aud('3000'),
    shipping: aud('500'),
    discount: aud('0'),
    shippingDiscount: aud('0'),
    total: aud(String(2000 + n * 735)),
    fulfilment: stage === 'shipped' || stage === 'delivered' ? stage : 'to-ship',
    carrier: null,
    trackingRef: null,
    shippedAt: null,
    deliveredAt: null,
    deliveryMethod: n % 3 === 0 ? 'pickup' : n % 3 === 1 ? 'instant' : 'scheduled',
    deliveryWindowStart: null,
    deliveryWindowEnd: null,
    readyAt: stage === 'ready' ? iso(-5) : null,
    acceptedAt: stage === 'awaiting-acceptance' ? null : iso(-10),
    acceptBy: stage === 'awaiting-acceptance' ? iso(n === 1 ? 6 : 24) : null,
    stage,
    cancelKind: stage === 'rejected' ? 'seller-rejected' : null,
    rejectReason: stage === 'rejected' ? 'unavailable' : null,
    cancelledAt: stage === 'rejected' ? iso(-30) : null,
    deliveryAttention: null,
    pickup: null,
    lines: [
      {
        lineId: `0190a000-0000-7000-8000-0000000002${hex}`,
        offerId: '0190a000-0000-7000-8000-0000000000d1',
        variantId: '0190a000-0000-7000-8000-0000000000e1',
        productName: 'Aged Basmati Rice',
        variantLabel: '5 kg',
        quantity: 1 + (n % 3),
        unitPrice: aud('1500'),
        lineAmount: aud('3000'),
        discount: aud('0'),
        taxInclusive: true,
      },
    ],
    actions,
    ...over,
  };
};
const NEW = ['open', 'packing-slip', 'copy-number', 'accept', 'reject'];
const byStage: Record<string, SellerOrderRow[]> = {
  'awaiting-acceptance': [row('awaiting-acceptance', NEW), row('awaiting-acceptance', NEW)],
  preparing: [row('preparing', ['open', 'ready', 'report-unavailable'])],
  ready: [row('ready', ['open', 'hand-over'])],
  shipped: [row('shipped', ['open'])],
  delivered: [row('delivered', ['open']), row('delivered', ['open'])],
  closed: [row('rejected', ['open'])],
};
const counts = {
  toShip: 4,
  awaitingAcceptance: 2,
  preparing: 1,
  ready: 1,
  cancelled: 1,
  shipped: 1,
  delivered: 2,
};
const pageOf = (status: string | null): SellerOrderPage => ({
  sellerOrders: status === null ? Object.values(byStage).flat() : (byStage[status] ?? []),
  nextCursor: null,
  counts,
  total: null,
  paging: 'prev-next',
  hasNext: false,
  page: 1,
  pageSize: 25,
});
globalThis.fetch = (input: string | URL | Request) => {
  const url = new URL(
    typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    location.href,
  );
  const body = url.pathname.includes('saved-filters')
    ? { items: [], canShare: false, limits: { perOwner: 50, shared: 20 } }
    : pageOf(url.searchParams.get('status'));
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }),
  );
};
const view = new URLSearchParams(location.search).get('view') === 'board' ? 'board' : 'table';
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
    <main className="p-4 sm:p-6">
      <SellerOrders initial={pageOf('awaiting-acceptance')} initialView={view} />
    </main>
  </NextIntlClientProvider>,
);
