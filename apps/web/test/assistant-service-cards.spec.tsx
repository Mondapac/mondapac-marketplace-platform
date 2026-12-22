// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it } from 'vitest';
import messages from '../messages/en.json';
import { cardOf, replyOf } from '../src/assistant/assistant.ts';
import { ServiceCardView } from '../src/assistant/service-card-views.tsx';
import { serviceCardOf, type ServiceCard } from '../src/assistant/service-cards.ts';

// The buyer service cards of the assistant (stage 4, S4-F): every field is checked on its own, and
// the widget shows only what the card holds. Links are built from checked ids and slugs.

const SELLER = '0190a4b0-0000-7000-8000-0000000000a1';
const PRODUCT = '0190a4b0-0000-7000-8000-0000000000b1';
const PROMOTION = '0190a4b0-0000-7000-8000-0000000000c1';
const PROMOTION_2 = '0190a4b0-0000-7000-8000-0000000000c2';
const ORDER = '0190a4b0-0000-7000-8000-0000000000d1';

afterEach(cleanup);

const wrap = (card: ServiceCard, locale = 'en') =>
  render(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      <ServiceCardView card={card} />
    </NextIntlClientProvider>,
  );

const parse = (body: Record<string, unknown>): ServiceCard => {
  const card = serviceCardOf(body);
  if (card === null) throw new Error('card dropped');
  return card;
};

const area = (extra: object = {}) => ({
  kind: 'delivery-area',
  postcode: '4000',
  delivers: true,
  areaName: 'Greater Brisbane',
  store: null,
  ...extra,
});

const offer = (extra: object = {}) => ({
  promotionId: PROMOTION,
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

const order = (extra: object = {}) => ({
  orderId: ORDER,
  reference: 'MP-7K2Q-X9AB',
  status: 'confirmed',
  placedAt: '2026-12-20T01:00:00Z',
  parts: [
    { sellerId: SELLER, storeName: 'Farm Fresh', stage: 'preparing', deliveryMethod: 'instant' },
  ],
  ...extra,
});

describe('delivery area card', () => {
  it('says whether the Market delivers to the postcode, with no fee or time', () => {
    wrap(parse(area()));
    expect(screen.getByText(/We deliver to/).textContent).toBe('We deliver to 4000.');
    expect(screen.getByText('Area: Greater Brisbane')).toBeTruthy();
    expect(screen.getByText(/delivery fee and times show in your cart/)).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('says the store does not serve a postcode outside the Market, whatever the card claims', () => {
    const card = parse(
      area({ delivers: false, store: { slug: 'farm-fresh', name: 'Farm Fresh', serves: true } }),
    );
    wrap(card);
    expect(screen.getByText(/do not deliver to/).textContent).toBe('We do not deliver to 4000.');
    expect(screen.getByText('Farm Fresh does not deliver there.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open the store' }).getAttribute('href')).toBe(
      '/s/farm-fresh',
    );
  });

  it('says yes without an area line when the area name is unreadable', () => {
    wrap(parse(area({ areaName: null })));
    expect(screen.getByText(/We deliver to/)).toBeTruthy();
    expect(screen.queryByText(/^Area:/)).toBeNull();
  });

  it.each([
    ['a store with no slug', { store: { name: 'X', serves: true } }],
    ['a slug that bends the path', { store: { slug: '../admin', name: 'X', serves: true } }],
    ['a postcode with markup', { postcode: '<b>4000' }],
    ['a postcode with two spaces', { postcode: 'SW1A  1AA' }],
    ['no delivers flag', { delivers: 'yes' }],
  ])('drops a card with %s', (_, extra) => {
    expect(serviceCardOf(area(extra))).toBeNull();
  });
});

describe('rating card', () => {
  const rating = (extra: object = {}) => ({
    kind: 'rating',
    subject: 'product',
    id: PRODUCT,
    count: 12,
    averageTimes100: 433,
    histogram: [0, 1, 1, 3, 7],
    shown: true,
    ...extra,
  });

  it('shows the average, the count and one bar per star, from the card only', () => {
    wrap(parse(rating()));
    expect(screen.getByText('4.3 out of 5 stars')).toBeTruthy();
    expect(screen.getByText('12 reviews')).toBeTruthy();
    const bars = within(screen.getByRole('list', { name: 'Ratings by stars' })).getAllByRole(
      'listitem',
    );
    expect(bars.map((bar) => bar.textContent)).toEqual([
      '5 stars7',
      '4 stars3',
      '3 stars1',
      '2 stars1',
      '1 star0',
    ]);
  });

  it('says "not enough ratings yet" for a store below the minimum, with no number', () => {
    wrap(
      parse(rating({ subject: 'seller', shown: false, averageTimes100: null, histogram: null })),
    );
    expect(screen.getByText('Not enough ratings yet.')).toBeTruthy();
    expect(screen.queryByText(/out of 5/)).toBeNull();
  });

  it('shows the average without bars when the card has no breakdown', () => {
    wrap(parse(rating({ histogram: null })));
    expect(screen.getByText('4.3 out of 5 stars')).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Ratings by stars' })).toBeNull();
  });

  it('shows no number when the average is outside 1 to 5 stars', () => {
    wrap(parse(rating({ averageTimes100: 900 })));
    expect(screen.getByText('No reviews yet.')).toBeTruthy();
  });
});

describe.each([
  ['AU', 'AUD', 'Australia/Brisbane', 'en-AU', /\$5\.00 off/],
  ['synthetic market', 'NZD', 'Pacific/Auckland', 'en-NZ', /\$5\.00 off/],
])('offers card (%s)', (_, currency, timeZone, locale, fixed) => {
  it('writes each offer with its conditions and its end in the Market zone', () => {
    const card = parse({
      kind: 'offers',
      sellerId: null,
      offers: [
        offer({ timeZone, minSpend: { amount: '5000', currency } }),
        offer({
          promotionId: PROMOTION_2,
          reward: { kind: 'fixed', amount: { amount: '500', currency } },
          endsAt: null,
          audience: 'first-order',
          oncePerCustomer: true,
          limitedItems: true,
        }),
      ],
    });
    wrap(card, locale);
    const lines = screen.getAllByRole('listitem').map((line) => line.textContent ?? '');
    expect(lines[0]).toMatch(/^10% off · on orders of .*50\.00 or more/);
    expect(lines[0]).toMatch(/Ends 5 Jan 2027|Ends 6 Jan 2027|Ends Jan [56], 2027/);
    expect(lines[1]).toMatch(fixed);
    expect(lines[1]).toContain('first order only · once per customer · selected items only');
    expect(lines[1]).not.toContain('Ends');
    expect(screen.getByText(/No code needed/)).toBeTruthy();
  });

  it('drops an offer whose minimum spend is unreadable instead of hiding the condition', () => {
    const card = parse({
      kind: 'offers',
      sellerId: SELLER,
      offers: [offer({ minSpend: { amount: '-1', currency } })],
    });
    expect(card.kind === 'offers' && card.offers).toEqual([]);
    wrap(card, locale);
    expect(screen.getByText('Offers for this store')).toBeTruthy();
    expect(screen.getByText('There are no offers right now.')).toBeTruthy();
  });
});

describe('order status card', () => {
  it('links each order to its own page and words each store part', () => {
    wrap(
      parse({
        kind: 'order-status',
        reference: null,
        orders: [
          order({
            parts: [
              {
                sellerId: SELLER,
                storeName: 'Farm Fresh',
                stage: 'ready',
                deliveryMethod: 'pickup',
              },
              { sellerId: SELLER, storeName: null, stage: 'shipped', deliveryMethod: 'instant' },
            ],
          }),
        ],
      }),
    );
    expect(screen.getByRole('link', { name: 'MP-7K2Q-X9AB' }).getAttribute('href')).toBe(
      `/account/orders/${ORDER}`,
    );
    expect(screen.getByText('Ready to collect')).toBeTruthy();
    expect(screen.getByText('On the way')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'See all orders' }).getAttribute('href')).toBe(
      '/account/orders',
    );
  });

  it('shows every part of a cancelled order as cancelled', () => {
    wrap(
      parse({ kind: 'order-status', reference: null, orders: [order({ status: 'cancelled' })] }),
    );
    expect(screen.getByText('Cancelled')).toBeTruthy();
    expect(screen.queryByText('Being prepared')).toBeNull();
  });

  it('says no order of theirs has the number asked', () => {
    wrap(parse({ kind: 'order-status', reference: 'MP-0000-0000', orders: [] }));
    expect(screen.getByText(/None of your orders/).textContent).toBe(
      'None of your orders has the number MP-0000-0000.',
    );
  });

  it.each([
    ['an order id that is not a UUID', { orderId: '../../admin' }],
    ['a reference with markup', { reference: '<img src=x>' }],
    ['an unknown status', { status: 'refunded' }],
  ])('drops an order with %s', (_, extra) => {
    const card = parse({ kind: 'order-status', reference: null, orders: [order(extra)] });
    expect(card.kind === 'order-status' && card.orders).toEqual([]);
  });
});

describe('in a reply', () => {
  it('keeps service cards apart from the other cards and knows the orders sign-in notice', () => {
    const body = [
      'event: conversation\ndata: {"id":"c1"}',
      `event: card\ndata: ${JSON.stringify(area())}`,
      'event: card\ndata: {"kind":"page","page":"account","categoryId":null}',
      'event: notice\ndata: {"code":"orders-sign-in"}',
      'event: done\ndata: {}',
    ].join('\n\n');
    const reply = replyOf(body);
    expect(reply?.services.map((card) => card.kind)).toEqual(['delivery-area']);
    expect(reply?.pages.map((card) => card.page)).toEqual(['account']);
    expect(reply?.notices).toEqual(['orders-sign-in']);
    expect(cardOf({ kind: 'rating', subject: 'store', id: PRODUCT })).toBeNull();
  });
});
