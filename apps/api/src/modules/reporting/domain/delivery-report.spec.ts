import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { historyOf } from '../application/delivery-report-flow';
import type { DeliveryCostStatus } from './delivery-cost';
import {
  addFigures,
  averageOf,
  breakdownRows,
  changesOf,
  courierOf,
  dailyTallies,
  freeDeliveryRows,
  inResult,
  lossReasons,
  NO_FIGURES,
  resultBridge,
  storeBreakdown,
  tallyBy,
  tallyOf,
  unplacedGroup,
  type BilledCharges,
  type DeliveryFigures,
  type DeliveryGroup,
  type DeliveryLoss,
  type DeliveryRoute,
} from './delivery-report';
import {
  deliveryDayRows,
  deliveryExportHeader,
  deliveryRouteRows,
  deliveryStoreRows,
  withStoreNames,
} from './delivery-report-export';
import type { MarketDay } from './facts';

/** The figures of deliveries whose amounts add up, as the table's CHECKs hold them. */
const figures = (
  deliveries: number,
  over: Partial<
    Record<
      | 'price'
      | 'freeDelivery'
      | 'refunded'
      | 'quoted'
      | 'courierEstimate'
      | 'courierPrice'
      | 'fees'
      | 'invoiceOther'
      | 'credited',
      bigint
    >
  > = {},
): DeliveryFigures => {
  const price = over.price ?? 1200n;
  const freeDelivery = over.freeDelivery ?? 0n;
  const refunded = over.refunded ?? 0n;
  const quoted = over.quoted ?? 1000n;
  // Without an invoice the price that counts is the estimate.
  const courierPrice = over.courierPrice ?? over.courierEstimate ?? quoted;
  const courierEstimate = over.courierEstimate ?? courierPrice;
  const invoiceOther = over.invoiceOther ?? 0n;
  const fees = over.fees ?? 0n;
  const creditedByMistake = over.credited ?? 0n;
  const buyersPaid = price - freeDelivery - refunded;
  const courierCost = courierPrice + fees + invoiceOther;
  return {
    deliveries,
    price,
    freeDelivery,
    refunded,
    buyersPaid,
    quoted,
    courierEstimate,
    courierPrice,
    fees,
    invoiceOther,
    courierCost,
    creditedByMistake,
    result: buyersPaid - courierCost - creditedByMistake,
  };
};
const NONE: BilledCharges = { charges: 0, amount: 0n };
const group = <K>(
  key: K,
  value: DeliveryFigures,
  status: DeliveryCostStatus = 'estimate',
  disputed: BilledCharges = NONE,
): DeliveryGroup<K> => ({ key, status, figures: value, disputed });
const day = (text: string) => text as MarketDay;
const seller = (n: number) =>
  `0190c000-0000-7000-8000-${String(n).padStart(12, '0')}` as Id<'Seller'>;
const COUNTS = { waiting: 0, unknown: 0, notRecorded: 0, notCounted: 0 };

describe('the delivery cost report', () => {
  it('adds up told costs only and counts the rest by why they are left out', () => {
    const tally = tallyOf([
      group(null, figures(3), 'confirmed'),
      group(null, figures(2, { freeDelivery: 1200n })),
      // The stored price of a delivery without a cost must not reach a figure.
      group(null, figures(4), 'waiting'),
      group(null, figures(1), 'unknown'),
      group(null, figures(5), 'not-recorded'),
      group(null, figures(6), 'not-counted'),
    ]);
    expect(tally).toEqual({
      figures: addFigures(figures(3), figures(2, { freeDelivery: 1200n })),
      confirmed: 3,
      notInResult: { waiting: 4, unknown: 1, notRecorded: 5, notCounted: 6 },
      billedNotCounted: NONE,
    });
    expect(tally.figures).toMatchObject({ deliveries: 5, buyersPaid: 1200n, result: -800n });
    expect(tallyOf([])).toEqual({
      figures: NO_FIGURES,
      confirmed: 0,
      notInResult: COUNTS,
      billedNotCounted: NONE,
    });
  });

  it('keeps the charges in dispute beside the figures, of any delivery and of none', () => {
    const tally = tallyOf([
      group(null, figures(1), 'confirmed', { charges: 1, amount: 500n }),
      group(null, figures(1), 'unknown', { charges: 2, amount: 900n }),
      unplacedGroup(null, { charges: 1, amount: -100n }),
    ]);
    expect(tally.billedNotCounted).toEqual({ charges: 4, amount: 1300n });
    expect(tally.figures).toEqual(figures(1));
    expect(tally.notInResult).toEqual({ ...COUNTS, unknown: 1 });
  });

  it('fills every Market day of the range, oldest first', () => {
    const days = dailyTallies({ from: day('2026-12-30'), to: day('2027-01-01') }, [
      group(day('2026-12-31'), figures(2)),
      group(day('2026-12-31'), figures(1), 'waiting'),
    ]);
    expect(days.map((row) => [row.day, row.tally.figures.deliveries])).toEqual([
      ['2026-12-30', 0],
      ['2026-12-31', 2],
      ['2027-01-01', 0],
    ]);
    expect(days[1]?.tally.notInResult.waiting).toBe(1);
  });

  it.each([
    [4792n, 412, 12n],
    [5n, 2, 3n],
    [-5n, 2, -3n],
    [10n, 0, null],
  ])('averages %s over %s as %s', (total, count, expected) => {
    expect(averageOf(total, count)).toBe(expected);
  });

  it('explains the result in rows that add up to it exactly, without the zero ones', () => {
    const total = figures(9, {
      price: 10_000n,
      freeDelivery: 3_000n,
      refunded: 900n,
      quoted: 8_000n,
      courierEstimate: 7_500n,
      courierPrice: 7_900n,
      invoiceOther: -50n,
      fees: 200n,
      credited: 100n,
    });
    // 700 of quotes belong to cancelled couriers, so the changed couriers cost 200 more.
    const rows = resultBridge(total, 700n);
    expect(rows).toEqual([
      { row: 'margin', amount: 2_000n },
      { row: 'free-delivery', amount: -3_000n },
      { row: 'refunded', amount: -900n },
      { row: 'courier-changed', amount: -200n },
      { row: 'courier-cancelled', amount: 700n },
      // Billed 400 more than expected, 50 given back.
      { row: 'invoice-difference', amount: -350n },
      { row: 'courier-fees', amount: -200n },
      { row: 'credited-to-stores', amount: -100n },
    ]);
    expect(rows.reduce((sum, row) => sum + row.amount, 0n)).toBe(total.result);
    expect(resultBridge(figures(1), 0n)).toEqual([{ row: 'margin', amount: 200n }]);
    expect(resultBridge(NO_FIGURES, 0n)).toEqual([]);
  });

  it('counts a delivery under the courier booked last, else the one quoted', () => {
    const route = { deliveryState: 'QLD', deliveryMethod: 'instant' };
    expect(courierOf({ ...route, bookedFleet: 'zoom2u', quotedFleet: 'uber_direct' })).toBe(
      'zoom2u',
    );
    expect(courierOf({ ...route, bookedFleet: null, quotedFleet: 'uber_direct' })).toBe(
      'uber_direct',
    );
    expect(courierOf({ ...route, bookedFleet: null, quotedFleet: null })).toBeNull();
  });

  it('orders a breakdown by courier cost, an unknown key last among equals', () => {
    const rows = breakdownRows(
      tallyBy(
        [
          group<string | null>(null, figures(1)),
          group<string | null>('VIC', figures(1)),
          group<string | null>('NSW', figures(1)),
          group<string | null>('QLD', figures(1, { quoted: 5000n })),
          group<string | null>('WA', figures(7), 'waiting'),
        ],
        (key) => key,
      ),
    );
    expect(rows.map((row) => row.key)).toEqual(['QLD', 'NSW', 'VIC', null, 'WA']);
    expect(inResult(rows).map((row) => row.key)).toEqual(['QLD', 'NSW', 'VIC', null]);
  });

  it('names the ten dearest stores and adds the others up', () => {
    const groups = Array.from({ length: 13 }, (_, n) =>
      group(seller(n), figures(1, { quoted: BigInt(1000 + n) })),
    );
    const { top, others } = storeBreakdown(
      breakdownRows(tallyBy([...groups, group(seller(99), figures(1), 'waiting')], (key) => key)),
    );
    expect(top.map((row) => row.key)).toEqual(Array.from({ length: 10 }, (_, n) => seller(12 - n)));
    expect(others).toEqual({
      stores: 3,
      figures: [0, 1, 2].reduce(
        (sum, n) => addFigures(sum, figures(1, { quoted: BigInt(1000 + n) })),
        NO_FIGURES,
      ),
    });
    expect(
      storeBreakdown(breakdownRows(tallyBy(groups.slice(0, 10), (key) => key))).others,
    ).toBeNull();
  });

  it('lists free delivery by reason in a fixed order, an older order as not recorded', () => {
    expect(
      freeDeliveryRows([
        { reason: null, deliveries: 2, amount: 20n },
        { reason: 'offer', deliveries: 3, amount: 30n },
        { reason: 'threshold', deliveries: 1, amount: 10n },
      ]),
    ).toEqual([
      { reason: 'threshold', deliveries: 1, amount: 10n },
      { reason: 'offer', deliveries: 3, amount: 30n },
      { reason: 'not-recorded', deliveries: 2, amount: 20n },
    ]);
  });

  describe('the reasons of a loss', () => {
    const loss = (over: Parameters<typeof figures>[1]): DeliveryLoss => {
      const { buyersPaid, ...amounts } = figures(1, over);
      return {
        sellerOrderId: '0190c000-0000-7000-8000-000000000001' as Id<'SellerOrder'>,
        orderId: '0190c000-0000-7000-8000-000000000002' as Id<'Order'>,
        sellerId: seller(3),
        paidDay: day('2026-12-01'),
        buyerPaid: buyersPaid,
        ...amounts,
      };
    };

    it.each([
      [{ freeDelivery: 1200n }, ['free-delivery']],
      [{ freeDelivery: 1200n, courierPrice: 2680n }, ['courier-changed', 'free-delivery']],
      [{ refunded: 1200n, fees: 50n }, ['refunded', 'courier-fees']],
      [{ credited: 1200n }, ['credited-to-stores']],
      [{ price: 800n }, ['price-below-quote']],
      [
        { courierEstimate: 1100n, courierPrice: 1500n, invoiceOther: 200n },
        ['invoice-difference', 'courier-changed'],
      ],
      // A cheaper courier is a gain, never a reason.
      [{ freeDelivery: 1200n, courierPrice: 900n }, ['free-delivery']],
    ] as const)('of %j are %j, the largest first', (over, expected) => {
      const one = loss(over);
      expect(one.result < 0n).toBe(true);
      expect(lossReasons(one)).toEqual(expected);
    });
  });

  it('compares with the period before, n/a where it had nothing', () => {
    const changes = changesOf(figures(6, { price: 1500n }), figures(4));
    expect(changes.deliveries).toEqual({ value: 5000, direction: 'up', state: 'ok' });
    expect(changes.buyersPaid).toMatchObject({ value: 2500, direction: 'up' });
    expect(changes.courierCost).toMatchObject({ value: 0, direction: 'flat', state: 'ok' });
    expect(changes.freeDelivery.state).toBe('na');
    expect(changesOf(figures(6), NO_FIGURES).buyersPaid.state).toBe('na');
  });

  it('is complete from the Market day after the backfill started, until that is done', () => {
    // 1 May in Tokyo, still 30 April in UTC.
    const until = Temporal.Instant.from('2026-04-30T15:30:00Z');
    expect(historyOf(null, 'Asia/Tokyo')).toEqual({ finished: false, completeFrom: null });
    expect(historyOf({ until, finished: false }, 'Asia/Tokyo')).toEqual({
      finished: false,
      completeFrom: '2026-05-02',
    });
    expect(historyOf({ until, finished: true }, 'Asia/Tokyo')).toEqual({
      finished: true,
      completeFrom: null,
    });
  });
});

describe('the rows of the delivery cost export', () => {
  const cells = (value: DeliveryFigures, currency = 'JPY') => [
    currency,
    value.deliveries,
    0,
    ...[
      value.price,
      value.freeDelivery,
      value.refunded,
      value.buyersPaid,
      value.courierPrice,
      value.fees,
      value.invoiceOther,
      value.courierCost,
      value.creditedByMistake,
      value.result,
    ].map(Number),
  ];
  const free = figures(2, { freeDelivery: 1200n });

  it('has a cell under every heading, whatever a row is', () => {
    const routes: DeliveryGroup<DeliveryRoute>[] = [
      group(
        {
          bookedFleet: null,
          quotedFleet: 'uber_direct',
          deliveryState: null,
          deliveryMethod: 'same_day',
        },
        free,
      ),
    ];
    const rows = {
      day: deliveryDayRows({ from: day('2026-12-01'), to: day('2026-12-01') }, 'JPY', []),
      courier: deliveryRouteRows('courier', 'JPY', routes),
      state: deliveryRouteRows('state', 'JPY', routes),
      method: deliveryRouteRows('method', 'JPY', routes),
      store: deliveryStoreRows('JPY', [group(seller(1), free)]),
    };
    for (const breakdown of ['day', 'courier', 'state', 'method', 'store'] as const) {
      expect(rows[breakdown]).toHaveLength(1);
      expect(rows[breakdown][0]).toHaveLength(deliveryExportHeader(breakdown).length);
    }
    expect(rows.day[0]).toEqual(['2026-12-01', ...cells(NO_FIGURES), 0, 0, 0, 0, 0, 0]);
    expect(rows.courier[0]?.slice(0, 14)).toEqual(['uber_direct', ...cells(free)]);
    expect(rows.state[0]?.[0]).toBe('Unknown');
    expect(rows.method[0]?.[0]).toBe('Same day');
  });

  it('lists every store, one with only waiting deliveries too, and names those it can', () => {
    const rows = deliveryStoreRows('JPY', [
      group(seller(1), figures(1), 'waiting'),
      group(seller(2), free),
      group(seller(2), figures(3), 'not-counted'),
    ]);
    const named = withStoreNames(rows, new Map([[seller(2), 'Saffron House']]));
    expect(named).toEqual([
      [seller(2), 'Saffron House', ...cells(free), 0, 0, 0, 3, 0, 0],
      [seller(1), '', ...cells(NO_FIGURES), 1, 0, 0, 0, 0, 0],
    ]);
  });

  it('gives the charges of no known delivery a row of their own', () => {
    const billed = { charges: 2, amount: 700n };
    const tail = [...cells(NO_FIGURES), 0, 0, 0, 0, 2, 700];
    const rows = deliveryStoreRows('JPY', [
      group(seller(1), figures(1), 'waiting'),
      unplacedGroup(null, billed),
    ]);
    expect(withStoreNames(rows, new Map()).at(-1)).toEqual(['', 'No known delivery', ...tail]);
    const route = unplacedGroup<DeliveryRoute>(
      { bookedFleet: 'zoom2u', quotedFleet: null, deliveryState: null, deliveryMethod: null },
      billed,
    );
    expect(deliveryRouteRows('courier', 'JPY', [route])).toEqual([['zoom2u', ...tail]]);
    expect(deliveryRouteRows('state', 'JPY', [route])).toEqual([['Unknown', ...tail]]);
    expect(deliveryRouteRows('method', 'JPY', [route])).toEqual([['Unknown', ...tail]]);
  });
});
