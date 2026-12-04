import { ok, Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import {
  advanceBooking as advance,
  newBooking,
  type CarrierBooking,
} from '../../src/modules/shipping/domain/carrier-booking';
import { PrismaCarrierBookingRepository } from '../../src/modules/shipping/infrastructure/prisma-carrier-booking.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';

// The Fleet board read (shipping.carrier_bookings) on PostgreSQL in both Market fixtures: it keeps
// the pick-up and delivery times a booking records, reads only the caller's Market, and lists
// an open booking whatever its age but a finished one only when it changed in the period.

const advanceBooking = (...args: Parameters<typeof advance>): CarrierBooking => {
  const next = advance(...args);
  if (next === null) throw new Error('no change');
  return next;
};

const T0 = Temporal.Instant.from('2026-12-04T01:00:00Z');

describe.each(TEST_MARKETS)('fleet board read in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const ids = new UuidV7IdGenerator(new FixedClock(T0));
  let db: Persistence;
  let repository: PrismaCarrierBookingRepository;

  beforeAll(() => {
    db = createPersistence();
    repository = new PrismaCarrierBookingRepository(db.service);
  });
  afterAll(() => db.close());

  const unit = async <T>(target: MarketContext, work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };

  const stored = async (target: MarketContext, createdAt: Temporal.Instant, status: string) => {
    const booking = newBooking({
      id: ids.next<'CarrierBooking'>(),
      sellerOrderId: ids.next<'SellerOrder'>(),
      orderId: ids.next<'Order'>(),
      sellerId: ids.next<'Seller'>(),
      fleet: 'zoom2u',
      carrierReference: `board-${ids.next()}`,
      carrierStatus: status,
      now: createdAt,
    });
    await unit(target, () => repository.insert(target, booking));
    return booking;
  };

  it('records pick-up and delivery once, and reads them back with the Market scope', async () => {
    const booking = await stored(market, T0, 'BOARD_DELIVERED');
    await stored(other, T0, 'BOARD_OTHER');
    const picked = advanceBooking(
      booking,
      { progress: 'picked-up', carrierStatus: 'P' },
      T0.add({ minutes: 20 }),
    );
    const delivered = advanceBooking(
      picked,
      { progress: 'delivered', carrierStatus: 'D' },
      T0.add({ minutes: 50 }),
    );
    expect(delivered.pickedUpAt).toEqual(T0.add({ minutes: 20 }));
    expect(delivered.deliveredAt).toEqual(T0.add({ minutes: 50 }));
    await unit(market, () => repository.save(market, delivered, booking.version));

    const board = await unit(market, () => repository.fleetBoardData(market, T0));
    const mine = board.bookings.filter((row) => row.fleet === 'zoom2u');
    expect(mine.some((row) => row.deliveredAt?.equals(T0.add({ minutes: 50 })))).toBe(true);
    const theirs = await unit(other, () => repository.fleetBoardData(other, T0));
    expect(theirs.bookings.length).toBeGreaterThan(0);
    expect(board.bookings.length + theirs.bookings.length).toBeGreaterThanOrEqual(2);
  });

  it('lists an old open booking, and leaves out an old finished one', async () => {
    const longAgo = T0.subtract({ hours: 24 * 30 });
    const open = await stored(market, longAgo, 'BOARD_OLD_OPEN');
    const done = await stored(market, longAgo, 'BOARD_OLD_DONE');
    const finished = advanceBooking(
      done,
      { progress: 'delivered', carrierStatus: 'D' },
      longAgo.add({ hours: 1 }),
    );
    await unit(market, () => repository.save(market, finished, done.version));

    const board = await unit(market, () => repository.fleetBoardData(market, T0));
    const created = board.bookings.map((row) => row.createdAt.epochMilliseconds);
    expect(created).toContain(open.createdAt.epochMilliseconds);
    expect(
      board.bookings.filter((row) => row.progress === 'delivered' && row.createdAt.equals(longAgo)),
    ).toEqual([]);
  });
});
