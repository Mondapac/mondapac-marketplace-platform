import { money, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac/shared-kernel/testing';
import { DeliveriesChangedQuery } from '../../src/modules/shipping/application/use-cases/deliveries-changed.use-case';
import { DeliveryReportCostsQuery } from '../../src/modules/shipping/application/use-cases/delivery-report-costs.use-case';
import {
  newBooking,
  type CarrierProgress,
} from '../../src/modules/shipping/domain/carrier-booking';
import { PrismaCarrierBookingRepository } from '../../src/modules/shipping/infrastructure/prisma-carrier-booking.repository';
import { PrismaCourierInvoiceReportReader } from '../../src/modules/shipping/infrastructure/prisma-courier-invoice-report.reader';
import { PrismaDeliveryChangesReader } from '../../src/modules/shipping/infrastructure/prisma-delivery-changes.reader';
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
      fields: {
        bookedFleet?: 'zoom2u' | 'mondapac_drive';
        bookedPrice: number | null;
        overCap: boolean;
      },
    ) =>
      inUnit(target, () =>
        ledger.recordFallback(target, {
          sellerOrderId,
          chargedFleet: 'uber_direct',
          bookedFleet: fields.bookedFleet ?? 'zoom2u',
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
      expect(answer.feesByReason.get(withBoth)).toEqual([
        { fleet: 'uber_direct', reason: 'waiting', amount: minor(200) },
      ]);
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
          invoiceReports: new PrismaCourierInvoiceReportReader(db.service),
        });
      const costs = async (
        sellerOrderIds: readonly Id<'SellerOrder'>[],
        target: MarketContext = market,
      ) => {
        const read = await query().execute(testCallContext(target, 'system'), { sellerOrderIds });
        if (!read.ok) throw new Error(read.error.code);
        return read.value;
      };
      // Fleets that shipping-carrier-bookings.db-spec.ts does not poll: it lists every open booking of
      // its fleet in the shared database.
      const book = async (
        sellerOrderId: Id<'SellerOrder'>,
        fleet: 'uber_direct' | 'mondapac_drive',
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
        await book(cheaper, 'mondapac_drive', 'cancelled').then((old) =>
          inUnit(market, () => bookings().supersede(market, old.id, T0)),
        );
        await book(cheaper, 'mondapac_drive');
        await inUnit(market, () =>
          ledger.recordFallback(market, {
            sellerOrderId: cheaper,
            chargedFleet: 'uber_direct',
            bookedFleet: 'mondapac_drive',
            chargedQuote: minor(1000),
            bookedPrice: minor(800),
            difference: minor(0),
            capMinor: 300,
            overCap: false,
            recordedAt: T0,
          }),
        );
        await book(unknownPrice, 'mondapac_drive');
        await fallback(market, unknownPrice, {
          bookedFleet: 'mondapac_drive',
          bookedPrice: null,
          overCap: true,
        });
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
                invoiced: null,
                charged: null,
              },
            ],
            [
              cheaper,
              {
                booking: { fleet: 'mondapac_drive', progress: 'booked' },
                fallback: { fleet: 'mondapac_drive', price: minor(800) },
                fees: null,
                invoiced: null,
                charged: null,
              },
            ],
            [
              unknownPrice,
              {
                booking: { fleet: 'mondapac_drive', progress: 'booked' },
                fallback: { fleet: 'mondapac_drive', price: null },
                fees: null,
                invoiced: null,
                charged: null,
              },
            ],
            [
              cancelled,
              {
                booking: { fleet: 'uber_direct', progress: 'cancelled' },
                fallback: null,
                fees: minor(200),
                invoiced: null,
                charged: null,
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

      describe('the changes of a window', () => {
        const changes = () =>
          new DeliveriesChangedQuery(openGate(), {
            unitOfWork: db.unitOfWork,
            changes: new PrismaDeliveryChangesReader(db.service),
          });
        // Days no other test writes on, one per test.
        const FEB = Temporal.Instant.from('2031-02-01T00:00:00Z');
        const page = async (
          window: { from: Temporal.Instant; to: Temporal.Instant },
          after: string | null = null,
          limit = 500,
          target: MarketContext = market,
        ) => {
          const read = await changes().execute(testCallContext(target, 'system'), {
            window,
            after,
            limit,
          });
          if (!read.ok) throw new Error(read.error.code);
          return read.value;
        };
        const bookAt = async (sellerOrderId: Id<'SellerOrder'>, at: Temporal.Instant) => {
          const booking = newBooking({
            id: ids.next<'CarrierBooking'>(),
            sellerOrderId,
            orderId: ids.next<'Order'>(),
            sellerId: ids.next<'Seller'>(),
            fleet: 'uber_direct',
            carrierReference: `changes-${ids.next()}`,
            carrierStatus: 'RAW_STATUS',
            trackingUrl: null,
            now: at,
          });
          await inUnit(market, () => bookings().insert(market, booking));
          return booking;
        };
        const feeAt = (sellerOrderId: Id<'SellerOrder'>, at: Temporal.Instant) =>
          inUnit(market, () =>
            ledger.recordFee(market, {
              id: ids.next<'FleetFee'>(),
              fleet: 'uber_direct',
              sellerOrderId,
              reason: 'cancel',
              amount: minor(90),
              externalRef: `changes-${ids.next()}`,
              occurredAt: T0,
              recordedAt: at,
            }),
          );
        const fallbackAt = (sellerOrderId: Id<'SellerOrder'>, at: Temporal.Instant) =>
          inUnit(market, () =>
            ledger.replaceFallback(market, {
              sellerOrderId,
              chargedFleet: 'uber_direct',
              bookedFleet: 'zoom2u',
              chargedQuote: minor(1000),
              bookedPrice: minor(1100),
              difference: minor(100),
              capMinor: 300,
              overCap: false,
              recordedAt: at,
            }),
          );

        it('names each seller order once, by id, whatever changed, inside [from, to) only', async () => {
          const at = FEB.add({ hours: 1 });
          const window = { from: at, to: at.add({ hours: 1 }) };
          const all = Array.from({ length: 5 }, () => ids.next<'SellerOrder'>()).sort();
          const [booked, moved, replaced, charged, early] = all as [
            Id<'SellerOrder'>,
            Id<'SellerOrder'>,
            Id<'SellerOrder'>,
            Id<'SellerOrder'>,
            Id<'SellerOrder'>,
          ];
          await bookAt(booked, at);
          await feeAt(booked, at);
          await feeAt(booked, at.add({ minutes: 1 }));
          // Booked before the window, moved on inside it.
          const old = await bookAt(moved, FEB);
          await inUnit(market, () =>
            bookings().save(
              market,
              { ...old, progress: 'cancelled', version: 2, updatedAt: at.add({ minutes: 5 }) },
              1,
            ),
          );
          await fallbackAt(replaced, FEB);
          await fallbackAt(replaced, at.add({ minutes: 59 }));
          await feeAt(charged, at.add({ minutes: 30 }));
          await feeAt(early, at.subtract({ minutes: 1 }));
          await feeAt(early, window.to);

          expect(await page(window)).toEqual({
            items: [booked, moved, replaced, charged],
            next: null,
          });
          const seen: string[] = [];
          let after: string | null = null;
          for (let guard = 0; guard < 10; guard += 1) {
            const one: { items: readonly string[]; next: string | null } = await page(
              window,
              after,
              1,
            );
            seen.push(...one.items);
            if (one.next === null) break;
            after = one.next;
          }
          expect(seen).toEqual([booked, moved, replaced, charged]);
          const elsewhere = await page(window, null, 500, other);
          expect(elsewhere.items.filter((id) => all.includes(id))).toEqual([]);
        });

        it('checks the request whole and admits only the system actor', async () => {
          const good = {
            window: { from: FEB, to: FEB.add({ hours: 1 }) },
            after: null as string | null,
            limit: 1,
          };
          for (const bad of [
            { ...good, window: null },
            { ...good, window: { from: null, to: FEB } },
            { ...good, window: { from: FEB, to: FEB } },
            { ...good, after: 'not-an-id' },
            { ...good, limit: 0 },
            { ...good, limit: 501 },
          ]) {
            const refused = await changes().execute(
              testCallContext(market, 'system'),
              bad as never,
            );
            expect(!refused.ok && refused.error.code).toBe('validation.failed');
          }
          await expectSystemOnly(code, (context) => changes().execute(context, good));
        });
      });
    });

    it('answers nothing for no ids', async () => {
      const answer = await inUnit(market, () => ledger.costsOf(market, []), true);
      expect(answer.fallbacks.size).toBe(0);
      expect(answer.fees.size).toBe(0);
    });
  },
);
