import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import './shots.css';
import { AccountArea } from '../../src/account/account-area.tsx';
import { accountOrderOf } from '../../src/account/live-orders.ts';
import { OrderDetails } from '../../src/account/order-details.tsx';
import { AccountOrders } from '../../src/account/orders.tsx';
import { AccountReviews } from '../../src/account/reviews.tsx';
import { ReviewReminder } from '../../src/reviews/review-reminder.tsx';
import '../../src/reviews/reviews.css';
import { StoreProvider } from '../../src/shell/store-context.tsx';
import { loadAccount } from '../../src/storefront/source.ts';
import type { AccountOrder } from '../../src/storefront/types.ts';

// Reviews v2 phase 5b for review: ?v=tab (To review), form (one order's form opened by a link
// with stars), orders (pending card), order (How was it?), banner (the reminder). Mock data only.
const view = new URLSearchParams(location.search).get('v') ?? 'tab';
const SELLER = '0190a000-0000-7000-8000-0000000000a1';
const SO = '0190a000-0000-7000-8000-0000000000b1';
const ORDER = '0190a000-0000-7000-8000-0000000000c1';
const VARIANT = '0190a000-0000-7000-8000-0000000000d1';
const items = [
  [
    '0190a000-0000-7000-8000-0000000000e1',
    '0190a000-0000-7000-8000-0000000000f1',
    'Lamb mince 500 g',
  ],
  [
    '0190a000-0000-7000-8000-0000000000e2',
    '0190a000-0000-7000-8000-0000000000f2',
    'Basmati rice 5 kg',
  ],
  ['0190a000-0000-7000-8000-0000000000e3', '0190a000-0000-7000-8000-0000000000f3', 'Saffron 1 g'],
] as const;
const aud = (amount: string) => ({ amount, currency: 'AUD' });
const order = accountOrderOf(
  {
    orderId: ORDER,
    reference: 'MP-7K3D-9QXA',
    status: 'confirmed',
    confirmedAt: '2026-12-01T23:30:00.000Z',
    tax: aud('341'),
    sellerNotes: {},
    sellerOrders: [
      {
        sellerOrderId: SO,
        sellerId: SELLER,
        reference: 'MP-7K3D-9QXA-1',
        storeName: 'Tehran Grocer',
        fulfilment: 'delivered',
        deliveredAt: '2026-12-03T00:00:00.000Z',
        deliveryMethod: 'instant',
        shipping: aud('750'),
        lines: items.map(([, offerId, productName]) => ({
          offerId,
          variantId: VARIANT,
          quantity: 1,
          unitPrice: aud('1250'),
          productName,
          variantLabel: null,
        })),
      },
    ],
  },
  { unnamedItem: 'Item', unnamedSeller: 'Seller' },
  '',
) as AccountOrder;
const toReview = {
  products: items.map(([productId, offerId]) => ({
    productId,
    offerId,
    sellerId: SELLER,
    sellerOrderId: SO,
    deliveredAt: '2026-12-03T00:00:00.000Z',
    windowEndsAt: '2027-02-01T00:00:00.000Z',
  })),
  sellerOrders: [
    {
      sellerOrderId: SO,
      sellerId: SELLER,
      deliveredAt: '2026-12-03T00:00:00.000Z',
      windowEndsAt: '2027-02-01T00:00:00.000Z',
    },
  ],
  quickTags: {
    offered: ['fresh', 'well-packed', 'arrived-cold', 'good-value', 'would-buy-again'],
    max: 3,
  },
  photos: { max: 3 },
};
globalThis.fetch = (input: RequestInfo | URL) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const json = (status: number, body: object) =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );
  if (url.includes('identity/customer/session'))
    return json(200, {
      accountId: 'a1',
      email: 'ali@example.com',
      displayName: 'Ali',
      csrfToken: 't',
    });
  if (url.includes('reviews/me/to-review')) return json(200, toReview);
  if (url.endsWith('reviews/me')) return json(200, { reviews: [], sellerRatings: [] });
  if (url.includes('customers/me/addresses')) return json(200, { addresses: [], limit: 10 });
  if (url.includes('cart/saved')) return json(200, { items: [] });
  if (url.endsWith('/api/cart')) return json(200, { groups: [], lineCount: 0 });
  return json(404, {});
};
sessionStorage.clear();

async function start() {
  const sample = await loadAccount();
  const source = { ...sample, live: true, orders: [order] };
  const page =
    view === 'orders' ? (
      <AccountOrders />
    ) : view === 'order' ? (
      <OrderDetails reference={ORDER} order={order} />
    ) : (
      <AccountReviews />
    );
  createRoot(document.getElementById('root')!).render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider live initialLiveCart={null}>
        <main style={{ maxWidth: 1080, margin: '0 auto', padding: 16 }}>
          {view === 'banner' ? (
            <>
              <ReviewReminder />
              <h1>Fresh this week</h1>
              <p>The rest of the home page.</p>
            </>
          ) : (
            <AccountArea source={source}>{page}</AccountArea>
          )}
        </main>
      </StoreProvider>
    </NextIntlClientProvider>,
  );
}
void start();
