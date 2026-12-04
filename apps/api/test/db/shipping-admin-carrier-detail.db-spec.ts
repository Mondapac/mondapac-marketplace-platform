import { money, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { PrismaFleetLedgerRepository } from '../../src/modules/shipping/infrastructure/prisma-fleet-ledger.repository';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';

// The two ledger reads behind the admin order page's courier and fleet-cost cards
// (shipping.fleet_fees and shipping.delivery_fallbacks) on PostgreSQL, as the application role,
// in both Market fixtures: the fallback of one seller order, the sum of its fees, and nothing
// from another Market.

const T0 = Temporal.Instant.from('2026-12-04T01:00:00Z');

describe.each(TEST_MARKETS)('admin carrier detail ledger reads in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const ids = new UuidV7IdGenerator(new FixedClock(T0));
  let db: Persistence;
  let ledger: PrismaFleetLedgerRepository;

  beforeAll(() => {
    db = createPersistence();
    ledger = new PrismaFleetLedgerRepository(db.service);
  });
  afterAll(() => db.close());

  const inUnit = async <T>(target: MarketContext, work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };

  const fee = (sellerOrderId: Id<'SellerOrder'>, amount: bigint, n: number) => ({
    id: ids.next<'FleetFee'>(),
    fleet: 'uber_direct' as const,
    sellerOrderId,
    reason: 'waiting' as const,
    amount: money(amount, 'AUD'),
    externalRef: `fee-${ids.next()}-${n}`,
    occurredAt: T0,
    recordedAt: T0,
  });

  it('reads the fallback of a seller order, and null when there is none', async () => {
    const sellerOrderId = ids.next<'SellerOrder'>();
    await inUnit(market, () =>
      ledger.recordFallback(market, {
        sellerOrderId,
        chargedFleet: 'mondapac_drive',
        bookedFleet: 'uber_direct',
        chargedQuote: money(990n, 'AUD'),
        bookedPrice: money(1240n, 'AUD'),
        difference: money(250n, 'AUD'),
        capMinor: 300,
        overCap: false,
        recordedAt: T0,
      }),
    );

    const found = await inUnit(market, () => ledger.findFallback(market, sellerOrderId));
    expect(found).toMatchObject({
      chargedFleet: 'mondapac_drive',
      bookedFleet: 'uber_direct',
      chargedQuote: money(990n, 'AUD'),
      bookedPrice: money(1240n, 'AUD'),
      difference: money(250n, 'AUD'),
      capMinor: 300,
      overCap: false,
    });
    expect(
      await inUnit(market, () => ledger.findFallback(market, ids.next<'SellerOrder'>())),
    ).toBeNull();
    expect(await inUnit(other, () => ledger.findFallback(other, sellerOrderId))).toBeNull();
  });

  it('keeps a price that could not be read as null', async () => {
    const sellerOrderId = ids.next<'SellerOrder'>();
    await inUnit(market, () =>
      ledger.recordFallback(market, {
        sellerOrderId,
        chargedFleet: 'mondapac_drive',
        bookedFleet: 'zoom2u',
        chargedQuote: money(990n, 'AUD'),
        bookedPrice: null,
        difference: null,
        capMinor: 300,
        overCap: true,
        recordedAt: T0,
      }),
    );
    const found = await inUnit(market, () => ledger.findFallback(market, sellerOrderId));
    expect(found).toMatchObject({ bookedPrice: null, difference: null, overCap: true });
  });

  it('sums the fees of one seller order and answers null without any', async () => {
    const sellerOrderId = ids.next<'SellerOrder'>();
    await inUnit(market, async () => {
      await ledger.recordFee(market, fee(sellerOrderId, 100n, 1));
      await ledger.recordFee(market, fee(sellerOrderId, 50n, 2));
      await ledger.recordFee(market, fee(ids.next<'SellerOrder'>(), 999n, 3));
    });

    expect(await inUnit(market, () => ledger.feesTotalOf(market, sellerOrderId))).toEqual(
      money(150n, 'AUD'),
    );
    expect(
      await inUnit(market, () => ledger.feesTotalOf(market, ids.next<'SellerOrder'>())),
    ).toBeNull();
    expect(await inUnit(other, () => ledger.feesTotalOf(other, sellerOrderId))).toBeNull();
  });
});
