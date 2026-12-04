import { money, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { PrismaFleetLedgerRepository } from '../../src/modules/shipping/infrastructure/prisma-fleet-ledger.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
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
// src/modules/shipping/application/delivery-costs.spec.ts.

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

    it('answers nothing for no ids', async () => {
      const answer = await inUnit(market, () => ledger.costsOf(market, []), true);
      expect(answer.fallbacks.size).toBe(0);
      expect(answer.fees.size).toBe(0);
    });
  },
);
