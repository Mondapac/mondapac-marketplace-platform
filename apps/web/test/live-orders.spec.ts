import { describe, expect, it } from 'vitest';
import {
  accountOrderOf,
  accountOrdersOf,
  isOrderId,
  orderTabCountsOf,
  shipToLine,
  withPickupAddresses,
} from '../src/account/live-orders.ts';
import { photoUrlBuilder } from '../src/storefront/photos.ts';
import { orderTotals } from '../src/account/account-state.tsx';

// The buyer's real orders as the account pages show them, for two Markets (AUD and a synthetic
// zero-decimal currency): only paid orders, each field checked on its own.

const ORDER = '3F2504E0-4F89-41D3-9A0C-0305E82C3301';
const OFFER = '0f8fad5b-d9cb-469f-a165-70867728950e';
const VARIANT = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const SELLER = '886313e1-3b8a-5372-9b90-0c9aee199e5d';
const SELLER_B = '16fd2706-8baf-433b-82eb-8c7fada847da';
const CATEGORY = '5d1c2f3a-8b7e-4c6d-9a0b-1e2f3a4b5c6d';
const LABELS = { unnamedItem: 'Item no longer listed', unnamedSeller: 'Seller' };

const money = (amount: string, currency: string) => ({ amount, currency });

function orderBody(currency: string, extra: object = {}) {
  const line = (productName: string | null, variantLabel: string | null) => ({
    offerId: OFFER,
    variantId: VARIANT,
    quantity: 2,
    unitPrice: money('1250', currency),
    productName,
    variantLabel,
    categoryId: CATEGORY,
  });
  return {
    orderId: ORDER,
    reference: 'MP-7K3D-9QXA',
    status: 'confirmed',
    confirmedAt: '2026-10-20T23:30:00.000Z',
    tax: money('341', currency),
    sellerNotes: { [SELLER]: 'Ring twice' },
    sellerOrders: [
      {
        sellerId: SELLER,
        reference: 'MP-7K3D-9QXA-1',
        storeName: 'Halal Corner',
        fulfilment: 'delivered',
        deliveredAt: '2026-10-22T02:00:00.000Z',
        deliveryMethod: 'instant',
        shipping: money('750', currency),
        lines: [line('Lamb mince', '500 g')],
      },
      {
        sellerId: SELLER_B,
        reference: 'MP-7K3D-9QXA-2',
        storeName: null,
        fulfilment: 'to-ship',
        deliveredAt: null,
        deliveryMethod: 'pickup',
        shipping: money('0', currency),
        lines: [line(null, null)],
      },
    ],
    ...extra,
  };
}

describe.each([
  ['AU', 'AUD'],
  ['ZZ', 'JPY'],
])('the photos of an order in %s', (market, currency) => {
  const PRODUCT = '0190a000-0000-7000-8000-0000000000e1';
  const IMAGE = '0190a000-0000-7000-8000-0000000000f1';
  const photo = photoUrlBuilder('https://img.example.com', market);
  const withPhoto = (extra: object) => {
    const body = orderBody(currency);
    const [first, ...rest] = body.sellerOrders;
    const lines = first!.lines.map((line) => ({ ...line, ...extra }));
    return { ...body, sellerOrders: [{ ...first!, lines }, ...rest] };
  };
  const urls = (body: unknown, build = photo) =>
    accountOrderOf(body, LABELS, '', {}, build)?.parts.map((part) => part.lines[0]?.imageUrl);
  const real = { productId: PRODUCT, primaryImageId: IMAGE };
  const url = `https://img.example.com/catalog/public-images/${market}/${PRODUCT}/${IMAGE}/thumb`;

  it("shows each line's product photo, in the order and in the list", () => {
    expect(urls(withPhoto(real))).toEqual([url, undefined]);
    const listed = accountOrdersOf({ orders: [withPhoto(real)] }, LABELS, {}, photo);
    expect(listed?.[0]?.parts[0].lines[0]?.imageUrl).toBe(url);
  });

  it('keeps the order, without a photo, when there is none or it cannot be read', () => {
    expect(urls(withPhoto({ productId: PRODUCT, primaryImageId: null }))).toEqual([
      undefined,
      undefined,
    ]);
    expect(urls(withPhoto({ productId: PRODUCT, primaryImageId: '../x' }))).toEqual([
      undefined,
      undefined,
    ]);
    expect(urls(withPhoto(real), null)).toEqual([undefined, undefined]);
  });
});

describe.each(['AUD', 'JPY'])('a paid order in %s', (currency) => {
  it('says what store credit and the card paid, and nothing for a card alone', () => {
    const paidWith = (credit: unknown, card: unknown) =>
      accountOrderOf(orderBody(currency, { storeCredit: credit, cardAmount: card }), LABELS);
    expect(paidWith(money('1000', currency), money('4750', currency))?.paid).toEqual({
      credit: { amount: 1000, currency },
      card: { amount: 4750, currency },
    });
    expect(paidWith(money('5750', currency), money('0', currency))?.paid?.card.amount).toBe(0);
    expect(paidWith(money('0', currency), money('5750', currency))).not.toHaveProperty('paid');
    // Credit the page cannot read is not shown wrong.
    expect(paidWith('ten', money('0', currency))).toBeNull();
    expect(paidWith(money('1000', currency), undefined)).toBeNull();
  });

  it('becomes the account order with its parts, names, notes and tax', () => {
    const order = accountOrderOf(orderBody(currency), LABELS, 'Jo Smith: 1 Main St, Kedron 4031');
    expect(order).toEqual({
      id: ORDER.toLowerCase(),
      reference: 'MP-7K3D-9QXA',
      placedOn: '2026-10-20',
      placedAt: '2026-10-20T23:30:00.000Z',
      status: 'in-progress',
      deliveredTo: 'Jo Smith: 1 Main St, Kedron 4031',
      includedTax: { amount: 341, currency },
      parts: [
        {
          sellerId: SELLER,
          reference: 'MP-7K3D-9QXA-1',
          sellerName: 'Halal Corner',
          status: 'delivered',
          deliveryMethod: 'instant',
          deliveredOn: '2026-10-22',
          deliveredAt: '2026-10-22T02:00:00.000Z',
          deliveryFee: { amount: 750, currency },
          note: 'Ring twice',
          lines: [
            {
              offerId: `${OFFER}:${VARIANT}`,
              name: 'Lamb mince, 500 g',
              category: '',
              quantity: 2,
              unitPrice: { amount: 1250, currency },
            },
          ],
        },
        {
          sellerId: SELLER_B,
          reference: 'MP-7K3D-9QXA-2',
          sellerName: 'Seller',
          status: 'paid',
          deliveryMethod: 'pickup',
          deliveryFee: { amount: 0, currency },
          lines: [expect.objectContaining({ name: 'Item no longer listed' })],
        },
      ],
    });
  });

  it('shows each line with the department of its category, else the general icon', () => {
    const order = accountOrderOf(orderBody(currency), LABELS, '', { [CATEGORY]: 'seafood' });
    expect(order?.parts.flatMap((part) => part.lines.map((line) => line.category))).toEqual([
      'seafood',
      'seafood',
    ]);
    const unknown = accountOrderOf(orderBody(currency), LABELS, '', { other: 'drinks' });
    expect(unknown?.parts.flatMap((part) => part.lines.map((line) => line.category))).toEqual([
      '',
      '',
    ]);
  });

  it('is delivered when every part is, and cancelled parts follow a cancelled order', () => {
    const delivered = orderBody(currency);
    delivered.sellerOrders[1] = { ...delivered.sellerOrders[0]!, sellerId: SELLER_B };
    expect(accountOrderOf(delivered, LABELS)?.status).toBe('delivered');
    const cancelled = accountOrderOf(orderBody(currency, { status: 'cancelled' }), LABELS);
    expect(cancelled?.status).toBe('cancelled');
    expect(cancelled?.parts.map((part) => part.status)).toEqual(['cancelled', 'cancelled']);
  });

  it('calls a paid part nobody has marked ready paid, and a ready one confirmed', () => {
    const base = orderBody(currency);
    const part = (readyAt: unknown) => ({
      ...base,
      sellerOrders: [{ ...base.sellerOrders[1]!, readyAt }],
    });
    const statusOf = (readyAt: unknown) =>
      accountOrderOf(part(readyAt), LABELS)?.parts.map((p) => p.status);
    expect(statusOf(undefined)).toEqual(['paid']);
    expect(statusOf(null)).toEqual(['paid']);
    expect(statusOf('2026-10-21T01:00:00.000Z')).toEqual(['confirmed']);
  });

  it('tells where an accepted flow part is from its stage, and keeps the old reading without one', () => {
    const base = orderBody(currency);
    const SELLER_ORDER = '6f1c2f4e-0d1b-4b43-9a53-2d2c5f2b9a10';
    const statusOf = (extra: object) =>
      accountOrderOf(
        {
          ...base,
          sellerOrders: [{ ...base.sellerOrders[1]!, sellerOrderId: SELLER_ORDER, ...extra }],
        },
        LABELS,
      )?.parts[0];
    expect(statusOf({ stage: 'awaiting-acceptance' })?.status).toBe('awaiting-acceptance');
    expect(statusOf({ stage: 'preparing', readyAt: null })?.status).toBe('preparing');
    expect(statusOf({ stage: 'ready', readyAt: '2026-10-21T01:00:00.000Z' })?.status).toBe(
      'confirmed',
    );
    // A stage the page does not know is read from readyAt, as before.
    expect(statusOf({ stage: 'unheard-of' })?.status).toBe('paid');
    // The part's id (the key of the buyer's cancel route) is kept; a malformed one is dropped.
    expect(statusOf({ stage: 'preparing' })?.sellerOrderId).toBe(SELLER_ORDER);
    expect(statusOf({ sellerOrderId: 'nope' })).not.toHaveProperty('sellerOrderId');
  });

  it('tells a rejected, an expired and a buyer-cancelled part apart', () => {
    const base = orderBody(currency);
    const cancelled = (cancelKind: unknown) =>
      accountOrderOf(
        {
          ...base,
          sellerOrders: [
            {
              ...base.sellerOrders[1]!,
              cancelledAt: '2026-10-21T01:00:00.000Z',
              cancelKind,
              stage: 'cancelled',
            },
          ],
        },
        LABELS,
      )?.parts[0];
    expect(cancelled('seller-rejected')).toMatchObject({
      status: 'rejected',
      cancelKind: 'seller-rejected',
    });
    expect(cancelled('expired')).toMatchObject({ status: 'expired', cancelKind: 'expired' });
    expect(cancelled('not-ready')).toMatchObject({ status: 'expired', cancelKind: 'not-ready' });
    expect(cancelled('uncollected')).toMatchObject({
      status: 'expired',
      cancelKind: 'uncollected',
    });
    expect(cancelled('customer')).toMatchObject({ status: 'cancelled', cancelKind: 'customer' });
    expect(cancelled('admin')?.status).toBe('cancelled');
    expect(cancelled('something-new')).toMatchObject({ status: 'cancelled' });
    expect(cancelled('something-new')).not.toHaveProperty('cancelKind');
  });

  it('puts the shop address on a part still to collect, and only there', () => {
    const base = orderBody(currency);
    const lines = ['12 Sample Street', 'Sunnybank QLD 4109'];
    const addressOf = (extra: object, answer: unknown) => {
      const order = accountOrderOf(
        { ...base, sellerOrders: [base.sellerOrders[0]!, { ...base.sellerOrders[1]!, ...extra }] },
        LABELS,
      )!;
      return withPickupAddresses(order, answer).parts.map((p) => p.pickupAddress);
    };
    const answer = (entry: unknown) => ({
      pickupAddresses: [{ sellerId: SELLER, lines: ['1 Never Shown Street'] }, entry],
    });
    const good = answer({ sellerId: SELLER_B.toUpperCase(), lines });
    expect(addressOf({}, good)).toEqual([undefined, lines]);
    // Collected, cancelled or not a pickup: never, whatever the API says.
    for (const over of [
      { fulfilment: 'delivered', deliveredAt: '2026-10-22T02:00:00.000Z' },
      { cancelledAt: '2026-10-21T02:00:00.000Z' },
      { deliveryMethod: 'instant' },
    ]) {
      expect(addressOf(over, good)).toEqual([undefined, undefined]);
    }
    // A failed read, or lines the page cannot show, says so; no entry (refunded) shows nothing.
    expect(addressOf({}, null)).toEqual([undefined, null]);
    expect(addressOf({}, answer({ sellerId: SELLER_B, lines: null }))).toEqual([undefined, null]);
    expect(addressOf({}, answer({ sellerId: SELLER_B, lines: ['x', 7] }))).toEqual([
      undefined,
      null,
    ]);
    expect(addressOf({}, { pickupAddresses: [] })).toEqual([undefined, undefined]);
  });

  it("puts the buyer's own pickup code on its ready pickup part only (BUG-050)", () => {
    const base = orderBody(currency);
    const ready = {
      ...base.sellerOrders[1]!,
      sellerId: SELLER_B.toUpperCase(),
      readyAt: '2026-10-21T01:00:00.000Z',
    };
    const code = { sellerId: SELLER_B, code: '0427', attemptsLeft: 5, locked: false };
    const pickupOf = (sellerOrders: object[], pickupCodes: unknown) =>
      accountOrderOf({ ...base, sellerOrders, pickupCodes }, LABELS)?.parts.map((p) => p.pickup);
    // Ready: the code, leading zero kept. Locked after five wrong tries: the code and the lock.
    expect(pickupOf([ready], [code])).toEqual([{ code: '0427', attemptsLeft: 5, locked: false }]);
    expect(pickupOf([ready], [{ ...code, attemptsLeft: 0, locked: true }])).toEqual([
      { code: '0427', attemptsLeft: 0, locked: true },
    ]);
    // Not ready yet, collected, cancelled, not a pickup part, or another seller's code: none.
    expect(pickupOf([{ ...ready, readyAt: null }], [code])).toEqual([undefined]);
    expect(
      pickupOf(
        [{ ...ready, fulfilment: 'delivered', deliveredAt: '2026-10-22T02:00:00.000Z' }],
        [code],
      ),
    ).toEqual([undefined]);
    expect(pickupOf([{ ...ready, cancelledAt: '2026-10-21T02:00:00.000Z' }], [code])).toEqual([
      undefined,
    ]);
    expect(pickupOf([{ ...ready, deliveryMethod: 'instant' }], [code])).toEqual([undefined]);
    expect(pickupOf([ready], [{ ...code, sellerId: SELLER }])).toEqual([undefined]);
    // A body without codes (the orders list) or with a malformed one still shows the order.
    expect(pickupOf([ready], undefined)).toEqual([undefined]);
    for (const bad of [
      { ...code, code: '427' },
      { ...code, code: '04271' },
      { ...code, code: 4270 },
      { ...code, attemptsLeft: 6 },
      { ...code, attemptsLeft: -1 },
      { ...code, locked: 'no' },
      { ...code, sellerId: 'not-a-uuid' },
      null,
    ]) {
      expect(pickupOf([ready], [bad])).toEqual([undefined]);
    }
  });

  it('puts the collect-by deadline on its ready pickup part only', () => {
    const base = orderBody(currency);
    const ready = {
      ...base.sellerOrders[1]!,
      sellerId: SELLER_B.toUpperCase(),
      readyAt: '2026-10-21T01:00:00.000Z',
    };
    const collectBy = '2026-10-22T01:00:00Z';
    const entry = { sellerId: SELLER_B, collectBy };
    const deadlineOf = (seller: object, pickupDeadlines: unknown) =>
      accountOrderOf({ ...base, sellerOrders: [seller], pickupDeadlines }, LABELS)?.parts[0]
        ?.collectBy;
    expect(deadlineOf(ready, [entry])).toBe(collectBy);
    for (const seller of [
      { ...ready, fulfilment: 'delivered', deliveredAt: '2026-10-22T02:00:00.000Z' },
      { ...ready, cancelledAt: '2026-10-21T02:00:00.000Z' },
      { ...ready, deliveryMethod: 'instant' },
    ]) {
      expect(deadlineOf(seller, [entry])).toBeUndefined();
    }
    // Another seller's, none (an older API) or a malformed one: the order still shows.
    for (const bad of [
      undefined,
      [null],
      [{ ...entry, sellerId: SELLER }],
      [{ ...entry, collectBy: 'soon' }],
      [{ ...entry, collectBy: 7 }],
    ]) {
      expect(deadlineOf(ready, bad)).toBeUndefined();
    }
  });

  it('puts the carrier tracking link on its shipped part, https only (BUG-055)', () => {
    const base = orderBody(currency);
    // The shape GET /orders/:id really answers: a part has no seller order id, a link carries its
    // seller order id and the seller id.
    const shipped = {
      ...base.sellerOrders[0]!,
      sellerId: SELLER.toUpperCase(),
      fulfilment: 'shipped',
    };
    expect(shipped).not.toHaveProperty('sellerOrderId');
    const urlOf = (trackingLinks: unknown, part: object = shipped) =>
      accountOrderOf({ ...base, sellerOrders: [part], trackingLinks }, LABELS)?.parts.map(
        (p) => p.trackingUrl,
      );
    const link = {
      sellerOrderId: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d',
      sellerId: SELLER,
      url: 'https://track.example.com/d/1',
    };
    expect(urlOf([link])).toEqual(['https://track.example.com/d/1']);
    // No links (the orders list) or another seller's link: none.
    expect(urlOf(undefined)).toEqual([undefined]);
    expect(urlOf([{ ...link, sellerId: SELLER_B }])).toEqual([undefined]);
    for (const url of [
      'http://track.example.com/d/1',
      'javascript:alert(1)',
      'https://user:pw@track.example.com/',
      'not a url',
      42,
      null,
    ]) {
      expect(urlOf([{ ...link, url }])).toEqual([undefined]);
    }
    expect(urlOf([null, 'x', { ...link, sellerId: 7 }])).toEqual([undefined]);
  });

  it('shows a paid order an admin cancelled as cancelled, though its status stays confirmed', () => {
    const base = orderBody(currency);
    const body = {
      ...base,
      cancelReason: 'admin-cancelled',
      sellerOrders: base.sellerOrders.map((part) => ({
        ...part,
        fulfilment: 'to-ship',
        deliveredAt: null,
        cancelledAt: '2026-10-21T01:00:00.000Z',
      })),
    };
    const shown = accountOrderOf(body, LABELS);
    expect(shown?.status).toBe('cancelled');
    expect(shown?.parts.map((part) => part.status)).toEqual(['cancelled', 'cancelled']);
  });

  it('shows a paid order cancelled by its shops, by the buyer, by the deadline, or in parts as cancelled', () => {
    const base = orderBody(currency);
    for (const cancelReason of [
      'seller-rejected',
      'customer-cancelled',
      'acceptance-expired',
      'not-ready-in-time',
      'not-collected',
      'cancelled-in-parts',
    ]) {
      const body = {
        ...base,
        cancelReason,
        sellerOrders: base.sellerOrders.map((part) => ({
          ...part,
          fulfilment: 'to-ship',
          deliveredAt: null,
          cancelledAt: '2026-10-21T01:00:00.000Z',
        })),
      };
      expect(accountOrderOf(body, LABELS)?.status).toBe('cancelled');
    }
    // One shop's part cancelled: that part only; the order goes on.
    const one = {
      ...base,
      sellerOrders: base.sellerOrders.map((part, i) =>
        i === 0
          ? {
              ...part,
              fulfilment: 'to-ship',
              deliveredAt: null,
              cancelledAt: '2026-10-21T01:00:00.000Z',
            }
          : part,
      ),
    };
    const shown = accountOrderOf(one, LABELS);
    expect(shown?.status).not.toBe('cancelled');
    expect(shown?.parts[0]?.status).toBe('cancelled');
    expect(shown?.parts[1]?.status).not.toBe('cancelled');
  });

  it('reads the discounts of a part and takes them off the total the buyer paid', () => {
    const body: { sellerOrders: Record<string, unknown>[] } = orderBody(currency);
    body.sellerOrders[0] = {
      ...body.sellerOrders[0]!,
      discount: money('500', currency),
      shippingDiscount: money('750', currency),
    };
    body.sellerOrders[1] = {
      ...body.sellerOrders[1]!,
      discount: money('0', currency),
      shippingDiscount: money('0', currency),
    };
    const order = accountOrderOf(body, LABELS)!;
    expect(order.parts[0].discount).toEqual({ amount: 500, currency });
    expect(order.parts[0].deliveryDiscount).toEqual({ amount: 750, currency });
    expect(order.parts[1]).not.toHaveProperty('discount');
    expect(order.parts[1]).not.toHaveProperty('deliveryDiscount');
    expect(orderTotals(order)).toEqual({
      count: 4,
      items: { amount: 5000, currency },
      discount: { amount: 500, currency },
      delivery: { amount: 750, currency },
      deliveryDiscount: { amount: 750, currency },
      total: { amount: 4500, currency },
    });
  });

  it('refuses a part whose discount it cannot read or that exceeds what it comes off', () => {
    const bad: { sellerOrders: Record<string, unknown>[] } = orderBody(currency);
    bad.sellerOrders[0] = {
      ...bad.sellerOrders[0]!,
      discount: money('-1', currency),
    };
    expect(accountOrderOf(bad, LABELS)).toBeNull();
    const over: { sellerOrders: Record<string, unknown>[] } = orderBody(currency);
    over.sellerOrders[0] = {
      ...over.sellerOrders[0]!,
      shippingDiscount: money('751', currency),
    };
    expect(accountOrderOf(over, LABELS)).toBeNull();
    const text: { sellerOrders: Record<string, unknown>[] } = orderBody(currency);
    text.sellerOrders[0] = { ...text.sellerOrders[0]!, discount: money('5.00', currency) };
    expect(accountOrderOf(text, LABELS)).toBeNull();
    const goods: { sellerOrders: Record<string, unknown>[] } = orderBody(currency);
    goods.sellerOrders[0] = { ...goods.sellerOrders[0]!, discount: money('2501', currency) };
    expect(accountOrderOf(goods, LABELS)).toBeNull();
    const whole: { sellerOrders: Record<string, unknown>[] } = orderBody(currency);
    whole.sellerOrders[0] = { ...whole.sellerOrders[0]!, discount: money('2500', currency) };
    expect(accountOrderOf(whole, LABELS)?.parts[0].discount).toEqual({ amount: 2500, currency });
  });

  it('has no GST line without a tax record', () => {
    const order = accountOrderOf(orderBody(currency, { tax: null }), LABELS);
    expect(order?.taxKnown).toBe(false);
    expect(order?.includedTax).toEqual({ amount: 0, currency });
  });
});

describe('orders that are not shown', () => {
  it('leaves out unpaid orders and bodies it cannot read', () => {
    const body = orderBody('AUD');
    expect(accountOrderOf({ ...body, status: 'pending-payment' }, LABELS)).toBeNull();
    expect(accountOrderOf({ ...body, confirmedAt: null }, LABELS)).toBeNull();
    expect(accountOrderOf({ ...body, orderId: 'MP-1' }, LABELS)).toBeNull();
    expect(accountOrderOf({ ...body, sellerOrders: [] }, LABELS)).toBeNull();
    const badLine = orderBody('AUD');
    badLine.sellerOrders[0]!.lines[0]!.quantity = 0;
    expect(accountOrderOf(badLine, LABELS)).toBeNull();
    const badMoney = orderBody('AUD');
    badMoney.sellerOrders[0]!.shipping = money('-1', 'AUD');
    expect(accountOrderOf(badMoney, LABELS)).toBeNull();
    expect(accountOrderOf('junk', LABELS)).toBeNull();
    // An order is never shown under a reference the site made up or the API did not write.
    expect(accountOrderOf({ ...body, reference: undefined }, LABELS)).toBeNull();
    expect(accountOrderOf({ ...body, reference: '3F2504E0' }, LABELS)).toBeNull();
    expect(accountOrderOf({ ...body, reference: 'MP-7K3D-9QXI' }, LABELS)).toBeNull();
    const badPart = orderBody('AUD');
    badPart.sellerOrders[1]!.reference = 'MP-7K3D-9QXA';
    expect(accountOrderOf(badPart, LABELS)).toBeNull();
  });

  it('shows distinct references for orders whose ids start the same', () => {
    const second = {
      ...orderBody('AUD'),
      orderId: ORDER.replace(/..$/u, '02'),
      reference: 'MP-B2C4-D6F8',
    };
    const page = { orders: [orderBody('AUD'), second], nextCursor: null };
    const shown = accountOrdersOf(page, LABELS)?.map((o) => o.reference);
    expect(shown).toEqual(['MP-7K3D-9QXA', 'MP-B2C4-D6F8']);
  });

  it('keeps the readable orders of a page and refuses a body that is not a page', () => {
    const page = { orders: [orderBody('AUD'), { orderId: 'junk' }], nextCursor: null };
    expect(accountOrdersOf(page, LABELS)?.map((o) => o.reference)).toEqual(['MP-7K3D-9QXA']);
    expect(accountOrdersOf({ items: [] }, LABELS)).toBeNull();
  });
});

describe('ids and addresses', () => {
  it('checks order ids', () => {
    expect(isOrderId(ORDER)).toBe(true);
    expect(isOrderId('MP-20481')).toBe(false);
  });

  it('writes the delivery address as one line, empty when it is missing or incomplete', () => {
    const shipTo = {
      recipientFirstName: 'Jo',
      recipientLastName: 'Smith',
      line1: '1 Main St',
      line2: 'Unit 2',
      suburb: 'Kedron',
      region: 'QLD',
      postcode: '4031',
    };
    expect(shipToLine({ shipTo })).toBe('Jo Smith: 1 Main St, Unit 2, Kedron QLD 4031');
    expect(shipToLine({ shipTo: { ...shipTo, line2: null, region: null } })).toBe(
      'Jo Smith: 1 Main St, Kedron 4031',
    );
    expect(shipToLine({ shipTo: { ...shipTo, suburb: '' } })).toBe('');
    expect(shipToLine({ shipTo: null })).toBe('');
  });
});

describe('order tab counts', () => {
  it('reads the four counts of GET /orders/counts', () => {
    expect(orderTabCountsOf({ all: 9, inProgress: 4, delivered: 3, cancelled: 2 })).toEqual({
      all: 9,
      'in-progress': 4,
      delivered: 3,
      cancelled: 2,
    });
  });

  it('refuses a body that is not four whole numbers', () => {
    expect(orderTabCountsOf(null)).toBeNull();
    expect(orderTabCountsOf({ all: 9, inProgress: 4, delivered: 3 })).toBeNull();
    expect(orderTabCountsOf({ all: 9, inProgress: -1, delivered: 3, cancelled: 2 })).toBeNull();
    expect(orderTabCountsOf({ all: '9', inProgress: 4, delivered: 3, cancelled: 2 })).toBeNull();
  });
});

describe('a late delivery', () => {
  const delay = {
    sellerId: SELLER_B.toUpperCase(),
    estimatedArrivalAt: '2026-10-21T05:10:00Z',
    zone: 'Australia/Brisbane',
  };
  const partOf = (extra: object, at = 1) =>
    accountOrderOf(orderBody('AUD', { deliveryDelays: [extra] }), LABELS)?.parts[at];

  it('shows the new time with the zone of the delivery on an open part only', () => {
    expect(partOf(delay)?.delay).toEqual({
      expectedAt: '2026-10-21T05:10:00Z',
      zone: 'Australia/Brisbane',
    });
    // The other part is delivered.
    expect(partOf({ ...delay, sellerId: SELLER }, 0)?.delay).toBeUndefined();
  });

  it.each([
    ['no time', { estimatedArrivalAt: null }],
    ['a time that does not exist', { estimatedArrivalAt: '2026-13-45T99:00:00Z' }],
    ['an unknown zone', { zone: 'Mars/Base' }],
    ['no seller', { sellerId: 4 }],
  ])('still shows the order, without the delay, for %s', (_label, bad) => {
    const part = partOf({ ...delay, ...bad });
    expect(part?.reference).toBe('MP-7K3D-9QXA-2');
    expect(part?.delay).toBeUndefined();
  });
});
