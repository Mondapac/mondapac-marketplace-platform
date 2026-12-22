import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import './shots.css';
import { ServiceCardView } from '../../src/assistant/service-card-views.tsx';
import { serviceCardOf, type ServiceCard } from '../../src/assistant/service-cards.ts';

// Stage 4 buyer service cards for review (S4-F): mock cards inside the opened widget panel.
// ?dir=rtl mirrors the page. Mock data only; not part of CI.
const dir = new URLSearchParams(location.search).get('dir') === 'rtl' ? 'rtl' : 'ltr';
document.documentElement.setAttribute('dir', dir);
const SELLER = '0190a4b0-0000-7000-8000-0000000000a1';
const card = (body: Record<string, unknown>): ServiceCard => {
  const parsed = serviceCardOf(body);
  if (parsed === null) throw new Error(String(body.kind));
  return parsed;
};
const offer = (n: number, extra: object) => ({
  promotionId: `0190a4b0-0000-7000-8000-0000000000c${n}`,
  reward: { kind: 'percent', bps: 1000 },
  cap: null,
  minSpend: null,
  endsAt: '2027-01-05T13:59:00Z',
  timeZone: 'Australia/Brisbane',
  audience: 'everyone',
  oncePerCustomer: false,
  limitedAreas: false,
  limitedItems: false,
  ...extra,
});
const turns: { said: string; cards: ServiceCard[] }[] = [
  {
    said: 'Here is what I found for that postcode.',
    cards: [
      card({
        kind: 'delivery-area',
        postcode: '4000',
        delivers: true,
        areaName: 'Greater Brisbane',
        store: { slug: 'farm-fresh', name: 'Farm Fresh Halal Butchery', serves: true },
      }),
      card({
        kind: 'delivery-area',
        postcode: '2000',
        delivers: false,
        areaName: null,
        store: null,
      }),
    ],
  },
  {
    said: 'These are the published ratings.',
    cards: [
      card({
        kind: 'rating',
        subject: 'product',
        id: '0190a4b0-0000-7000-8000-0000000000b1',
        count: 128,
        averageTimes100: 446,
        histogram: [2, 3, 9, 30, 84],
        shown: true,
      }),
      card({
        kind: 'rating',
        subject: 'seller',
        id: SELLER,
        count: 3,
        averageTimes100: null,
        histogram: null,
        shown: false,
      }),
    ],
  },
  {
    said: 'These offers are on now.',
    cards: [
      card({
        kind: 'offers',
        sellerId: null,
        offers: [
          offer(1, {
            minSpend: { amount: '5000', currency: 'AUD' },
            cap: { amount: '2000', currency: 'AUD' },
          }),
          offer(2, {
            reward: { kind: 'fixed', amount: { amount: '1000', currency: 'AUD' } },
            endsAt: null,
            audience: 'first-order',
            oncePerCustomer: true,
          }),
          offer(3, {
            reward: { kind: 'percent', bps: 1250 },
            limitedAreas: true,
            limitedItems: true,
          }),
        ],
      }),
    ],
  },
  {
    said: 'Here are your latest orders.',
    cards: [
      card({
        kind: 'order-status',
        reference: null,
        orders: [
          {
            orderId: '0190a4b0-0000-7000-8000-0000000000d1',
            reference: 'MP-7K2Q-X9AB',
            status: 'confirmed',
            placedAt: '2026-12-20T01:00:00Z',
            parts: [
              {
                sellerId: SELLER,
                storeName: 'Farm Fresh Halal Butchery',
                stage: 'shipped',
                deliveryMethod: 'instant',
              },
              {
                sellerId: SELLER,
                storeName: 'Brisbane Spice House',
                stage: 'ready',
                deliveryMethod: 'pickup',
              },
            ],
          },
          {
            orderId: '0190a4b0-0000-7000-8000-0000000000d2',
            reference: 'MP-3MTV-8QZC',
            status: 'cancelled',
            placedAt: '2026-12-12T03:00:00Z',
            parts: [
              {
                sellerId: SELLER,
                storeName: 'Corner Bakery',
                stage: 'cancelled',
                deliveryMethod: 'scheduled',
              },
            ],
          },
        ],
      }),
      card({ kind: 'order-status', reference: 'MP-0000-0000', orders: [] }),
    ],
  },
];
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en" messages={messages} timeZone="Australia/Brisbane">
    <main>
      <div className="asw" data-open="true">
        <div className="aspanel">
          <div className="aslog">
            {turns.map((turn, at) => (
              <div className="asm a" key={at}>
                <div className="asb">{turn.said}</div>
                {turn.cards.map((c, n) => (
                  <ServiceCardView key={n} card={c} />
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
    </main>
  </NextIntlClientProvider>,
);
