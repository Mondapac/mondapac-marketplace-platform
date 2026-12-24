import { money, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac/shared-kernel/testing';
import { DeliveryReportCostsQuery } from '../../src/modules/shipping/application/use-cases/delivery-report-costs.use-case';
import {
  newBooking,
  type CarrierProgress,
} from '../../src/modules/shipping/domain/carrier-booking';
import { PrismaCarrierBookingRepository } from '../../src/modules/shipping/infrastructure/prisma-carrier-booking.repository';
import { PrismaFleetLedgerRepository } from '../../src/modules/shipping/infrastructure/prisma-fleet-ledger.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { expectSystemOnly, openGate } from '../support/system-only-denial';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';

// What the platform paid fleets beyond the quote (shipping.delivery_fallbacks and
// shipping.fleet_fees) for some seller orders, on PostgreSQL, as the application role, in both
// Market fixtures: the fallbacks and the summed fees of exactly the asked seller orders, in two
// reads, scoped to the caller's Market. The use case and its key are in
// src/modules/shipping/application/delivery-costs.spec.ts. Reporting's own read of the same delivery
// (`shipping.delivery-report-costs`, rule `system`) is tested here whole, booking included.

const T0 = Temporal.Instant.from('2026-12-04T09:00:00Z');

describe.each(TEST_MARKETS)(
  'fleet ledger costs of seller orders in market %s (database)',
  (code) => {
    const market = marketOf(code);
    const other = marketOf(otherMarketOf(code));
    const currency = code === 'AU' ? 'AUD' : 'JPY';
    const ids = new UuidV7IdGenerator(new FixedClock(T0));
    let db: Persistence;
    let ledger: PrismaFleetLedgerRepository;

    beforeAll(() => {
      db = createPersistence();
      ledger = new PrismaFleetLedgerRepository(db.service);
    });
    afterAll(() => db.close());

    const inUnit = async <T>(target: MarketContext, work: () => Promise<T>, readOnly = false) => {
      const result = await db.unitOfWork.run(target, async () => ok(await work()), { readOnly });
      if (!result.ok) throw new Error('unit failed');
      return result.value;
    };
    const minor = (amount: number) => money(BigInt(amount), currency);
    const fee = (target: MarketContext, sellerOrderId: Id<'SellerOrder'>, amount: number) =>
      inUnit(target, () =>
        ledger.recordFee(target, {
          id: ids.next<'FleetFee'>(),
          fleet: 'uber_direct',
          sellerOrderId,
          reason: 'waiting',
          amount: minor(amount),
          externalRef: `ref-${ids.next<'FleetFee'>()}`,
          occurredAt: T0,
          recordedAt: T0,
        }),
      );
    const fallback = (
      target: MarketContext,
      sellerOrderId: Id<'SellerOrder'>,
      fields: { bookedPrice: number | null; overCap: boolean },
    ) =>
      inUnit(target, () =>
        ledger.recordFallback(target, {
          sellerOrderId,
          chargedFleet: 'uber_direct',
          bookedFleet: 'zoom2u',
          chargedQuote: minor(1000),
          bookedPrice: fields.bookedPrice === null ? null : minor(fields.bookedPrice),
          difference: fields.bookedPrice === null ? null : minor(fields.bookedPrice - 1000),
          capMinor: 300,
          overCap: fields.overCap,
          recordedAt: T0,
        }),
      );

    it('answers the fallbacks and the summed fees of the asked seller orders only', async () => {
      const withBoth = ids.next<'SellerOrder'>();
      const feesOnly = ids.next<'SellerOrder'>();
      const fallbackOnly = ids.next<'SellerOrder'>();
      const unknownPrice = ids.next<'SellerOrder'>();
      const notAsked = ids.next<'SellerOrder'>();
      const nothing = ids.next<'SellerOrder'>();
      await fallback(market, withBoth, { bookedPrice: 1400, overCap: true });
      await fee(market, withBoth, 150);
      await fee(market, withBoth, 50);
      await fee(market, feesOnly, 75);
      await fallback(market, fallbackOnly, { bookedPrice: 1200, overCap: false });
      await fallback(market, unknownPrice, { bookedPrice: null, overCap: true });
      await fallback(market, notAsked, { bookedPrice: 1100, overCap: false });

      const answer = await inUnit(
        market,
        () => ledger.costsOf(market, [withBoth, feesOnly, fallbackOnly, unknownPrice, nothing]),
        true,
      );

      expect([...answer.fallbacks.keys()].sort()).toEqual(
        [withBoth, fallbackOnly, unknownPrice].sort(),
      );
      expect(answer.fallbacks.get(withBoth)).toMatchObject({
        chargedFleet: 'uber_direct',
        bookedFleet: 'zoom2u',
        chargedQuote: minor(1000),
        bookedPrice: minor(1400),
        difference: minor(400),
        capMinor: 300,
        overCap: true,
      });
      expect(answer.fallbacks.get(unknownPrice)).toMatchObject({
        bookedPrice: null,
        difference: null,
        overCap: true,
      });
      expect([...answer.fees.keys()].sort()).toEqual([withBoth, feesOnly].sort());
      expect(answer.fees.get(withBoth)).toEqual(minor(200));
      expect(answer.fees.get(feesOnly)).toEqual(minor(75));
    });

    it("never answers another Market's fallback or fees", async () => {
      const mine = ids.next<'SellerOrder'>();
      await fallback(other, mine, { bookedPrice: 1400, overCap: false });
      await fee(other, mine, 90);
      const answer = await inUnit(market, () => ledger.costsOf(market, [mine]), true);
      expect(answer.fallbacks.size).toBe(0);
      expect(answer.fees.size).toBe(0);
    });

    describe('for the delivery cost report', () => {
      const bookings = () => new PrismaCarrierBookingRepository(db.service);
      const query = () =>
        new DeliveryReportCostsQuery(openGate(), {
          unitOfWork: db.unitOfWork,
          bookings: bookings(),
          ledger,
        });
      const costs = async (
        sellerOrderIds: readonly Id<'SellerOrder'>[],
        target: MarketContext = market,
      ) => {
        const read = await query().execute(testCallContext(target, 'system'), { sellerOrderIds });
        if (!read.ok) throw new Error(read.error.code);
        return read.value;
      };
      const book = async (
        sellerOrderId: Id<'SellerOrder'>,
        fleet: 'uber_direct' | 'zoom2u',
        progress: CarrierProgress = 'booked',
      ) => {
        const booking = {
          ...newBooking({
            id: ids.next<'CarrierBooking'>(),
            sellerOrderId,
            orderId: ids.next<'Order'>(),
            sellerId: ids.next<'Seller'>(),
            fleet,
            carrierReference: `secret-${ids.next()}`,
            carrierStatus: 'RAW_STATUS',
            trackingUrl: 'https://track.example/secret',
            now: T0,
          }),
          progress,
        };
        expect(await inUnit(market, () => bookings().insert(market, booking))).toBe('inserted');
        return booking;
      };

      it('answers the live booking, the booked price and the fees, and unknown as null', async () => {
        const booked = ids.next<'SellerOrder'>();
        const cheaper = ids.next<'SellerOrder'>();
        const unknownPrice = ids.next<'SellerOrder'>();
        const cancelled = ids.next<'SellerOrder'>();
        const waiting = ids.next<'SellerOrder'>();
        await book(booked, 'uber_direct');
        // The replacement costs 800 against a quote of 1000: the stored difference is 0.
        await book(cheaper, 'zoom2u', 'cancelled').then((old) =>
          inUnit(market, () => bookings().supersede(market, old.id, T0)),
        );
        await book(cheaper, 'zoom2u');
        await inUnit(market, () =>
          ledger.recordFallback(market, {
            sellerOrderId: cheaper,
            chargedFleet: 'uber_direct',
            bookedFleet: 'zoom2u',
            chargedQuote: minor(1000),
            bookedPrice: minor(800),
            difference: minor(0),
            capMinor: 300,
            overCap: false,
            recordedAt: T0,
          }),
        );
        await book(unknownPrice, 'zoom2u');
        await fallback(market, unknownPrice, { bookedPrice: null, overCap: true });
        await book(cancelled, 'uber_direct', 'cancelled');
        await fee(market, cancelled, 150);
        await fee(market, cancelled, 50);

        const answer = await costs([booked, cheaper, unknownPrice, cancelled, waiting, booked]);
        // Whole objects: no carrier reference, tracking link or raw status can be in them.
        expect(answer).toEqual(
          new Map([
            [
              booked,
              {
                booking: { fleet: 'uber_direct', progress: 'booked' },
                fallback: null,
                fees: null,
              },
            ],
            [
              cheaper,
              {
                booking: { fleet: 'zoom2u', progress: 'booked' },
                fallback: { fleet: 'zoom2u', price: minor(800) },
                fees: null,
              },
            ],
            [
              unknownPrice,
              {
                booking: { fleet: 'zoom2u', progress: 'booked' },
                fallback: { fleet: 'zoom2u', price: null },
                fees: null,
              },
            ],
            [
              cancelled,
              {
                booking: { fleet: 'uber_direct', progress: 'cancelled' },
                fallback: null,
                fees: minor(200),
              },
            ],
          ]),
        );
        expect((await costs([booked, cheaper, cancelled], other)).size).toBe(0);
      });

      it('checks the request whole and admits only the system actor', async () => {
        const system = testCallContext(market, 'system');
        for (const sellerOrderIds of [
          null,
          ['not-an-id'],
          Array.from({ length: 101 }, () => ids.next<'SellerOrder'>()),
        ]) {
          const refused = await query().execute(system, { sellerOrderIds });
          expect(!refused.ok && refused.error.code).toBe('validation.failed');
        }
        expect((await costs([])).size).toBe(0);
        await expectSystemOnly(code, (context) => query().execute(context, { sellerOrderIds: [] }));
      });
    });

    it('answers nothing for no ids', async () => {
      const answer = await inUnit(market, () => ledger.costsOf(market, []), true);
      expect(answer.fallbacks.size).toBe(0);
      expect(answer.fees.size).toBe(0);
    });
  },
);
