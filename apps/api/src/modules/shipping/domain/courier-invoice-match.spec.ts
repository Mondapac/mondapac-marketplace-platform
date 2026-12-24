import { money, parseId } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import type { CourierInvoiceFileLine } from './courier-invoice-file';
import { matchInvoiceLines, type MatchBooking, type MatchInput } from './courier-invoice-match';

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};

describe.each(['AUD', 'JPY'])('the check of an invoice in %s', (currency) => {
  const booking = (n: number, fields: Partial<MatchBooking> = {}): MatchBooking => ({
    id: id<'CarrierBooking'>(0x100 + n),
    sellerOrderId: id<'SellerOrder'>(0x200 + n),
    carrierReference: `del_${String(n)}`,
    live: true,
    ...fields,
  });
  let row = 1;
  const line = (fields: Partial<CourierInvoiceFileLine> = {}): CourierInvoiceFileLine => ({
    rowNumber: (row += 1),
    courierReference: 'del_1',
    orderReference: null,
    kind: 'delivery',
    billedMinor: 1340n,
    gstMinor: null,
    chargedOn: null,
    ...fields,
  });
  const order = (n: number, price: bigint | null, fleet = 'uber_direct') =>
    [
      id<'SellerOrder'>(0x200 + n),
      {
        reference: `MP-AAAA-AAAA-${String(n)}`,
        quote: price === null ? null : { fleet, price: money(price, currency) },
      },
    ] as const;
  const check = (lines: readonly CourierInvoiceFileLine[], fields: Partial<MatchInput> = {}) =>
    matchInvoiceLines({
      fleet: 'uber_direct',
      currency,
      lines,
      bookings: [booking(1), booking(2)],
      byReference: new Map(),
      orders: new Map([order(1, 1340n), order(2, 900n)]),
      fallbacks: new Map(),
      charged: new Set(),
      ...fields,
    });
  const results = (outcome: ReturnType<typeof check>) => outcome.lines.map((l) => l.result);

  it('matches a price equal to the estimate and names any other', () => {
    const outcome = check([line(), line({ courierReference: 'del_2', billedMinor: 901n })]);
    expect(results(outcome)).toEqual(['matched', 'price-different']);
    expect(outcome.lines[1]).toMatchObject({
      estimateMinor: 900n,
      booking: { id: booking(2).id },
      sellerOrderReference: 'MP-AAAA-AAAA-2',
    });
    expect(outcome).toMatchObject({
      estimateMinor: 2240n,
      estimatedCount: 2,
      unknownEstimateCount: 0,
      undecidedCount: 1,
    });
  });

  it('never takes an unknown estimate for zero', () => {
    for (const orders of [new Map(), new Map([order(1, null)])]) {
      const outcome = check([line({ billedMinor: 0n })], { orders });
      expect(outcome.lines[0]).toMatchObject({ result: 'price-different', estimateMinor: null });
      expect(outcome).toMatchObject({ estimatedCount: 0, unknownEstimateCount: 1 });
    }
  });

  it('expects the price of the fleet that took the delivery over, not the quote of the first', () => {
    const orders = new Map([order(1, 1000n, 'zoom2u')]);
    const taken = (price: bigint | null) =>
      new Map([
        [
          booking(1).sellerOrderId,
          { fleet: 'uber_direct' as const, price: price === null ? null : money(price, currency) },
        ],
      ]);
    expect(check([line()], { orders, fallbacks: taken(1340n) }).lines[0]!.result).toBe('matched');
    expect(check([line()], { orders, fallbacks: taken(null) }).lines[0]!.estimateMinor).toBeNull();
    expect(check([line()], { orders }).lines[0]!.estimateMinor).toBeNull();
  });

  it('reads another currency as no estimate', () => {
    const orders = new Map([
      [
        booking(1).sellerOrderId,
        { reference: 'x', quote: { fleet: 'uber_direct', price: money(1340n, 'USD') } },
      ],
    ]);
    expect(check([line()], { orders }).lines[0]).toMatchObject({
      result: 'price-different',
      estimateMinor: null,
    });
  });

  it('finds a delivery by the order reference when its own does not name one', () => {
    const byReference = new Map([['MP-AAAA-AAAA-2', [booking(2).sellerOrderId]]]);
    const outcome = check(
      [
        line({ courierReference: 'gone', orderReference: 'MP-AAAA-AAAA-2', billedMinor: 900n }),
        line({ courierReference: 'del_1', orderReference: 'MP-AAAA-AAAA-2' }),
        line({ courierReference: 'gone', orderReference: 'nothing' }),
        line({ courierReference: null }),
      ],
      { byReference },
    );
    expect(results(outcome)).toEqual(['matched', 'matched', 'not-found', 'not-found']);
    expect(outcome.lines[1]!.booking!.id).toBe(booking(1).id);
  });

  it('takes an order of several sellers only when this fleet carried one part of it', () => {
    const both = new Map([['MP-AAAA-AAAA', [booking(1).sellerOrderId, booking(2).sellerOrderId]]]);
    const lines = [line({ courierReference: null, orderReference: 'MP-AAAA-AAAA' })];
    expect(results(check(lines, { byReference: both }))).toEqual(['not-found']);
    expect(results(check(lines, { byReference: both, bookings: [booking(1)] }))).toEqual([
      'matched',
    ]);
  });

  it('judges the first charge of a kind and calls the next one already billed', () => {
    const outcome = check([
      line(),
      line(),
      line({ kind: 'waiting', billedMinor: 200n }),
      line({ kind: 'waiting', billedMinor: 200n }),
      line({ kind: 'adjustment', billedMinor: -100n }),
      line({ kind: 'adjustment', billedMinor: -100n }),
      line({ kind: 'other', billedMinor: 50n }),
    ]);
    expect(results(outcome)).toEqual([
      'matched',
      'already-billed',
      'extra-charge',
      'already-billed',
      'extra-charge',
      'extra-charge',
      'extra-charge',
    ]);
    expect(outcome).toMatchObject({ estimateMinor: 1340n, estimatedCount: 1, undecidedCount: 6 });
  });

  it('knows a charge that stands on another invoice', () => {
    const charged = new Set([`${booking(1).id}|delivery`]);
    const outcome = check([line(), line({ kind: 'return' })], { charged });
    expect(results(outcome)).toEqual(['already-billed', 'extra-charge']);
    expect(outcome).toMatchObject({
      estimateMinor: 0n,
      estimatedCount: 0,
      unknownEstimateCount: 0,
    });
  });

  it('finds the booking an admin replaced: its charge is extra, with no estimate', () => {
    const outcome = check([line()], { bookings: [booking(1, { live: false })] });
    expect(outcome.lines[0]).toMatchObject({ result: 'extra-charge', estimateMinor: null });
    expect(outcome.unknownEstimateCount).toBe(0);
  });
});
