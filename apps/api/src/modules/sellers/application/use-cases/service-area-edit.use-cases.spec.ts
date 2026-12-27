import { LiveCourierSwitches } from '../../../../platform/market-config/courier-switches';
import { InMemorySellerAreaStamps } from '../../../../../test/support/in-memory-seller-area-stamps';
import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, MarketId, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { noRunOnce } from '../../../../../test/support/fake-run-once';
import { InMemoryServiceAreaStore } from '../../../../../test/support/in-memory-service-area-store';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_POSTAL_AREA_DIRS,
} from '../../../../../test/support/test-config';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type {
  AuthorisationCheck,
  ConsumedStepUp,
  StepUpProofConsumer,
  StepUpRefusal,
} from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import {
  PostalAreaOutlines,
  type BuiltAreaOutline,
} from '../../../../platform/market-config/service-area-outline';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { MarketConfigServiceAreaRules } from '../../infrastructure/market-config-service-area-rules';
import { areaTargetId } from '../../../../platform/market-config/area-target-id';
import { ServiceAreaArchiveUseCase } from './service-area-archive.use-case';
import { ServiceAreaArchiveCheck } from './service-area-archive-check.use-case';
import { ServiceAreaCheck } from './service-area-check.use-case';
import { ServiceAreaCreateUseCase } from './service-area-create.use-case';
import { ServiceAreaEditUseCase } from './service-area-edit.use-case';
import { ServiceAreaRead } from './service-area-read.use-case';

// Add, edit and archive a service area and the form's Check (ADR-0060 phase 3) in memory, on both
// Market fixtures with their real postcode pattern and region table. The PostgreSQL store is
// test/db/service-area-store.db-spec.ts; HTTP and the step-up guard are
// test/service-area-editor.e2e.spec.ts.

const START = Temporal.Instant.from('2026-12-19T12:00:00Z');
const VERIFIED = Temporal.Instant.from('2026-12-19T11:59:00Z');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

/** Postcodes of each fixture: a held area, a new free list, one outside the region, a bad one. */
const DATA = {
  AU: {
    region: 'QLD',
    otherRegion: 'NSW',
    held: ['4000-4179'],
    free: ['4208-4230'],
    freeCount: 23,
    more: ['4208-4230', '4270'],
    outside: '2000',
    badPattern: '400',
    taken: '4100',
  },
  ZZ: {
    region: 'ZA',
    otherRegion: 'ZB',
    held: ['1000001-1000002'],
    free: ['3000001-3000003'],
    freeCount: 3,
    more: ['3000001-3000003', '3000010'],
    outside: '5000001',
    badPattern: '12345',
    taken: '1000002',
  },
} as const;

function setUp() {
  const clock = new FixedClock(START);
  const ids = new SequenceIdGenerator(clock);
  const store = new InMemoryServiceAreaStore();
  const audits: AuditEntry[] = [];
  const audit: AuditWriter = {
    record: (_context, entry) => {
      audits.push(entry);
      return Promise.resolve();
    },
  };
  let manager = true;
  const authorisation: AuthorisationCheck = {
    check: (_context, declaration) => {
      const keys: readonly string[] =
        declaration.rule.kind === 'permissions' ? declaration.rule.allOf : [];
      const allowed = manager || !keys.includes('sellers.service-area.manage');
      return Promise.resolve(
        allowed ? { allowed: true } : { allowed: false, denial: { code: 'access.denied' } },
      );
    },
  };
  const gate = createUseCaseGate(markets, authorisation);
  const units: string[] = [];
  const locks: string[] = [];
  const unitOfWork: UnitOfWork = {
    run: ((_market: unknown, work: () => Promise<unknown>, options?: { readOnly?: boolean }) => {
      units.push(options?.readOnly === true ? 'read' : 'write');
      return work();
    }) as UnitOfWork['run'],
    runOnce: noRunOnce,
  };
  const spent: string[] = [];
  let refusal: StepUpRefusal | null = null;
  const stepUp: StepUpProofConsumer = {
    consume: (_context: CallContext, actionKey: string) => {
      if (refusal !== null) {
        return Promise.resolve(err(refusal) as Result<ConsumedStepUp, StepUpRefusal>);
      }
      spent.push(actionKey);
      return Promise.resolve(ok({ sessionId: ids.next<'Session'>(), verifiedAt: VERIFIED }));
    },
  };
  const counts = new Map<string, number>();
  const stamps = new InMemorySellerAreaStamps();
  const built: string[][] = [];
  let outline: BuiltAreaOutline | null = {
    boundary: {
      type: 'MultiPolygon',
      coordinates: [
        [
          [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 0],
          ],
        ],
      ],
    },
    source: { name: 'n', licence: 'l', attribution: 'a' },
    postalAreas: 3,
    points: 4,
  };
  const deps = {
    unitOfWork,
    serviceAreaStore: store,
    serviceAreaLock: {
      lock: (_market: unknown, mode: 'shared' | 'exclusive') => {
        locks.push(mode);
        return Promise.resolve();
      },
    },
    sellerCounts: { countsOf: () => Promise.resolve(new Map(counts)) },
    areaStamps: stamps,
    serviceAreaRules: new MarketConfigServiceAreaRules(markets, new LiveCourierSwitches(markets)),
    serviceAreaOutlines: {
      build: (_market: MarketId, entries: readonly string[]) => {
        built.push([...entries]);
        return outline;
      },
    },
    audit,
    stepUp,
    ids,
    clock,
  };
  return {
    ids,
    store,
    audits,
    units,
    locks,
    spent,
    counts,
    stamps,
    built,
    setOutline: (value: BuiltAreaOutline | null) => void (outline = value),
    refuse: (value: StepUpRefusal) => void (refusal = value),
    notManager: () => void (manager = false),
    read: new ServiceAreaRead(gate, deps),
    check: new ServiceAreaCheck(gate, deps),
    create: new ServiceAreaCreateUseCase(gate, deps),
    edit: new ServiceAreaEditUseCase(gate, deps),
    archive: new ServiceAreaArchiveUseCase(gate, deps),
    archiveCheck: new ServiceAreaArchiveCheck(gate, deps),
  };
}
type Setup = ReturnType<typeof setUp>;

const marketOf = (code: string) => testMarketContext(code, 'default');

const contextOf = (t: Setup, code: string, actingAs = false): CallContext => {
  const market = marketOf(code);
  const actor = testAuthenticatedActor(market, {
    population: 'admin',
    accountId: t.ids.next<'Account'>(),
    sessionId: t.ids.next<'Session'>(),
    sellerId: null,
  });
  const context = testCallContext(market, actor);
  return actingAs
    ? ({
        ...context,
        actor: { ...context.actor, actingAs: { adminAccountId: t.ids.next<'Account'>() } },
      } as unknown as CallContext)
    : context;
};

beforeAll(() => {
  jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});

afterAll(() => {
  jest.restoreAllMocks();
});

describe.each(TEST_MARKET_IDS)('service area editor (%s)', (code) => {
  const d = DATA[code as keyof typeof DATA];

  function withHarbour(t: Setup) {
    t.store.put(marketOf(code), {
      code: 'harbour',
      names: { en: 'Harbour', fr: 'Port' },
      region: d.region,
      postcodes: [...d.held],
      version: 3,
    });
  }

  describe('create', () => {
    it('adds an area with both switches off, its outline, a created row and an audit row', async () => {
      const t = setUp();
      withHarbour(t);
      const context = contextOf(t, code);
      const result = await t.create.execute(context, {
        body: {
          code: 'gold-coast',
          name: ' Gold Coast ',
          region: d.region,
          postcodes: [...d.free],
        },
      });

      expect(result).toEqual(ok({ code: 'gold-coast', version: 1, changed: true }));
      expect(t.store.area(marketOf(code), 'gold-coast')).toEqual(
        expect.objectContaining({
          names: { en: 'Gold Coast' },
          region: d.region,
          sellerOnboardingEnabled: false,
          deliveryEnabled: false,
          version: 1,
          postcodes: [...d.free],
        }) as unknown,
      );
      expect(t.store.outlines.get(`${code}:gold-coast`)?.postcodes).toEqual([...d.free]);
      expect(t.store.history).toEqual([
        expect.objectContaining({ code: 'gold-coast', version: 1, change: 'created' }) as unknown,
      ]);
      expect(t.locks).toEqual(['exclusive']);
      expect(t.spent).toEqual(['sellers.service-area.save']);
      expect(t.audits).toEqual([
        expect.objectContaining({
          action: 'sellers.service-area.created',
          targetId: areaTargetId(marketOf(code), 'gold-coast'),
          after: {
            version: 1,
            postcodeEntries: 1,
            postcodeCount: d.freeCount,
            outline: true,
            fleetCount: 0,
            sellersMoved: 0,
            stepUpVerifiedAt: VERIFIED,
          },
        }),
      ]);
    });

    it('refuses a code any area has, archived ones too, and spends no code', async () => {
      const t = setUp();
      t.store.put(marketOf(code), { code: 'old', archived: true });
      const result = await t.create.execute(contextOf(t, code), {
        body: { code: 'old', name: 'Old', region: null, postcodes: [...d.free] },
      });
      expect(result).toEqual(err({ code: 'service-area.code-taken' }));
      expect(t.spent).toEqual([]);
    });

    it('refuses entries against the pattern, outside the region or held by another area', async () => {
      const t = setUp();
      withHarbour(t);
      const result = await t.create.execute(contextOf(t, code), {
        body: {
          code: 'new-area',
          name: 'New',
          region: d.region,
          postcodes: [d.badPattern, d.outside, d.taken, 'x-y'],
        },
      });
      expect(result).toEqual(
        err({
          code: 'service-area.postcodes-refused',
          problems: [
            { entry: d.badPattern, code: 'pattern' },
            { entry: d.outside, code: 'region' },
            { entry: d.taken, code: 'taken', area: 'harbour' },
            { entry: 'x-y', code: 'invalid' },
          ],
        }),
      );
      expect(t.built).toEqual([]);
      expect(t.store.area(marketOf(code), 'new-area')).toBeUndefined();
      expect(t.spent).toEqual([]);
    });

    it('closes the body and checks code, name, region and the list', async () => {
      const t = setUp();
      const result = await t.create.execute(contextOf(t, code), {
        body: { code: 'Bad Code', name: '', region: 'XX', postcodes: [], extra: 1 },
      });
      expect(result).toEqual(
        err({
          code: 'validation.failed',
          fields: [
            { path: 'extra', code: 'unknown-field' },
            { path: 'name', code: 'required' },
            { path: 'region', code: 'value' },
            { path: 'postcodes', code: 'required' },
            { path: 'code', code: 'format' },
          ],
        }),
      );
    });

    it('stores no outline when the file has none of the postcodes, and refuses an oversized one', async () => {
      const t = setUp();
      t.setOutline({
        boundary: { type: 'MultiPolygon', coordinates: [] },
        source: { name: 'n', licence: 'l', attribution: 'a' },
        postalAreas: 0,
        points: 0,
      });
      await t.create.execute(contextOf(t, code), {
        body: { code: 'empty', name: 'E', region: null, postcodes: [...d.free] },
      });
      expect(t.store.outlines.has(`${code}:empty`)).toBe(false);
      t.setOutline({
        boundary: { type: 'MultiPolygon', coordinates: [] },
        source: { name: 'n', licence: 'l', attribution: 'a' },
        postalAreas: 9,
        points: 20_001,
      });
      const big = await t.create.execute(contextOf(t, code), {
        body: { code: 'big', name: 'B', region: null, postcodes: [...d.held] },
      });
      expect(big).toEqual(
        err({ code: 'service-area.outline-too-large', points: 20_001, postalAreas: 9 }),
      );
    });

    it('commits nothing when the two-step code is refused', async () => {
      const t = setUp();
      t.refuse({ code: 'second-factor.required', actionKey: 'sellers.service-area.save' });
      const result = await t.create.execute(contextOf(t, code), {
        body: { code: 'new-area', name: 'New', region: null, postcodes: [...d.free] },
      });
      expect(result).toEqual(
        err({ code: 'second-factor.required', actionKey: 'sellers.service-area.save' }),
      );
      expect(t.store.area(marketOf(code), 'new-area')).toBeUndefined();
      expect(t.audits).toEqual([]);
    });

    it('is refused without the manage key and in an acting-as session', async () => {
      const t = setUp();
      const body = { code: 'n', name: 'N', region: null, postcodes: [...d.free] };
      expect(await t.create.execute(contextOf(t, code, true), { body })).toEqual(
        err({ code: 'access.denied' }),
      );
      t.notManager();
      expect(await t.create.execute(contextOf(t, code), { body })).toEqual(
        err({ code: 'access.denied' }),
      );
    });
  });

  describe('edit', () => {
    it('grows the postcodes, changes region and name: one postcodes row with the changed fields', async () => {
      const t = setUp();
      withHarbour(t);
      t.counts.set('harbour', 4);
      const next = [...d.held, ...d.free];
      const result = await t.edit.execute(contextOf(t, code), {
        code: 'harbour',
        body: { expectedVersion: 3, name: 'Harbour City', region: d.region, postcodes: next },
      });
      expect(result).toEqual(ok({ code: 'harbour', version: 4, changed: true }));
      expect(t.store.area(marketOf(code), 'harbour')).toEqual(
        expect.objectContaining({
          names: { en: 'Harbour City', fr: 'Port' },
          postcodes: next,
          version: 4,
        }) as unknown,
      );
      expect(t.store.history).toEqual([
        expect.objectContaining({
          change: 'postcodes',
          before: { name: 'Harbour', postcodes: [...d.held] },
          after: { name: 'Harbour City', postcodes: next, outline: true },
        }) as unknown,
      ]);
      expect(t.audits).toEqual([
        expect.objectContaining({
          action: 'sellers.service-area.edited',
          before: { version: 3 },
          after: {
            version: 4,
            name: true,
            region: false,
            postcodes: true,
            postcodeEntries: 2,
            outline: true,
            fleets: false,
            fleetCount: 0,
            sellersMoved: 0,
            stepUpVerifiedAt: VERIFIED,
          },
        }) as unknown,
      ]);
    });

    it('records a region change alone as a region row and rebuilds no outline', async () => {
      const t = setUp();
      t.store.put(marketOf(code), { code: 'harbour', region: null, postcodes: [...d.held] });
      const result = await t.edit.execute(contextOf(t, code), {
        code: 'harbour',
        body: { expectedVersion: 1, name: 'harbour', region: d.region, postcodes: [...d.held] },
      });
      expect(result).toEqual(ok({ code: 'harbour', version: 2, changed: true }));
      expect(t.store.history[0]).toEqual(
        expect.objectContaining({
          change: 'region',
          before: { region: null },
          after: { region: d.region },
        }) as unknown,
      );
      expect(t.store.outlines.size).toBe(0);
    });

    it('changes nothing and spends no code when nothing differs', async () => {
      const t = setUp();
      withHarbour(t);
      const result = await t.edit.execute(contextOf(t, code), {
        code: 'harbour',
        body: { expectedVersion: 3, name: 'Harbour', region: d.region, postcodes: [...d.held] },
      });
      expect(result).toEqual(ok({ code: 'harbour', version: 3, changed: false }));
      expect(t.spent).toEqual([]);
      expect(t.store.history).toEqual([]);
    });

    it('moves the sellers a shrink drops out, with a reason, one audit row each (ADR-0060 decision 7)', async () => {
      const t = setUp();
      withHarbour(t);
      const market = marketOf(code);
      const [kept] = d.held[0].split('-');
      const dropped = d.taken === kept ? d.held[0].split('-')[1]! : kept!;
      t.stamps.put(market, {
        sellerId: 's-1',
        operatingPostcode: d.taken,
        serviceAreaCode: 'harbour',
        storeName: 'Stays',
      });
      t.stamps.put(market, {
        sellerId: 's-2',
        operatingPostcode: dropped,
        serviceAreaCode: 'harbour',
        storeName: 'Leaves',
      });
      t.stamps.put(market, {
        sellerId: 's-3',
        operatingPostcode: null,
        serviceAreaCode: 'harbour',
        storeName: 'Unknown',
      });
      const body = { expectedVersion: 3, name: 'Harbour', region: d.region, postcodes: [d.taken] };

      const check = await t.check.execute(contextOf(t, code), {
        body: { code: 'harbour', name: body.name, region: body.region, postcodes: body.postcodes },
      });
      expect(check.ok && check.value.sellers).toEqual({
        moveCount: 1,
        moves: [{ sellerId: 's-2', storeName: 'Leaves', direction: 'out', otherArea: null }],
        unplacedCount: 1,
        unplaced: [{ sellerId: 's-3', storeName: 'Unknown' }],
      });
      expect(check.ok && check.value.movesSellers).toBe(true);

      const noReason = await t.edit.execute(contextOf(t, code), { code: 'harbour', body });
      expect(noReason).toEqual(err({ code: 'service-area.reason-required', moveCount: 1 }));
      expect(t.spent).toEqual([]);
      expect(t.stamps.restamped).toEqual([]);

      const saved = await t.edit.execute(contextOf(t, code), {
        code: 'harbour',
        body: { ...body, note: 'Suburb handed to the new hub' },
      });
      expect(saved).toEqual(ok({ code: 'harbour', version: 4, changed: true }));
      expect(t.stamps.restamped).toEqual([[{ sellerId: 's-2', from: 'harbour', to: null }]]);
      expect(t.stamps.codeOf(market, 's-1')).toBe('harbour');
      expect(t.stamps.codeOf(market, 's-2')).toBeNull();
      expect(t.stamps.codeOf(market, 's-3')).toBe('harbour');
      expect(t.store.history.at(-1)).toEqual(
        expect.objectContaining({ after: expect.objectContaining({ sellersMoved: 1 }) as unknown }),
      );
      expect(t.audits.map((entry) => [entry.action, entry.targetId, entry.after])).toEqual([
        ['sellers.seller.service-area-moved', 's-2', { direction: 'out', areaVersion: 4 }],
        [
          'sellers.service-area.edited',
          expect.any(String),
          expect.objectContaining({ sellersMoved: 1 }),
        ],
      ]);
    });

    it('moves sellers into a grown area, and never moves sellers for a region change alone', async () => {
      const t = setUp();
      withHarbour(t);
      const market = marketOf(code);
      const [first] = d.free[0].split('-');
      t.stamps.put(market, {
        sellerId: 's-in',
        operatingPostcode: first!,
        serviceAreaCode: null,
        storeName: null,
      });
      t.stamps.put(market, {
        sellerId: 's-elsewhere',
        operatingPostcode: d.outside,
        serviceAreaCode: null,
        storeName: null,
      });

      const regionOnly = await t.edit.execute(contextOf(t, code), {
        code: 'harbour',
        body: { expectedVersion: 3, name: 'Harbour', region: null, postcodes: [...d.held] },
      });
      expect(regionOnly).toEqual(ok({ code: 'harbour', version: 4, changed: true }));
      expect(t.stamps.restamped).toEqual([]);

      const grown = await t.edit.execute(contextOf(t, code), {
        code: 'harbour',
        body: {
          expectedVersion: 4,
          name: 'Harbour',
          region: null,
          postcodes: [...d.held, ...d.free],
          note: 'New suburbs',
        },
      });
      expect(grown).toEqual(ok({ code: 'harbour', version: 5, changed: true }));
      expect(t.stamps.restamped).toEqual([[{ sellerId: 's-in', from: null, to: 'harbour' }]]);
      expect(t.stamps.codeOf(market, 's-elsewhere')).toBeNull();
    });

    it('may not take a postcode of another area, but may keep its own', async () => {
      const t = setUp();
      withHarbour(t);
      t.store.put(marketOf(code), { code: 'other', postcodes: [...d.free] });
      const result = await t.edit.execute(contextOf(t, code), {
        code: 'harbour',
        body: { expectedVersion: 3, name: 'Harbour', region: d.region, postcodes: [...d.more] },
      });
      expect(result).toEqual(
        err({
          code: 'service-area.postcodes-refused',
          problems: [{ entry: d.more[0], code: 'taken', area: 'other' }],
        }),
      );
    });

    it('answers stale for another version and not-found for an archived or unknown area', async () => {
      const t = setUp();
      withHarbour(t);
      t.store.put(marketOf(code), { code: 'old', archived: true });
      const body = { expectedVersion: 2, name: 'H', region: d.region, postcodes: [...d.held] };
      expect(await t.edit.execute(contextOf(t, code), { code: 'harbour', body })).toEqual(
        err({ code: 'conflict.stale' }),
      );
      expect(await t.edit.execute(contextOf(t, code), { code: 'old', body })).toEqual(
        err({ code: 'service-area.not-found' }),
      );
      expect(await t.edit.execute(contextOf(t, code), { code: 'NOPE', body })).toEqual(
        err({ code: 'service-area.not-found' }),
      );
    });
  });

  describe('archive', () => {
    it('turns both switches off, frees the postcodes and keeps the code', async () => {
      const t = setUp();
      t.store.put(marketOf(code), {
        code: 'harbour',
        postcodes: [...d.held],
        deliveryEnabled: true,
        version: 2,
      });
      const result = await t.archive.execute(contextOf(t, code), {
        code: 'harbour',
        body: { expectedVersion: 2, note: ' merged into Bay ' },
      });
      expect(result).toEqual(ok({ code: 'harbour', version: 3, changed: true }));
      expect(t.store.area(marketOf(code), 'harbour')).toEqual(
        expect.objectContaining({
          archived: true,
          deliveryEnabled: false,
          postcodes: [],
        }) as unknown,
      );
      expect(t.store.history[0]).toEqual(
        expect.objectContaining({ change: 'archived', note: 'merged into Bay' }) as unknown,
      );
      expect(t.audits).toEqual([
        expect.objectContaining({
          action: 'sellers.service-area.archived',
          before: { version: 2, sellerOnboarding: false, delivery: true, postcodeEntries: 1 },
          after: { version: 3, sellersMoved: 0, stepUpVerifiedAt: VERIFIED },
        }) as unknown,
      ]);
      // The freed postcodes may now be used by a new area; the code may not.
      expect(
        await t.create.execute(contextOf(t, code), {
          body: { code: 'bay', name: 'Bay', region: null, postcodes: [...d.held] },
        }),
      ).toEqual(ok({ code: 'bay', version: 1, changed: true }));
      expect(
        await t.create.execute(contextOf(t, code), {
          body: { code: 'harbour', name: 'H', region: null, postcodes: [...d.free] },
        }),
      ).toEqual(err({ code: 'service-area.code-taken' }));
    });

    it('lists, then moves the sellers of an archived area to no area, with a reason; refuses other keys', async () => {
      const t = setUp();
      withHarbour(t);
      const market = marketOf(code);
      t.stamps.put(market, {
        sellerId: 's-1',
        operatingPostcode: d.taken,
        serviceAreaCode: 'harbour',
        storeName: 'One',
      });
      t.stamps.put(market, {
        sellerId: 's-2',
        operatingPostcode: null,
        serviceAreaCode: 'harbour',
        storeName: null,
      });

      expect(await t.archiveCheck.execute(contextOf(t, code), { code: 'harbour' })).toEqual(
        ok({
          code: 'harbour',
          version: 3,
          sellers: {
            moveCount: 1,
            moves: [{ sellerId: 's-1', storeName: 'One', direction: 'out', otherArea: null }],
            unplacedCount: 1,
            unplaced: [{ sellerId: 's-2', storeName: null }],
          },
        }),
      );
      expect(await t.archiveCheck.execute(contextOf(t, code), { code: 'nowhere' })).toEqual(
        err({ code: 'service-area.not-found' }),
      );
      expect(
        await t.archive.execute(contextOf(t, code), {
          code: 'harbour',
          body: { expectedVersion: 3 },
        }),
      ).toEqual(err({ code: 'service-area.reason-required', moveCount: 1 }));
      expect(
        await t.archive.execute(contextOf(t, code), {
          code: 'harbour',
          body: { expectedVersion: 3, on: false },
        }),
      ).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'on', code: 'unknown-field' }] }),
      );
      expect(
        await t.archive.execute(contextOf(t, code), {
          code: 'harbour',
          body: { expectedVersion: 3, note: 'Closing the harbour hub' },
        }),
      ).toEqual(ok({ code: 'harbour', version: 4, changed: true }));
      expect(t.stamps.codeOf(market, 's-1')).toBeNull();
      expect(t.stamps.codeOf(market, 's-2')).toBe('harbour');
      expect(t.audits.map((entry) => entry.action)).toEqual([
        'sellers.seller.service-area-moved',
        'sellers.service-area.archived',
      ]);
    });
  });

  describe('check and read', () => {
    it('answers problems, counts, a shrink that moves sellers and the outline, writing nothing', async () => {
      const t = setUp();
      withHarbour(t);
      t.counts.set('harbour', 5);
      const result = await t.check.execute(contextOf(t, code), {
        body: { code: 'harbour', name: 'H', region: d.region, postcodes: [d.taken, d.outside] },
      });
      expect(result).toEqual(
        ok({
          entries: [d.taken],
          postcodeCount: 1,
          problems: [{ entry: d.outside, code: 'region' }],
          sellerCount: 5,
          shrinks: true,
          movesSellers: false,
          sellers: { moveCount: 0, moves: [], unplacedCount: 0, unplaced: [] },
          outline: expect.objectContaining({ postalAreas: 3, tooLarge: false }) as unknown,
        }),
      );
      expect(t.built).toEqual([[d.taken]]);
      expect(t.units).toEqual(['read']);
      expect(t.store.history).toEqual([]);
    });

    it('checks a new area against every area and reads one area for the form', async () => {
      const t = setUp();
      withHarbour(t);
      const check = await t.check.execute(contextOf(t, code), {
        body: { name: 'N', region: null, postcodes: [d.taken] },
      });
      expect(check).toEqual(
        ok(
          expect.objectContaining({
            entries: [],
            problems: [{ entry: d.taken, code: 'taken', area: 'harbour' }],
            outline: null,
          }) as unknown,
        ),
      );
      t.counts.set('harbour', 7);
      const read = await t.read.execute(contextOf(t, code), { code: 'harbour' });
      expect(read).toEqual(
        ok({
          code: 'harbour',
          name: 'Harbour',
          region: d.region,
          postcodes: [...d.held],
          version: 3,
          sellerCount: 7,
          regions: expect.arrayContaining([d.region, d.otherRegion]) as unknown[],
          fleets: [],
          fleetOptions: expect.any(Array) as unknown[],
        }),
      );
    });
  });
});

describe('the bundled AU file', () => {
  it('builds the outline the AU check previews', async () => {
    const t = setUp();
    const check = new ServiceAreaCheck(
      createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) }),
      {
        unitOfWork: {
          run: ((_m: unknown, work: () => Promise<unknown>) => work()) as UnitOfWork['run'],
          runOnce: noRunOnce,
        },
        serviceAreaStore: t.store,
        sellerCounts: { countsOf: () => Promise.resolve(new Map()) },
        areaStamps: new InMemorySellerAreaStamps(),
        serviceAreaRules: new MarketConfigServiceAreaRules(
          markets,
          new LiveCourierSwitches(markets),
        ),
        serviceAreaOutlines: new PostalAreaOutlines(TEST_POSTAL_AREA_DIRS),
      },
    );
    const result = await check.execute(contextOf(t, 'AU'), {
      body: { name: 'Gold Coast', region: 'QLD', postcodes: ['4208-4230'] },
    });
    expect(result.ok && result.value.outline).toEqual(
      expect.objectContaining({
        tooLarge: false,
        postalAreas: expect.any(Number) as number,
      }) as unknown,
    );
    expect(result.ok && result.value.outline!.postalAreas).toBeGreaterThan(5);
  });
});
