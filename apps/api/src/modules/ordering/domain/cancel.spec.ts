import type { Id } from '@mondapac/shared-kernel';
import {
  notStarted,
  parseCancelRequest,
  planCancel,
  planPartCancel,
  type CancelPart,
} from './cancel';
import type { RefundTarget } from './refund';
import { parseNoteBody } from './admin-order-note';

const line = (id: string, quantity: number) => ({
  id: id as Id<'OrderLine'>,
  quantity,
  unitAmount: 1000n,
  lineAmount: 1000n * BigInt(quantity),
  discountAmount: 0n,
  taxInclusive: true,
  taxRateBps: 1000,
  taxAmount: 91n * BigInt(quantity),
});

const target = (over: Partial<RefundTarget> = {}): RefundTarget => ({
  orderId: 'o' as Id<'Order'>,
  sellerOrderId: 's1' as Id<'SellerOrder'>,
  sellerId: 'seller' as Id<'Seller'>,
  currency: 'AUD',
  orderStatus: 'confirmed',
  paymentState: 'captured',
  paymentIntentId: 'pi_1',
  fulfilment: 'to-ship',
  readyAt: null,
  shipping: 500n,
  shippingTax: 45n,
  shippingTaxRateBps: 1000,
  shippingTaxInclusive: true,
  total: 3500n,
  refunded: 0n,
  credit: 0n,
  refundedCredit: 0n,
  refundCount: 0,
  pending: false,
  lines: [line('l1', 2), line('l2', 1)],
  refundedUnits: new Map(),
  succeededUnits: new Map(),
  refundedShipping: 0n,
  ...over,
});

const part = (over: Partial<RefundTarget> = {}, more: Partial<CancelPart> = {}): CancelPart => ({
  target: target(over),
  fulfilment: 'to-ship',
  ready: false,
  ...more,
});

const request = { reason: 'other', lossBearer: 'seller', lossReasonCode: null } as const;

describe('planCancel', () => {
  it('asks for every unit and the whole fee of each seller order', () => {
    const planned = planCancel(
      [part(), part({ sellerOrderId: 's2' as Id<'SellerOrder'> })],
      request,
    );
    expect(planned.ok && planned.refunds.map((r) => r.request)).toEqual([
      {
        lines: [
          { orderLineId: 'l1', quantity: 2 },
          { orderLineId: 'l2', quantity: 1 },
        ],
        shipping: 500n,
        ...request,
      },
      {
        lines: [
          { orderLineId: 'l1', quantity: 2 },
          { orderLineId: 'l2', quantity: 1 },
        ],
        shipping: 500n,
        ...request,
      },
    ]);
  });

  it('asks only for what earlier refunds left, and skips a part refunded in full', () => {
    const planned = planCancel(
      [
        part({
          refundedUnits: new Map([['l1' as Id<'OrderLine'>, 1]]),
          refundedShipping: 200n,
        }),
        part({
          sellerOrderId: 's2' as Id<'SellerOrder'>,
          refundedUnits: new Map([
            ['l1' as Id<'OrderLine'>, 2],
            ['l2' as Id<'OrderLine'>, 1],
          ]),
          refundedShipping: 500n,
        }),
      ],
      request,
    );
    expect(planned.ok && planned.refunds.map((r) => [r.target.sellerOrderId, r.request])).toEqual([
      [
        's1',
        {
          lines: [
            { orderLineId: 'l1', quantity: 1 },
            { orderLineId: 'l2', quantity: 1 },
          ],
          shipping: 300n,
          ...request,
        },
      ],
    ]);
  });

  it('adds the tax on top of a fee that excludes it', () => {
    const planned = planCancel([part({ shippingTaxInclusive: false })], request);
    expect(planned.ok && planned.refunds[0]!.request.shipping).toBe(545n);
  });

  it('refuses once any seller started, an unpaid order, a pending refund, and nothing left', () => {
    expect(planCancel([part(), part({}, { ready: true })], request)).toEqual({
      ok: false,
      error: { code: 'ordering.cancel-too-late' },
    });
    expect(planCancel([part({}, { fulfilment: 'shipped' })], request)).toMatchObject({
      error: { code: 'ordering.cancel-too-late' },
    });
    expect(planCancel([part({ paymentState: 'authorised' })], request)).toMatchObject({
      error: { code: 'ordering.refund-not-allowed' },
    });
    expect(planCancel([part({ orderStatus: 'cancelled' })], request)).toMatchObject({
      error: { code: 'ordering.refund-not-allowed' },
    });
    expect(planCancel([], request)).toMatchObject({
      error: { code: 'ordering.refund-not-allowed' },
    });
    expect(planCancel([part({ pending: true })], request)).toMatchObject({
      error: { code: 'ordering.refund-in-progress' },
    });
    expect(
      planCancel(
        [
          part({
            shipping: 0n,
            refundedUnits: new Map([
              ['l1' as Id<'OrderLine'>, 2],
              ['l2' as Id<'OrderLine'>, 1],
            ]),
          }),
        ],
        request,
      ),
    ).toMatchObject({ error: { code: 'ordering.cancel-nothing-left' } });
  });

  it('treats only a to-ship part not marked ready as not started', () => {
    expect(notStarted({ fulfilment: 'to-ship', ready: false })).toBe(true);
    expect(notStarted({ fulfilment: 'to-ship', ready: true })).toBe(false);
    expect(notStarted({ fulfilment: 'delivered', ready: false })).toBe(false);
  });
});

describe('planPartCancel (seller accept flow, phase 1)', () => {
  const one = (
    over: Partial<RefundTarget> = {},
    more: Partial<CancelPart & { accepted: boolean; cancelled: boolean; pickup: boolean }> = {},
  ) => ({ ...part(over), accepted: false, cancelled: false, pickup: false, ...more });
  const all = {
    lines: [
      { orderLineId: 'l1', quantity: 2 },
      { orderLineId: 'l2', quantity: 1 },
    ],
    shipping: 500n,
  };

  it('asks for everything left, on the seller, with the reason of who cancelled', () => {
    expect(planPartCancel(one(), 'seller-rejected')).toEqual({
      ok: true,
      request: { ...all, reason: 'seller-rejected', lossBearer: 'seller', lossReasonCode: null },
    });
    expect(planPartCancel(one({}, { accepted: true }), 'customer')).toEqual({
      ok: true,
      request: { ...all, reason: 'customer-cancelled', lossBearer: 'seller', lossReasonCode: null },
    });
  });

  it('asks only for what earlier refunds left, and for nothing when all of it went back', () => {
    const left = planPartCancel(
      one({
        refunded: 1000n,
        refundCount: 1,
        refundedUnits: new Map([['l1' as Id<'OrderLine'>, 1]]),
      }),
      'customer',
    );
    expect(left.ok && left.request?.lines).toEqual([
      { orderLineId: 'l1', quantity: 1 },
      { orderLineId: 'l2', quantity: 1 },
    ]);
    const none = planPartCancel(
      one({
        refunded: 3500n,
        refundCount: 1,
        refundedShipping: 500n,
        refundedUnits: new Map([
          ['l1' as Id<'OrderLine'>, 2],
          ['l2' as Id<'OrderLine'>, 1],
        ]),
      }),
      'seller-rejected',
    );
    expect(none).toEqual({ ok: true, request: null });
  });

  it('lets only an order not accepted be rejected, while the buyer may cancel either', () => {
    expect(planPartCancel(one({}, { accepted: true }), 'seller-rejected')).toEqual({
      ok: false,
      error: { code: 'ordering.seller-order-accepted' },
    });
    expect(planPartCancel(one({}, { accepted: true }), 'customer').ok).toBe(true);
  });

  it('cancels for not being ready only an accepted order, on the seller (phase 2, Q4)', () => {
    expect(planPartCancel(one({}, { accepted: true }), 'not-ready')).toEqual({
      ok: true,
      request: { ...all, reason: 'not-ready-in-time', lossBearer: 'seller', lossReasonCode: null },
    });
    expect(planPartCancel(one(), 'not-ready')).toEqual({
      ok: false,
      error: { code: 'ordering.seller-order-not-accepted' },
    });
  });

  it('cancels as uncollected only an accepted ready pickup still to ship, on the seller (part B2)', () => {
    const waiting = { accepted: true, ready: true, pickup: true };
    expect(planPartCancel(one({}, waiting), 'uncollected')).toEqual({
      ok: true,
      request: { ...all, reason: 'not-collected', lossBearer: 'seller', lossReasonCode: null },
    });
    // Collected with the buyer's code first (delivered): too late.
    expect(planPartCancel(one({}, { ...waiting, fulfilment: 'delivered' }), 'uncollected')).toEqual(
      { ok: false, error: { code: 'ordering.cancel-too-late' } },
    );
    expect(planPartCancel(one({}, { ...waiting, cancelled: true }), 'uncollected')).toEqual({
      ok: false,
      error: { code: 'ordering.seller-order-cancelled' },
    });
    // Not ready, not a pickup, or never accepted: nothing waits for a buyer.
    for (const over of [{ ready: false }, { pickup: false }, { accepted: false }]) {
      expect(planPartCancel(one({}, { ...waiting, ...over }), 'uncollected')).toEqual({
        ok: false,
        error: { code: 'ordering.pickup-not-waiting' },
      });
    }
    expect(planPartCancel(one({ pending: true }, waiting), 'uncollected')).toEqual({
      ok: false,
      error: { code: 'ordering.refund-in-progress' },
    });
    expect(planPartCancel(one({ paymentState: 'none' }, waiting), 'uncollected')).toEqual({
      ok: false,
      error: { code: 'ordering.refund-not-allowed' },
    });
    // Every other kind still refuses a ready pickup.
    for (const kind of ['seller-rejected', 'customer', 'expired', 'not-ready'] as const) {
      expect(planPartCancel(one({}, waiting), kind)).toEqual({
        ok: false,
        error: { code: 'ordering.cancel-too-late' },
      });
    }
  });

  it('expires only an order not accepted, on the seller, with the reason acceptance-expired (phase 2)', () => {
    expect(planPartCancel(one(), 'expired')).toEqual({
      ok: true,
      request: { ...all, reason: 'acceptance-expired', lossBearer: 'seller', lossReasonCode: null },
    });
    expect(planPartCancel(one({}, { accepted: true }), 'expired')).toEqual({
      ok: false,
      error: { code: 'ordering.seller-order-accepted' },
    });
    expect(planPartCancel(one({}, { cancelled: true }), 'expired')).toEqual({
      ok: false,
      error: { code: 'ordering.seller-order-cancelled' },
    });
  });

  it('refuses a ready, shipped or cancelled part, an unpaid order and a refund in progress', () => {
    for (const kind of ['seller-rejected', 'customer', 'expired', 'not-ready'] as const) {
      expect(planPartCancel(one({}, { ready: true }), kind)).toEqual({
        ok: false,
        error: { code: 'ordering.cancel-too-late' },
      });
      expect(planPartCancel(one({}, { fulfilment: 'shipped' }), kind)).toEqual({
        ok: false,
        error: { code: 'ordering.cancel-too-late' },
      });
      expect(planPartCancel(one({}, { cancelled: true }), kind)).toEqual({
        ok: false,
        error: { code: 'ordering.seller-order-cancelled' },
      });
      for (const over of [
        { orderStatus: 'pending-payment' as const },
        { paymentState: 'none' as const },
        { paymentIntentId: null },
      ]) {
        expect(planPartCancel(one(over), kind)).toEqual({
          ok: false,
          error: { code: 'ordering.refund-not-allowed' },
        });
      }
      expect(
        planPartCancel(one({ pending: true }, { accepted: kind === 'not-ready' }), kind),
      ).toEqual({
        ok: false,
        error: { code: 'ordering.refund-in-progress' },
      });
    }
  });
});

describe('parseCancelRequest', () => {
  it('defaults the loss to the seller and needs a code exactly for the platform', () => {
    expect(parseCancelRequest({ reason: 'damaged' })).toEqual({
      ok: true,
      request: { reason: 'damaged', lossBearer: 'seller', lossReasonCode: null },
    });
    expect(
      parseCancelRequest({ reason: 'other', lossBearer: 'platform', lossReasonCode: 'goodwill' }),
    ).toEqual({
      ok: true,
      request: { reason: 'other', lossBearer: 'platform', lossReasonCode: 'goodwill' },
    });
    expect(parseCancelRequest({ reason: 'other', lossBearer: 'platform' })).toEqual({
      ok: false,
      fields: [{ path: 'lossReasonCode', code: 'required' }],
    });
    expect(parseCancelRequest({ reason: 'other', lossReasonCode: 'goodwill' })).toEqual({
      ok: false,
      fields: [{ path: 'lossReasonCode', code: 'unexpected' }],
    });
    expect(
      parseCancelRequest({ reason: 'nope', lossBearer: 'customer', lossReasonCode: 'goodwill' }),
    ).toEqual({
      ok: false,
      fields: [
        { path: 'reason', code: 'value' },
        { path: 'lossBearer', code: 'value' },
      ],
    });
    // item-unavailable is the seller's own reason; an admin cannot cancel with it.
    expect(parseCancelRequest({ reason: 'item-unavailable' })).toEqual({
      ok: false,
      fields: [{ path: 'reason', code: 'value' }],
    });
  });
});

describe('parseNoteBody', () => {
  it('trims, makes line breaks plain, counts characters and refuses hidden ones', () => {
    expect(parseNoteBody(' a\r\nb\rc ')).toEqual({ ok: true, body: 'a\nb\nc' });
    expect(parseNoteBody('می‌خواهد\tok')).toEqual({ ok: true, body: 'می‌خواهد\tok' });
    expect(parseNoteBody('😀'.repeat(2000)).ok).toBe(true);
    expect(parseNoteBody('😀'.repeat(2001))).toEqual({
      ok: false,
      fields: [{ path: 'body', code: 'too-long' }],
    });
    for (const hidden of ['\u0007', '‮', '⁦', ' ', '\u0085']) {
      expect(parseNoteBody(`a${hidden}b`)).toEqual({
        ok: false,
        fields: [{ path: 'body', code: 'format' }],
      });
    }
    // Bidirectional marks and invisible characters too; the joiners Persian needs stay allowed.
    for (const code of [0x061c, 0x200b, 0x200e, 0x200f, 0x2060, 0x2064, 0xfeff]) {
      expect(parseNoteBody(`a${String.fromCodePoint(code)}b`)).toEqual({
        ok: false,
        fields: [{ path: 'body', code: 'format' }],
      });
    }
    for (const code of [0x200c, 0x200d]) {
      expect(parseNoteBody(`a${String.fromCodePoint(code)}b`).ok).toBe(true);
    }
    expect(parseNoteBody('')).toEqual({ ok: false, fields: [{ path: 'body', code: 'required' }] });
    expect(parseNoteBody(null)).toEqual({ ok: false, fields: [{ path: 'body', code: 'type' }] });
  });
});
