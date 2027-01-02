import { money, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac/shared-kernel/testing';
import { DeliveryReportCostsQuery } from '../../src/modules/shipping/application/use-cases/delivery-report-costs.use-case';
import { newBooking } from '../../src/modules/shipping/domain/carrier-booking';
import type { CarrierCharge } from '../../src/modules/shipping/domain/carrier-charge';
import { PrismaCarrierBookingRepository } from '../../src/modules/shipping/infrastructure/prisma-carrier-booking.repository';
import { PrismaCourierInvoiceReportReader } from '../../src/modules/shipping/infrastructure/prisma-courier-invoice-report.reader';
import { PrismaDeliveryChangesReader } from '../../src/modules/shipping/infrastructure/prisma-delivery-changes.reader';
import { PrismaFleetLedgerRepository } from '../../src/modules/shipping/infrastructure/prisma-fleet-ledger.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { openGate } from '../support/system-only-denial';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';

// What a courier says it charged (shipping.carrier_charges), on PostgreSQL, as the application role,
// in both Market fixtures: each line once, insert-only, whatever became of its booking; two lines of
// one booking are never summed beside each other; and what the database refuses.

// A day no other spec writes changes on.
const T0 = Temporal.Instant.from('2031-04-01T09:00:00Z');
const CHECK = '23514';
const DENIED = '42501';

describe.each(TEST_MARKETS)('carrier charges in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  const minor = (amount: number) => money(BigInt(amount), currency);
  const ids = new UuidV7IdGenerator(new FixedClock(T0));
  let db: Persistence;
  let ledger: PrismaFleetLedgerRepository;
  let bookings: PrismaCarrierBookingRepository;

  beforeAll(() => {
    db = createPersistence();
    ledger = new PrismaFleetLedgerRepository(db.service);
    bookings = new PrismaCarrierBookingRepository(db.service);
  });
  afterAll(() => db.close());

  const inUnit = async <T>(target: MarketContext, work: () => Promise<T>, readOnly = false) => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()), { readOnly });
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const book = async (sellerOrderId = ids.next<'SellerOrder'>(), chargedQuote = true) => {
    const booking = newBooking({
      id: ids.next<'CarrierBooking'>(),
      sellerOrderId,
      orderId: ids.next<'Order'>(),
      sellerId: ids.next<'Seller'>(),
      fleet: 'mondapac_drive',
      carrierReference: ids.next(),
      carrierStatus: 'SCHEDULED',
      chargedQuote: chargedQuote ? minor(1000) : null,
      now: T0,
    });
    expect(await inUnit(market, () => bookings.insert(market, booking))).toBe('inserted');
    return booking;
  };
  const line = (
    amount: number,
    minutes: number,
    kind: CarrierCharge['kind'] = 'delivery-fee',
  ): CarrierCharge => ({
    externalRef: ids.next(),
    kind,
    amount: minor(amount),
    tax: minor(0),
    capped: false,
    occurredAt: T0,
    recordedAt: T0.add({ minutes }),
  });
  const record = (
    booking: Awaited<ReturnType<typeof book>>,
    charge: CarrierCharge,
    at: Temporal.Instant = T0,
  ) => ledger.recordCharge(market, booking, charge, { id: ids.next<'CarrierCharge'>(), at });
  const chargesOf = async (sellerOrderId: Id<'SellerOrder'>, target = market) =>
    (await inUnit(target, () => ledger.chargesOf(target, [sellerOrderId]), true)).get(
      sellerOrderId,
    ) ?? [];

  it('keeps the quote the buyer was charged for with the booking, whatever is saved later', async () => {
    const booking = await book();
    const without = await book(undefined, false);
    await inUnit(market, () =>
      bookings.save(
        market,
        { ...booking, version: 2, carrierStatus: 'ASSIGNED', chargedQuote: minor(9) },
        1,
      ),
    );
    const read = (sellerOrderId: Id<'SellerOrder'>) =>
      inUnit(market, () => bookings.findBySellerOrder(market, sellerOrderId), true);
    expect(await read(booking.sellerOrderId)).toMatchObject({
      version: 2,
      chargedQuote: minor(1000),
      chargesOverCapAt: null,
    });
    expect((await read(without.sellerOrderId))!.chargedQuote).toBeNull();
  });

  it('stores each line once, in the order the courier recorded them, in its Market only', async () => {
    const booking = await book();
    const waiting = line(200, 2, 'waiting-fee');
    const trip = line(1000, 1);
    const credit = { ...line(-50, 3, 'credit'), tax: minor(-5), capped: true };
    for (const charge of [waiting, trip, credit]) {
      expect(await inUnit(market, () => record(booking, charge))).toBe('recorded');
    }
    expect(await inUnit(market, () => record(booking, trip))).toBe('duplicate');

    const stored = await chargesOf(booking.sellerOrderId);
    expect(stored).toEqual(
      [trip, waiting, credit].map((charge) => ({
        ...charge,
        bookingId: booking.id,
        fleet: 'mondapac_drive',
        superseded: false,
      })),
    );
    expect(await chargesOf(booking.sellerOrderId, other)).toEqual([]);
    const refs = [trip.externalRef, ids.next()];
    const held = (target: MarketContext) =>
      inUnit(target, () => ledger.heldCharges(target, 'mondapac_drive', refs), true);
    expect(await held(market)).toEqual(new Set([trip.externalRef]));
    expect(await held(other)).toEqual(new Set());
  });

  it('finds a booking an admin replaced, and its lines still count', async () => {
    const old = await book();
    await inUnit(market, () => bookings.supersede(market, old.id, T0));
    const find = (target: MarketContext) =>
      inUnit(
        target,
        () => bookings.findChargeable(target, 'mondapac_drive', old.carrierReference),
        true,
      );
    expect((await find(market))?.id).toBe(old.id);
    expect(await find(other)).toBeNull();
    await inUnit(market, () => record(old, line(300, 1, 'cancellation-fee')));
    expect(await chargesOf(old.sellerOrderId)).toMatchObject([
      { bookingId: old.id, superseded: true },
    ]);
  });

  it('lets one unit at a time add to a booking, so the later one sees both lines', async () => {
    const booking = await book();
    const add = (amount: number, minutes: number) =>
      inUnit(market, async () => {
        await record(booking, line(amount, minutes));
        // Time for the other unit to reach the booking's row.
        await new Promise((resolve) => setTimeout(resolve, 100));
        const all = await ledger.chargesOf(market, [booking.sellerOrderId]);
        return all.get(booking.sellerOrderId)!.length;
      });
    expect((await Promise.all([add(1, 1), add(2, 2)])).sort()).toEqual([1, 2]);
  });

  it('marks a booking over the cap once', async () => {
    const booking = await book();
    const mark = (target: MarketContext) =>
      inUnit(target, () => ledger.markChargesOverCap(target, booking.id, T0));
    expect(await mark(other)).toBe(false);
    expect(await mark(market)).toBe(true);
    expect(await mark(market)).toBe(false);
  });

  it('moves the place in the list forward only, per Market', async () => {
    const read = (target: MarketContext) =>
      inUnit(target, () => ledger.chargesReadUntil(target, 'fake_test'), true);
    const move = (until: Temporal.Instant) =>
      inUnit(market, () => ledger.moveChargesReadUntil(market, 'fake_test', until, T0));
    const before = await read(other);
    await move(T0);
    await move(T0.add({ minutes: 5 }));
    await move(T0.add({ minutes: 1 }));
    expect(await read(market)).toEqual(T0.add({ minutes: 5 }));
    expect(await read(other)).toEqual(before);
  });

  it('answers the charges to the cost report and names the delivery as changed', async () => {
    const booking = await book();
    const window = { from: T0.add({ hours: 5 }), to: T0.add({ hours: 6 }) };
    await inUnit(market, async () => {
      await record(booking, line(1100, 1), window.from);
      await record(booking, line(150, 2, 'waiting-fee'), window.from);
      await record(booking, line(-100, 3, 'credit'), window.from);
    });
    const query = new DeliveryReportCostsQuery(openGate(), {
      unitOfWork: db.unitOfWork,
      bookings,
      ledger,
      invoiceReports: new PrismaCourierInvoiceReportReader(db.service),
    });
    const costs = await query.execute(testCallContext(market, 'system'), {
      sellerOrderIds: [booking.sellerOrderId],
    });
    expect(costs).toMatchObject({ ok: true });
    expect(costs.ok && costs.value.get(booking.sellerOrderId)).toEqual({
      booking: { fleet: 'mondapac_drive', progress: 'booked' },
      fallback: null,
      fees: minor(150),
      invoiced: null,
      charged: { price: minor(1100), cancelCharged: false, other: minor(-100) },
    });
    const changes = new PrismaDeliveryChangesReader(db.service);
    expect(await inUnit(market, () => changes.changedIn(market, window, null, 100), true)).toEqual([
      booking.sellerOrderId,
    ]);
  });

  it('refuses what the application never writes, and any change of a line', async () => {
    const booking = await book();
    const refused = (charge: CarrierCharge, reason: string) =>
      expect(inUnit(market, () => record(booking, charge))).rejects.toThrow(reason);
    await refused(line(-1, 1), CHECK);
    await refused(line(1, 1, 'credit'), CHECK);
    await refused({ ...line(100, 1), tax: minor(101) }, CHECK);
    await refused({ ...line(-100, 1, 'credit'), tax: minor(5) }, CHECK);
    await refused({ ...line(1, 1), externalRef: '' }, CHECK);
    await refused({ ...line(1, 1), kind: 'toll-fee' as never }, CHECK);

    await inUnit(market, () => record(booking, line(1, 1)));
    const where = { marketId: market.marketId, bookingId: booking.id };
    await expect(
      inUnit(market, () =>
        db.service.tx(market).shippingCarrierCharge.updateMany({ where, data: { amount: 2n } }),
      ),
    ).rejects.toThrow(DENIED);
    await expect(
      inUnit(market, () => db.service.tx(market).shippingCarrierCharge.deleteMany({ where })),
    ).rejects.toThrow(DENIED);
    await expect(
      inUnit(market, () =>
        db.service.tx(market).shippingCarrierBooking.updateMany({
          where: { marketId: market.marketId, id: booking.id },
          data: { chargedQuote: 1n },
        }),
      ),
    ).rejects.toThrow(DENIED);
  });
});
