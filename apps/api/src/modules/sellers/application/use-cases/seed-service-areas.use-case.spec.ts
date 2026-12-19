import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { noRunOnce } from '../../../../../test/support/fake-run-once';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import {
  ServiceAreaSeeds,
  type MarketServiceAreaSeed,
  type SeededServiceArea,
  type ServiceAreaStore,
  type StoredServiceArea,
  type StoredServiceAreaOutline,
  type ServiceAreaHistoryRow,
} from '../../../../platform/market-config/service-area-store';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { ServiceAreaSetLock } from '../ports/service-area-set-lock';
import { SeedServiceAreas } from './seed-service-areas.use-case';

// The one-time seed of the ServiceArea store (ADR-0060 decision 1) in memory, on both Market
// fixtures. The tables, constraints and the lock are covered by test/db/service-area-store.db-spec.ts.

const START = Temporal.Instant.from('2026-12-19T02:00:00Z');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

const SEED: MarketServiceAreaSeed = {
  // Fleets per area from config/markets (phase 5); `east` is an area the store does not hold.
  fleets: new Map([
    ['north', ['mondapac_drive', 'uber_direct']],
    ['east', ['mondapac_drive']],
  ]),
  areas: [
    {
      code: 'north',
      names: { en: 'North' },
      region: 'QLD',
      sellerOnboardingEnabled: true,
      deliveryEnabled: false,
      postcodes: ['4000-4010', '4005-4020', '4100'],
    },
    {
      code: 'south',
      names: { en: 'South', fa: 'جنوب' },
      region: null,
      sellerOnboardingEnabled: false,
      deliveryEnabled: false,
      postcodes: ['4200'],
    },
  ],
  outlines: [
    {
      code: 'north',
      boundary: { type: 'MultiPolygon', coordinates: [] },
      postcodes: ['4000-4010', '4005-4020', '4100'],
      source: { name: 'n', licence: 'l', attribution: 'a' },
    },
  ],
};

class MemoryStore implements ServiceAreaStore {
  readonly areas: StoredServiceArea[] = [];
  readonly inserted: SeededServiceArea[] = [];
  fleetSeeded = false;
  failReads = false;

  countAreas(): Promise<number> {
    if (this.failReads) return Promise.reject(new Error('database down'));
    return Promise.resolve(this.areas.length);
  }

  listAreas(): Promise<readonly StoredServiceArea[]> {
    return Promise.resolve(this.areas);
  }

  findArea(_market: MarketContext, code: string): Promise<StoredServiceArea | null> {
    return Promise.resolve(this.areas.find((row) => row.code === code) ?? null);
  }

  listOutlines(): Promise<readonly StoredServiceAreaOutline[]> {
    return Promise.resolve([]);
  }

  insertSeeded(_market: MarketContext, seeded: SeededServiceArea): Promise<boolean> {
    if (this.areas.some((row) => row.code === seeded.area.code)) return Promise.resolve(false);
    this.inserted.push(seeded);
    this.areas.push({
      ...seeded.area,
      version: 1,
      archived: false,
      postcodes: seeded.area.postcodes,
      fleets: [],
    });
    return Promise.resolve(true);
  }

  setSwitch(): Promise<number | null> {
    return Promise.reject(new Error('the seed never switches'));
  }

  insertCreated(): Promise<boolean> {
    return Promise.reject(new Error('the seed never adds as an admin'));
  }

  updateArea(): Promise<number | null> {
    return Promise.reject(new Error('the seed never edits'));
  }

  archiveArea(): Promise<number | null> {
    return Promise.reject(new Error('the seed never archives'));
  }

  listFleets(): Promise<ReadonlyMap<string, readonly string[]> | null> {
    return Promise.reject(new Error('not used by the seed'));
  }

  seedFleets(
    _market: MarketContext,
    fleetsByArea: ReadonlyMap<string, readonly string[]>,
  ): Promise<boolean> {
    if (this.fleetSeeded) return Promise.resolve(false);
    this.fleetSeeded = true;
    for (const [index, row] of this.areas.entries()) {
      const fleets = fleetsByArea.get(row.code);
      if (!row.archived && fleets !== undefined) this.areas[index] = { ...row, fleets };
    }
    return Promise.resolve(true);
  }

  listHistory(): Promise<readonly ServiceAreaHistoryRow[]> {
    return Promise.resolve([]);
  }
}

function setUp(code: string, seeds = true) {
  const market = testMarketContext(code, 'default');
  const clock = new FixedClock(START);
  const ids = new SequenceIdGenerator(clock);
  const store = new MemoryStore();
  const audits: AuditEntry[] = [];
  const locks: string[] = [];
  const audit: AuditWriter = {
    record: (_c, entry) => {
      audits.push(entry);
      return Promise.resolve();
    },
  };
  const authorisation: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
  const units: string[] = [];
  const unitOfWork: UnitOfWork = {
    run: (_m, work, options) => {
      units.push(options?.readOnly === true ? 'read' : 'write');
      return work();
    },
    runOnce: noRunOnce,
  };
  const serviceAreaLock: ServiceAreaSetLock = {
    lock: (_m, mode) => {
      locks.push(mode);
      return Promise.resolve();
    },
  };
  const seed = new SeedServiceAreas(createUseCaseGate(markets, authorisation), {
    unitOfWork,
    serviceAreaStore: store,
    serviceAreaSeeds: new ServiceAreaSeeds(
      seeds ? new Map([[market.marketId, SEED]]) : new Map(),
    ).withFleets(() => SEED.fleets),
    serviceAreaLock,
    audit,
    ids,
    clock,
  });
  return {
    market,
    ids,
    store,
    audits,
    locks,
    units,
    seed,
    system: testCallContext(market, 'system'),
  };
}

describe.each(TEST_MARKET_IDS)('sellers.seed-service-areas in market %s', (code) => {
  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });
  afterAll(() => jest.restoreAllMocks());

  it('seeds every configured area once, under the exclusive lock, with one audit row each', async () => {
    const t = setUp(code);
    const done = await t.seed.execute(t.system, {});
    expect(done).toEqual({ ok: true, value: { seeded: 2, differences: 0, fleetAreas: 1 } });
    expect(t.units).toEqual(['write']);
    expect(t.locks).toEqual(['exclusive']);
    expect(t.store.inserted.map((row) => [row.area.code, row.outline?.code ?? null])).toEqual([
      ['north', 'north'],
      ['south', null],
    ]);
    expect(t.audits.map((entry) => [entry.action, entry.after])).toEqual([
      ['sellers.service-area.seeded', { postcodeEntries: 2, outline: true }],
      ['sellers.service-area.seeded', { postcodeEntries: 1, outline: false }],
      ['sellers.service-area.fleets-seeded', { fleetCount: 2 }],
    ]);
    expect(t.store.areas.map((row) => [row.code, row.fleets])).toEqual([
      ['north', ['mondapac_drive', 'uber_direct']],
      ['south', []],
    ]);
  });

  it('seeds the fleets once in a Market whose areas were seeded before phase 5', async () => {
    const t = setUp(code);
    t.store.areas.push({
      ...SEED.areas[0]!,
      version: 4,
      archived: false,
      postcodes: ['4000-4020', '4100'],
      fleets: [],
    });
    const first = await t.seed.execute(t.system, {});
    expect(first).toEqual({ ok: true, value: { seeded: 0, differences: 1, fleetAreas: 1 } });
    expect(t.store.areas[0]!.fleets).toEqual(['mondapac_drive', 'uber_direct']);
    // An admin clears every fleet; the seed never puts them back.
    t.store.areas[0] = { ...t.store.areas[0]!, fleets: [] };
    const again = await t.seed.execute(t.system, {});
    expect(again).toEqual({ ok: true, value: { seeded: 0, differences: 1, fleetAreas: 0 } });
    expect(t.store.areas[0].fleets).toEqual([]);
    expect(t.audits.map((entry) => entry.action)).toEqual(['sellers.service-area.fleets-seeded']);
  });

  it('never writes a Market that has areas, and counts what differs from configuration', async () => {
    const t = setUp(code);
    await t.seed.execute(t.system, {});
    // An admin turned delivery on in the store; configuration says off.
    const north = t.store.areas.findIndex((row) => row.code === 'north');
    t.store.areas[north] = {
      ...t.store.areas[north]!,
      postcodes: ['4100', '4000-4020'],
      deliveryEnabled: true,
    };
    t.store.areas.splice(
      t.store.areas.findIndex((row) => row.code === 'south'),
      1,
    );
    t.store.areas.push({
      code: 'south',
      names: { fa: 'جنوب', en: 'South' },
      region: null,
      sellerOnboardingEnabled: false,
      deliveryEnabled: false,
      version: 3,
      archived: false,
      postcodes: ['4200'],
      fleets: [],
    });
    const again = await t.seed.execute(t.system, {});
    expect(again).toEqual({ ok: true, value: { seeded: 0, differences: 1, fleetAreas: 0 } });
    expect(t.store.inserted).toHaveLength(2);
    expect(t.audits).toHaveLength(3);
  });

  it('throws on a read error instead of taking it for "no areas"', async () => {
    const t = setUp(code);
    t.store.failReads = true;
    await expect(t.seed.execute(t.system, {})).rejects.toThrow('database down');
    expect(t.store.inserted).toHaveLength(0);
  });

  it('does nothing for a Market without configuration, and refuses a person', async () => {
    const t = setUp(code, false);
    expect(await t.seed.execute(t.system, {})).toEqual({
      ok: true,
      value: { seeded: 0, differences: 0, fleetAreas: 0 },
    });
    expect(t.units).toEqual([]);
    const other = setUp(code);
    const admin = testCallContext(
      other.market,
      testAuthenticatedActor(other.market, {
        population: 'admin',
        accountId: other.ids.next<'Account'>(),
        sessionId: other.ids.next<'Session'>(),
        sellerId: null,
      }),
    );
    const refused = await other.seed.execute(admin, {});
    expect(refused.ok).toBe(false);
  });
});
