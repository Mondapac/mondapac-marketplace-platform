import { money, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { deliveryCostOf, type DeliveryCostSource, type InvoicedCost } from './delivery-cost';

const id = <T extends string>(n: number) => `0190c000-0000-7000-8000-00000000000${n}` as Id<T>;

/** A delivered order: price 12.00, quote 10.00 and margin 2.00, nothing off, booked as quoted. */
const source = (over: Partial<DeliveryCostSource> = {}): DeliveryCostSource => ({
  sellerOrderId: id(1),
  orderId: id(2),
  sellerId: id(3),
  currency: 'AUD',
  paidAt: Temporal.Instant.from('2026-12-01T00:00:00Z'),
  deliveryMethod: 'instant',
  deliveryState: 'QLD',
  stage: 'delivered',
  closed: false,
  courierBooked: true,
  attention: null,
  quote: { fleet: 'fleet_a', amount: 1000n, margin: 200n },
  price: 1200n,
  discount: 0n,
  freeDeliveryReason: null,
  refunded: 0n,
  booking: { fleet: 'fleet_a', progress: 'delivered' },
  fallback: null,
  fees: null,
  invoiced: null,
  charged: null,
  creditedByMistake: null,
  ...over,
});
const aud = (amount: bigint) => money(amount, 'AUD');
const invoiced = (over: Partial<InvoicedCost> = {}): InvoicedCost => ({
  price: null,
  cancelBilled: false,
  other: aud(0n),
  disputed: { charges: 0, amount: aud(0n) },
  ...over,
});
const open = { stage: 'ready', booking: null, courierBooked: false } as const;

describe('deliveryCostOf', () => {
  it('takes the quote from what the buyer paid when the quoted fleet delivered', () => {
    expect(deliveryCostOf(source())).toEqual({
      status: 'estimate',
      buyerPaid: 1200n,
      bookedFleet: 'fleet_a',
      bookedPrice: null,
      fees: 0n,
      creditedByMistake: 0n,
      invoiceOther: 0n,
      disputedCharges: 0,
      disputedAmount: 0n,
      courierEstimate: 1000n,
      courierPrice: 1000n,
      priceSource: 'quote',
      cost: 1000n,
      result: 200n,
    });
  });

  it.each([
    ['free delivery', { discount: 1200n, freeDeliveryReason: 'threshold' }, 0n, -1000n],
    ['a partial discount', { discount: 500n, freeDeliveryReason: 'offer' }, 700n, -300n],
    ['a refund of the delivery', { refunded: 1200n }, 0n, -1000n],
    ['a partial refund', { refunded: 150n }, 1050n, 50n],
  ] as const)('takes off %s', (_name, over, buyerPaid, result) => {
    expect(deliveryCostOf(source(over))).toMatchObject({ buyerPaid, courierPrice: 1000n, result });
  });

  it('adds the fleet fees and takes off what was credited to the store by mistake', () => {
    expect(
      deliveryCostOf(source({ fees: aud(150n), creditedByMistake: aud(1200n) })),
    ).toMatchObject({ fees: 150n, cost: 1150n, creditedByMistake: 1200n, result: -1150n });
  });

  it.each([
    ['cheaper', 700n, 500n],
    ['dearer', 1500n, -300n],
  ])('counts the price of a fallback that is %s than the quote', (_name, price, result) => {
    const fallback = { fleet: 'fleet_b', price: aud(price) };
    expect(deliveryCostOf(source({ fallback }))).toMatchObject({
      bookedFleet: 'fleet_b',
      bookedPrice: price,
      courierPrice: price,
      result,
    });
  });

  it('never guesses the price of a fallback that could not be read', () => {
    const cost = deliveryCostOf(source({ fallback: { fleet: 'fleet_b', price: null } }));
    expect(cost).toMatchObject({
      status: 'unknown',
      buyerPaid: 1200n,
      bookedFleet: 'fleet_b',
      courierPrice: null,
      cost: null,
      result: null,
    });
  });

  it('waits while no courier is booked, and does not count a part closed before one was', () => {
    expect(deliveryCostOf(source(open))).toMatchObject({ status: 'waiting', result: null });
    expect(deliveryCostOf(source({ ...open, attention: 'no-carrier' })).status).toBe('waiting');
    for (const stage of ['cancelled', 'refunded'] as const) {
      expect(
        deliveryCostOf(source({ ...open, stage, closed: true, refunded: 1200n })),
      ).toMatchObject({ status: 'not-counted', result: null });
    }
    // A partial refund only: there was still no delivery to have a result.
    expect(
      deliveryCostOf(source({ ...open, stage: 'cancelled', closed: true, refunded: 100n })),
    ).toMatchObject({ status: 'not-counted', buyerPaid: 1100n, result: null });
  });

  it.each([
    ['the booking', { courierBooked: false }],
    [
      'the fallback',
      { courierBooked: false, booking: null, fallback: { fleet: 'b', price: aud(1000n) } },
    ],
    ['the pick-up', { courierBooked: false, booking: null, stage: 'shipped' }],
  ] as const)('counts a courier ordering did not note, by %s', (_name, over) => {
    expect(deliveryCostOf(source({ stage: 'ready', ...over }))).toMatchObject({
      status: 'estimate',
      courierPrice: 1000n,
    });
  });

  it('costs the fees only when the part was closed after a courier was booked', () => {
    const closed = { stage: 'cancelled', closed: true, refunded: 1200n } as const;
    expect(
      deliveryCostOf(
        source({
          ...closed,
          booking: { fleet: 'fleet_a', progress: 'cancelled' },
          fees: aud(300n),
        }),
      ),
    ).toMatchObject({ status: 'estimate', courierPrice: 0n, cost: 300n, result: -300n });
    // The fleet's answer to the cancel is still on its way.
    expect(
      deliveryCostOf(source({ ...closed, booking: { fleet: 'fleet_a', progress: 'booked' } })),
    ).toMatchObject({ courierPrice: 0n, result: 0n });
    // A price nobody could read no longer matters.
    expect(
      deliveryCostOf(source({ ...closed, booking: null, fallback: { fleet: 'b', price: null } })),
    ).toMatchObject({ status: 'estimate', cost: 0n });
    // Shipped, lost by the courier and refunded in full.
    expect(
      deliveryCostOf(
        source({
          ...closed,
          stage: 'shipped',
          booking: { fleet: 'fleet_a', progress: 'cancelled' },
        }),
      ),
    ).toMatchObject({ status: 'estimate', courierPrice: 0n });
  });

  it('waits for another courier when the fleet cancelled, until one is booked', () => {
    for (const over of [
      { booking: { fleet: 'fleet_a', progress: 'cancelled' } },
      { booking: null, attention: 'carrier-cancelled' },
      { booking: null, attention: 'no-carrier' },
    ] as const) {
      expect(deliveryCostOf(source({ stage: 'ready', ...over })).status).toBe('waiting');
    }
    // Rebooked: shipping's live booking counts, not ordering's older note.
    expect(
      deliveryCostOf(
        source({
          stage: 'ready',
          attention: 'carrier-cancelled',
          booking: { fleet: 'fleet_b', progress: 'booked' },
          fallback: { fleet: 'fleet_b', price: aud(1100n) },
        }),
      ),
    ).toMatchObject({ status: 'estimate', courierPrice: 1100n, result: 100n });
  });

  it('is unknown while a fleet has not answered a booking or a cancel', () => {
    const quiet = { ...open, attention: 'carrier-unknown' } as const;
    expect(deliveryCostOf(source(quiet)).status).toBe('unknown');
    expect(
      deliveryCostOf(source({ stage: 'cancelled', closed: true, attention: 'cancel-unknown' }))
        .status,
    ).toBe('unknown');
    // The booking is there after all, or the parcel arrived: the question is answered.
    expect(
      deliveryCostOf(source({ ...quiet, booking: { fleet: 'fleet_a', progress: 'booked' } }))
        .status,
    ).toBe('estimate');
    expect(deliveryCostOf(source({ attention: 'carrier-unknown' })).status).toBe('estimate');
  });

  it('pays the courier of a failed or returned delivery', () => {
    expect(
      deliveryCostOf(
        source({
          stage: 'shipped',
          attention: 'carrier-exception',
          booking: { fleet: 'fleet_a', progress: 'exception' },
          fees: aud(400n),
        }),
      ),
    ).toMatchObject({ status: 'estimate', cost: 1400n });
  });

  it('says that a delivery older than quotes was not recorded, whatever became of it', () => {
    expect(deliveryCostOf(source({ quote: null }))).toMatchObject({
      status: 'not-recorded',
      buyerPaid: 1200n,
      cost: null,
      result: null,
    });
  });

  describe('with a confirmed courier invoice', () => {
    it('takes the billed price instead of the estimate, and keeps the estimate beside it', () => {
      expect(
        deliveryCostOf(source({ invoiced: invoiced({ price: aud(1300n) }), fees: aud(50n) })),
      ).toMatchObject({
        status: 'confirmed',
        courierEstimate: 1000n,
        courierPrice: 1300n,
        cost: 1350n,
        result: -150n,
      });
    });

    it('adds the other charges to an estimate too, which stays one until the trip is billed', () => {
      expect(deliveryCostOf(source({ invoiced: invoiced({ other: aud(-300n) }) }))).toMatchObject({
        status: 'estimate',
        courierPrice: 1000n,
        invoiceOther: -300n,
        cost: 700n,
        result: 500n,
      });
    });

    it('never adds a charge in dispute, and reports it whatever the status', () => {
      const disputed = { charges: 2, amount: aud(900n) };
      for (const over of [{}, { quote: null }]) {
        const cost = deliveryCostOf(source({ ...over, invoiced: invoiced({ disputed }) }));
        expect(cost).toMatchObject({ disputedCharges: 2, disputedAmount: 900n });
        expect(cost.cost).toBe(over.quote === null ? null : 1000n);
      }
    });

    it('settles a price that could not be read, with no difference to explain', () => {
      expect(
        deliveryCostOf(
          source({
            fallback: { fleet: 'b', price: null },
            invoiced: invoiced({ price: aud(1400n) }),
          }),
        ),
      ).toMatchObject({ status: 'confirmed', courierEstimate: 1400n, cost: 1400n });
    });

    const cancelled = {
      stage: 'cancelled',
      closed: true,
      booking: { fleet: 'fleet_a', progress: 'cancelled' },
    } as const;

    it('confirms a cancelled courier by its cancel charge, or by a trip it billed all the same', () => {
      expect(
        deliveryCostOf(
          source({
            ...cancelled,
            fees: aud(400n),
            invoiced: invoiced({ cancelBilled: true }),
          }),
        ),
      ).toMatchObject({ status: 'confirmed', courierEstimate: 0n, courierPrice: 0n, cost: 400n });
      expect(
        deliveryCostOf(source({ ...cancelled, invoiced: invoiced({ price: aud(1000n) }) })),
      ).toMatchObject({ status: 'confirmed', courierEstimate: 0n, courierPrice: 1000n });
    });

    it('settles a cancel the fleet never answered, only once the part is closed', () => {
      const unanswered = {
        attention: 'cancel-unknown',
        booking: { fleet: 'fleet_a', progress: 'booked' },
        invoiced: invoiced({ cancelBilled: true }),
      } as const;
      expect(
        deliveryCostOf(source({ ...unanswered, stage: 'cancelled', closed: true })).status,
      ).toBe('confirmed');
      expect(deliveryCostOf(source({ ...unanswered, stage: 'ready' })).status).toBe('unknown');
    });

    it('still waits for the next courier while the part is open', () => {
      expect(
        deliveryCostOf(
          source({
            stage: 'ready',
            booking: { fleet: 'fleet_a', progress: 'cancelled' },
            invoiced: invoiced({ cancelBilled: true }),
          }),
        ).status,
      ).toBe('waiting');
    });
  });

  it.each([
    ['a booked price', { fallback: { fleet: 'b', price: money(1n, 'JPY') } }],
    ['fees', { fees: money(1n, 'JPY') }],
    ['a credit', { creditedByMistake: money(1n, 'JPY') }],
    ['an invoice', { invoiced: invoiced({ price: money(1n, 'JPY') }) }],
    ['a billed price below zero', { invoiced: invoiced({ price: aud(-1n) }) }],
    ['more returned than credited', { creditedByMistake: aud(-1n) }],
  ])('refuses %s it cannot add up', (_name, over) => {
    expect(() => deliveryCostOf(source(over))).toThrow(RangeError);
  });

  describe('with what the courier says it charged', () => {
    const charged = (price: bigint | null, other = 0n, cancelCharged = false) => ({
      price: price === null ? null : aud(price),
      cancelCharged,
      other: aud(other),
    });

    it('uses it before the booked price and the quote, and says which price it used', () => {
      const fallback = { fleet: 'fleet_b', price: aud(1500n) };
      expect(deliveryCostOf(source({ fallback }))).toMatchObject({ priceSource: 'booked' });
      expect(
        deliveryCostOf(source({ fallback, fees: aud(50n), charged: charged(1300n, -100n) })),
      ).toMatchObject({
        status: 'estimate',
        courierEstimate: 1300n,
        courierPrice: 1300n,
        priceSource: 'fleet',
        invoiceOther: -100n,
        cost: 1250n,
      });
    });

    it('a confirmed invoice comes first', () => {
      expect(
        deliveryCostOf(
          source({ invoiced: invoiced({ price: aud(1350n) }), charged: charged(1300n) }),
        ),
      ).toMatchObject({
        status: 'confirmed',
        // What the courier charged, not the quote, is what the invoice is compared with.
        courierEstimate: 1300n,
        courierPrice: 1350n,
        priceSource: 'invoice',
        cost: 1350n,
      });
    });

    it('keeps a cancel unknown while only a waiting fee or a replaced courier is charged', () => {
      const cancelled = {
        stage: 'cancelled',
        closed: true,
        attention: 'cancel-unknown',
        booking: { fleet: 'fleet_a', progress: 'booked' },
        fees: aud(300n),
      } as const;
      expect(deliveryCostOf(source({ ...cancelled, charged: charged(null) })).status).toBe(
        'unknown',
      );
    });

    it('answers a price that could not be read, and a cancel the fleet never answered', () => {
      const fallback = { fleet: 'fleet_b', price: null };
      expect(deliveryCostOf(source({ fallback, charged: charged(1300n) }))).toMatchObject({
        status: 'estimate',
        courierPrice: 1300n,
      });
      const cancelled = {
        stage: 'cancelled',
        closed: true,
        attention: 'cancel-unknown',
        booking: { fleet: 'fleet_a', progress: 'booked' },
      } as const;
      expect(deliveryCostOf(source(cancelled)).status).toBe('unknown');
      expect(
        deliveryCostOf(source({ ...cancelled, fees: aud(300n), charged: charged(null, 0n, true) })),
      ).toMatchObject({
        status: 'estimate',
        courierPrice: 0n,
        priceSource: 'fleet',
        cost: 300n,
      });
    });

    it('proves a courier that nobody noted, and waits while the part needs another one', () => {
      expect(deliveryCostOf(source({ ...open, charged: charged(900n) }))).toMatchObject({
        status: 'estimate',
        courierPrice: 900n,
      });
      expect(
        deliveryCostOf(
          source({ ...open, attention: 'carrier-cancelled', charged: charged(null, 0n, true) }),
        ),
      ).toMatchObject({ status: 'waiting', priceSource: null });
    });
  });
});
