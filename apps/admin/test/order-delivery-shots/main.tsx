import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { OrderDetail } from '../../src/orders/order-detail.tsx';
import type { AdminOrderDetail, OrderDelivery, SellerPart } from '../../src/orders/types.ts';

const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const money = (amount: string) => ({ amount, currency: 'AUD' });
const line = (n: number, name: string, price: string) => ({
  lineId: id(100 + n),
  offerId: id(200 + n),
  variantId: id(300 + n),
  quantity: 1,
  unitPrice: money(price),
  lineAmount: money(price),
  discount: money('0'),
  taxInclusive: true,
  taxRateBps: 1000,
  tax: money('182'),
  productName: name,
  variantLabel: null,
});
const part = (n: number, store: string, over: Partial<SellerPart> = {}): SellerPart => ({
  sellerOrderId: id(10 + n),
  reference: `MP-7K3D-9QXA-${n}`,
  sellerId: id(900 + n),
  storeName: store,
  subtotal: money('4200'),
  shipping: money('990'),
  discount: money('0'),
  shippingDiscount: money('0'),
  shippingGross: money('990'),
  tax: money('382'),
  total: money('5190'),
  fulfilment: 'shipped',
  carrier: 'Uber Direct',
  trackingRef: 'del_8f3a',
  shippedAt: '2026-12-04T01:48:00.000Z',
  deliveredAt: null,
  deliveryMethod: 'same_day',
  deliveryWindowStart: null,
  deliveryWindowEnd: null,
  acceptedAt: '2026-12-04T01:05:00.000Z',
  readyAt: '2026-12-04T01:31:00.000Z',
  deliveryAttention: null,
  cancelledAt: null,
  lines: [line(n, n === 1 ? 'Lamb shoulder, 1 kg' : 'Medjool dates, 500 g', '4200')],
  ...over,
});
const parts = [
  part(1, 'Al Noor Butchery', { fulfilment: 'shipped', deliveryAttention: 'carrier-exception' }),
  part(2, 'Sunrise Dates', { fulfilment: 'shipped' }),
  part(3, 'Brisbane Halal Meats', {
    deliveryMethod: 'pickup',
    carrier: null,
    trackingRef: null,
    fulfilment: 'ready',
  }),
];
const order: AdminOrderDetail = {
  orderId: id(1),
  reference: 'MP-7K3D-9QXA',
  status: 'confirmed',
  cancelReason: null,
  paymentState: 'captured',
  total: money('15570'),
  tax: money('1146'),
  createdAt: '2026-12-04T01:00:00.000Z',
  confirmedAt: '2026-12-04T01:02:00.000Z',
  cancelledAt: null,
  payBy: null,
  sellerOrders: parts,
  accountId: id(500),
  customer: { displayName: 'Amira Haddad', email: 'amira@example.com' },
  paymentIntentId: 'pi_123',
  taxStrategyId: null,
  refunds: [],
  refundsEnabled: true,
};
const delivery: OrderDelivery = {
  available: true,
  parts: [
    {
      sellerOrderId: parts[0]!.sellerOrderId,
      fleet: 'uber_direct',
      progress: 'exception',
      carrierStatus: 'DELIVERY_FAILED',
      carrierReference: 'del_8f3a21c7',
      trackingUrl: 'https://track.example/del_8f3a21c7',
      proofOfDelivery: false,
      bookedAt: '2026-12-04T01:31:00.000Z',
      updatedAt: '2026-12-04T02:20:00.000Z',
      lastPolledAt: null,
      fleetCost: {
        chargedFleet: 'mondapac_drive',
        bookedFleet: 'uber_direct',
        chargedQuote: money('990'),
        bookedPrice: money('1240'),
        absorbed: money('250'),
        capMinor: 300,
        overCap: false,
      },
      feesPaid: money('150'),
    },
    {
      sellerOrderId: parts[1]!.sellerOrderId,
      fleet: 'mondapac_drive',
      progress: 'picked-up',
      carrierStatus: 'PICKED_UP',
      carrierReference: 'md_5521',
      trackingUrl: 'https://track.example/md_5521',
      proofOfDelivery: false,
      bookedAt: '2026-12-04T01:32:00.000Z',
      updatedAt: '2026-12-04T01:50:00.000Z',
      lastPolledAt: '2026-12-04T02:00:00.000Z',
      fleetCost: null,
      feesPaid: null,
    },
  ],
};

const mode = new URLSearchParams(location.search).get('mode') ?? 'default';
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <div className="mx-auto max-w-6xl p-4">
      <OrderDetail
        order={order}
        canViewCustomer
        canRefund={false}
        auditLog
        canNote={false}
        notes={[]}
        delivery={mode === 'hidden' ? { available: false, parts: [] } : delivery}
        csrfToken="csrf"
      />
    </div>
  </NextIntlClientProvider>,
);
