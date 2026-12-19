import { Temporal, ok } from '@mondapac/shared-kernel';
import type { Clock, MarketContext } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { SeededServiceArea } from '../../src/platform/market-config/service-area-store';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { PrismaServiceAreaReader } from '../../src/platform/persistence/service-areas/prisma-service-area-reader';
import { PrismaServiceAreaStore } from '../../src/platform/persistence/service-areas/prisma-service-area-store';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  randomUUID,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The ServiceArea reader of ADR-0060 (phase 1) on PostgreSQL, for both Market fixtures: every
// question reads the store, in the caller's unit or a read-only unit of its own, leaves archived
// areas out, keeps to its Market, and reads outlines only for the delivery map.

const AT = Temporal.Instant.from('2026-12-19T03:00:00Z');
const clock: Clock = { now: () => AT };
const ids = new UuidV7IdGenerator(clock);
const SOURCE = { name: 'Test postal areas', licence: 'CC BY 4.0', attribution: 'Test data' };
const SQUARE = {
  type: 'MultiPolygon' as const,
  coordinates: [
    [
      [
        [153, -27.5],
        [153.1, -27.5],
        [153.1, -27.4],
        [153, -27.5],
      ],
    ],
  ] as [number, number][][][],
};

describe.each(TEST_MARKETS)('service area reader in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let db: Persistence;
  let store: PrismaServiceAreaStore;
  let reader: PrismaServiceAreaReader;

  beforeAll(() => {
    db = createPersistence({ databaseUrl: testDatabaseUrl() });
    store = new PrismaServiceAreaStore(db.service);
    reader = new PrismaServiceAreaReader(store, db.unitOfWork, () => undefined);
  });
  afterAll(async () => {
    await db.close();
  });

  // Postcodes of their own (2000s for AU, 6000s for ZZ), apart from the store spec's blocks.
  let block = code === 'AU' ? 2000 : 6000;
  const nextBlock = (): number => (block += 10);
  const area = (): string => `r-${randomUUID().slice(0, 8)}`;
  const seeded = (
    areaCode: string,
    postcode: string,
    deliveryEnabled: boolean,
  ): SeededServiceArea => ({
    area: {
      code: areaCode,
      names: { en: 'Reader area' },
      region: null,
      sellerOnboardingEnabled: true,
      deliveryEnabled,
      postcodes: [postcode],
    },
    outline: { code: areaCode, boundary: SQUARE, postcodes: [postcode], source: SOURCE },
  });
  const insert = async (m: MarketContext, row: SeededServiceArea) => {
    const done = await db.unitOfWork.run(m, async () =>
      ok(await store.insertSeeded(m, row, { ids, clock })),
    );
    if (!done.ok) throw new Error('unreachable');
  };

  it('answers a committed area outside any unit, in its own read-only unit', async () => {
    const a = area();
    const postcode = `${nextBlock()}`;
    await insert(market, seeded(a, postcode, false));
    const directory = await reader.directoryOf(market);
    expect(directory.areaFor(market.marketId, postcode)?.code).toBe(a);
    expect(directory.areasOf(market.marketId).find((row) => row.code === a)).toMatchObject({
      names: { en: 'Reader area' },
      sellerOnboardingEnabled: true,
      deliveryEnabled: false,
    });
  });

  it('reads in the caller unit, so a use case sees its own uncommitted area', async () => {
    const a = area();
    const postcode = `${nextBlock()}`;
    const seen = await db.unitOfWork.run(market, async () => {
      await store.insertSeeded(market, seeded(a, postcode, false), { ids, clock });
      return ok((await reader.directoryOf(market)).areaFor(market.marketId, postcode)?.code);
    });
    expect(seen.ok && seen.value).toBe(a);
  });

  it('keeps to its Market', async () => {
    const a = area();
    const postcode = `${nextBlock()}`;
    await insert(market, seeded(a, postcode, true));
    const theirs = await reader.directoryOf(other);
    expect(theirs.areasOf(other.marketId).some((row) => row.code === a)).toBe(false);
    expect((await reader.deliveryMap(other)).areas.some((row) => row.code === a)).toBe(false);
  });

  it('serves outlines only for areas open for delivery, and leaves archived areas out', async () => {
    const open = area();
    const closed = area();
    const archived = area();
    const [p1, p2, p3] = [`${nextBlock()}`, `${nextBlock()}`, `${nextBlock()}`];
    await insert(market, seeded(open, p1, true));
    await insert(market, seeded(closed, p2, false));
    await insert(market, seeded(archived, p3, true));
    // Archive as the owner: the application role gets the UPDATE grant only in phase 2.
    const owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
    try {
      await owner.query(
        `UPDATE platform.service_areas
            SET archived_at = now(), archived_by_account_id = $3, seller_onboarding_enabled = false,
                delivery_enabled = false, version = version + 1
          WHERE market_id = $1 AND code = $2`,
        [market.marketId, archived, randomUUID()],
      );
    } finally {
      await owner.end();
    }

    const map = await reader.deliveryMap(market);
    const codes = map.areas.map((row) => row.code);
    expect(codes).toContain(open);
    expect(codes).not.toContain(closed);
    expect(codes).not.toContain(archived);
    expect(map.areas.find((row) => row.code === open)?.boundary).toEqual(SQUARE);
    expect(map.source).toEqual(SOURCE);

    const directory = await reader.directoryOf(market);
    expect(directory.areaFor(market.marketId, p3)).toBeUndefined();
    expect(directory.areasOf(market.marketId).some((row) => row.code === archived)).toBe(false);
  });

  it('answers the fleets from configuration until the fleet seed ran, then from the store (phase 5)', async () => {
    // A Market of its own, so no other test's fleet seed row is met.
    const own = testMarketContext(code, `t-${randomUUID().slice(0, 8)}`);
    const a = area();
    await insert(own, seeded(a, `${nextBlock()}`, true));
    const configured = new Map([[a, ['mondapac_drive', 'uber_direct']]]);
    const withConfig = new PrismaServiceAreaReader(
      store,
      db.unitOfWork,
      () => undefined,
      () => configured,
    );
    expect((await withConfig.fleetCoverageOf(own)).areasOf('uber_direct')).toEqual([a]);
    const done = await db.unitOfWork.run(own, async () =>
      ok(await store.seedFleets(own, new Map([[a, ['zoom2u']]]), { clock })),
    );
    expect(done.ok && done.value).toBe(true);
    const coverage = await withConfig.fleetCoverageOf(own);
    expect(coverage.areasOf('uber_direct')).toEqual([]);
    expect(coverage.fleetsOf(a)).toEqual(['zoom2u']);
  });

  it('throws on a read error, never answers "no areas"', async () => {
    const failing = new PrismaServiceAreaReader(
      Object.assign(Object.create(store) as PrismaServiceAreaStore, {
        listAreas: () => Promise.reject(new Error('database down')),
        listFleets: () => Promise.reject(new Error('database down')),
      }),
      db.unitOfWork,
      () => undefined,
    );
    await expect(failing.directoryOf(market)).rejects.toThrow('database down');
    await expect(failing.deliveryMap(market)).rejects.toThrow('database down');
    await expect(failing.fleetCoverageOf(market)).rejects.toThrow('database down');
  });
});
