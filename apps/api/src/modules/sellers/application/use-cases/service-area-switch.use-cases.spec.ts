import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { noRunOnce } from '../../../../../test/support/fake-run-once';
import { InMemoryServiceAreaStore } from '../../../../../test/support/in-memory-service-area-store';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { ChangeActorSource } from '../../../../platform/audit/change-trail';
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
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { areaTargetId } from '../../../../platform/market-config/area-target-id';
import type { AreaWaitingStore } from '../ports/area-waiting';
import { ServiceAreaHistory } from './service-area-history.use-case';
import { ServiceAreaManageProbe } from './service-area-manage-probe.use-case';
import { ServiceAreaSwitchUseCase } from './service-area-switch.use-case';
import { postcodeCountOf, ServiceAreaSwitchesView } from './service-area-switches-view.use-case';

// The switches and History of the admin Service areas page (ADR-0060 phase 2) in memory, on both
// Market fixtures. The PostgreSQL store is test/db/service-area-store.db-spec.ts; HTTP and the
// step-up guard are test/service-area-switches.e2e.spec.ts.

const START = Temporal.Instant.from('2026-12-19T06:00:00Z');
const VERIFIED = Temporal.Instant.from('2026-12-19T05:59:00Z');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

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
  let held = true;
  let manager = true;
  const authorisation: AuthorisationCheck = {
    check: (_context, declaration) => {
      const keys: readonly string[] =
        declaration.rule.kind === 'permissions' ? declaration.rule.allOf : [];
      const allowed = held && (manager || !keys.includes('sellers.service-area.manage'));
      return Promise.resolve(
        allowed ? { allowed: true } : { allowed: false, denial: { code: 'access.denied' } },
      );
    },
  };
  const gate = createUseCaseGate(markets, authorisation);
  /** People on the waiting list by postcode; the postcodes of `harbour` begin with 4. */
  const waiting = new Map<string, number>();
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
  let namesFail = false;
  const actors: ChangeActorSource = {
    labelsOf: (_context, accountIds) => {
      if (namesFail) return Promise.reject(new Error('identity down'));
      return Promise.resolve(
        new Map(accountIds.map((id) => [id, { kind: 'member' as const, displayName: 'Sara K.' }])),
      );
    },
  };
  const counts = new Map<string, Map<string, number>>();
  return {
    waiting,
    ids,
    clock,
    store,
    audits,
    units,
    locks,
    spent,
    counts,
    refuse: (value: StepUpRefusal) => void (refusal = value),
    withhold: () => void (held = false),
    notManager: () => void (manager = false),
    namesFail: () => void (namesFail = true),
    change: new ServiceAreaSwitchUseCase(gate, {
      unitOfWork,
      serviceAreaStore: store,
      serviceAreaLock: {
        lock: (_market, mode) => {
          locks.push(mode);
          return Promise.resolve();
        },
      },
      audit,
      stepUp,
      ids,
      clock,
    }),
    view: new ServiceAreaSwitchesView(gate, {
      unitOfWork,
      serviceAreaStore: store,
      sellerCounts: {
        countsOf: (market: MarketContext) =>
          Promise.resolve(counts.get(market.marketId) ?? new Map()),
      },
      areas: {
        areaFor: () => Promise.reject(new Error('not used here')),
        lookup: () =>
          Promise.resolve((postcode) =>
            postcode.startsWith('4') ? { code: 'harbour', sellerOnboardingEnabled: false } : null,
          ),
      },
      waiting: { waitingByPostcode: () => Promise.resolve(new Map(waiting)) } as Pick<
        AreaWaitingStore,
        'waitingByPostcode'
      > as AreaWaitingStore,
      manageProbe: new ServiceAreaManageProbe(gate),
      serviceAreaRules: {
        rulesOf: () => ({ postcodePattern: null, regions: new Map([['R1', []]]), fleets: [] }),
      },
    }),
    history: new ServiceAreaHistory(gate, { unitOfWork, serviceAreaStore: store, actors }),
  };
}
type Setup = ReturnType<typeof setUp>;

const contextOf = (
  t: Setup,
  code: string,
  population: 'admin' | 'seller' = 'admin',
  actingAs = false,
): CallContext => {
  const market = testMarketContext(code, 'default');
  const actor = testAuthenticatedActor(market, {
    population,
    accountId: t.ids.next<'Account'>(),
    sessionId: t.ids.next<'Session'>(),
    sellerId: population === 'seller' ? t.ids.next<'Seller'>() : null,
  });
  const context = testCallContext(market, actor);
  return actingAs
    ? ({
        ...context,
        actor: { ...context.actor, actingAs: { adminAccountId: t.ids.next<'Account'>() } },
      } as unknown as CallContext)
    : context;
};

const marketOf = (code: string) => testMarketContext(code, 'default');

beforeAll(() => {
  jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});

afterAll(() => {
  jest.restoreAllMocks();
});

describe('postcodeCountOf', () => {
  it('counts every number of a range and each exact postcode', () => {
    expect(postcodeCountOf(['4000-4179', '4205-4207', '4300-4306', '4500-4521'])).toBe(212);
    expect(postcodeCountOf(['4205', 'SW1A1AA'])).toBe(2);
    expect(postcodeCountOf([])).toBe(0);
  });
});

describe.each(TEST_MARKET_IDS)('service area switches (%s)', (code) => {
  it('switches delivery on with a fresh code: history, audit, new version, exclusive lock', async () => {
    const t = setUp();
    t.store.put(marketOf(code), { code: 'harbour', postcodes: ['4000-4010'] });
    const context = contextOf(t, code);

    const result = await t.change.execute(context, {
      code: 'harbour',
      body: { switch: 'delivery', on: true, expectedVersion: 1 },
    });

    expect(result).toEqual(
      ok({
        code: 'harbour',
        sellerOnboardingEnabled: false,
        deliveryEnabled: true,
        version: 2,
        changed: true,
      }),
    );
    expect(t.locks).toEqual(['exclusive']);
    expect(t.units).toEqual(['write']);
    expect(t.spent).toEqual(['sellers.service-area.switch']);
    expect(t.store.area(marketOf(code), 'harbour')).toMatchObject({
      deliveryEnabled: true,
      sellerOnboardingEnabled: false,
      version: 2,
    });
    expect(t.store.history).toEqual([
      expect.objectContaining({
        marketId: code,
        code: 'harbour',
        version: 2,
        change: 'switched',
        before: { switch: 'delivery', on: false },
        after: { switch: 'delivery', on: true },
        changedBy: context.actor.kind === 'authenticated' ? context.actor.accountId : null,
      }),
    ]);
    expect(t.audits).toHaveLength(1);
    expect(t.audits[0]).toMatchObject({
      action: 'sellers.service-area.switched',
      targetType: 'sellers.service-area',
      targetId: areaTargetId(marketOf(code), 'harbour'),
      before: { on: false },
      after: { switch: 'delivery', on: true, version: 2, stepUpVerifiedAt: VERIFIED },
    });
  });

  it('switches seller sign-up off, leaving delivery as it was', async () => {
    const t = setUp();
    t.store.put(marketOf(code), {
      code: 'harbour',
      sellerOnboardingEnabled: true,
      deliveryEnabled: true,
      version: 4,
    });
    const result = await t.change.execute(contextOf(t, code), {
      code: 'harbour',
      body: { switch: 'sellerOnboarding', on: false, expectedVersion: 4 },
    });
    expect(result).toEqual(
      ok({
        code: 'harbour',
        sellerOnboardingEnabled: false,
        deliveryEnabled: true,
        version: 5,
        changed: true,
      }),
    );
  });

  it('changes nothing for a value already held: no code spent, no history, no audit', async () => {
    const t = setUp();
    t.store.put(marketOf(code), { code: 'harbour', deliveryEnabled: true });
    const result = await t.change.execute(contextOf(t, code), {
      code: 'harbour',
      body: { switch: 'delivery', on: true, expectedVersion: 1 },
    });
    expect(result).toEqual(ok(expect.objectContaining({ changed: false, version: 1 })));
    expect(t.spent).toEqual([]);
    expect(t.store.history).toEqual([]);
    expect(t.audits).toEqual([]);
  });

  it('refuses a stale version and writes nothing', async () => {
    const t = setUp();
    t.store.put(marketOf(code), { code: 'harbour', version: 3 });
    const result = await t.change.execute(contextOf(t, code), {
      code: 'harbour',
      body: { switch: 'delivery', on: true, expectedVersion: 2 },
    });
    expect(result).toEqual(err({ code: 'conflict.stale' }));
    expect(t.spent).toEqual([]);
    expect(t.store.history).toEqual([]);
  });

  it('commits nothing when the code is refused', async () => {
    const t = setUp();
    t.store.put(marketOf(code), { code: 'harbour' });
    t.refuse({ code: 'second-factor.required', actionKey: 'sellers.service-area.switch' });
    const result = await t.change.execute(contextOf(t, code), {
      code: 'harbour',
      body: { switch: 'delivery', on: true, expectedVersion: 1 },
    });
    expect(result).toEqual(
      err({ code: 'second-factor.required', actionKey: 'sellers.service-area.switch' }),
    );
    expect(t.store.area(marketOf(code), 'harbour')?.deliveryEnabled).toBe(false);
    expect(t.store.history).toEqual([]);
    expect(t.audits).toEqual([]);
  });

  it('answers not found for an unknown, archived or malformed code and another Market', async () => {
    const t = setUp();
    t.store.put(marketOf(code), { code: 'old', archived: true });
    const other = TEST_MARKET_IDS.find((id) => id !== code)!;
    t.store.put(marketOf(other), { code: 'harbour' });
    for (const area of ['missing', 'old', 'Harbour', '', 'harbour']) {
      const result = await t.change.execute(contextOf(t, code), {
        code: area,
        body: { switch: 'delivery', on: true, expectedVersion: 1 },
      });
      expect(result).toEqual(err({ code: 'service-area.not-found' }));
    }
    expect(t.store.area(marketOf(other), 'harbour')?.deliveryEnabled).toBe(false);
  });

  it('checks the closed body', async () => {
    const t = setUp();
    t.store.put(marketOf(code), { code: 'harbour' });
    const result = await t.change.execute(contextOf(t, code), {
      code: 'harbour',
      body: { switch: 'pickup', on: 'yes', expectedVersion: 0, extra: 1 },
    });
    expect(result).toEqual(
      err({
        code: 'validation.failed',
        fields: [
          { path: 'extra', code: 'unknown-field' },
          { path: 'switch', code: 'value' },
          { path: 'on', code: 'type' },
          { path: 'expectedVersion', code: 'type' },
        ],
      }),
    );
    expect(await t.change.execute(contextOf(t, code), { code: 'harbour', body: [] })).toEqual(
      err({ code: 'validation.failed', fields: [{ path: '', code: 'type' }] }),
    );
  });

  it('refuses a seller, an acting-as session and an admin without the manage key', async () => {
    const t = setUp();
    t.store.put(marketOf(code), { code: 'harbour' });
    const input = {
      code: 'harbour',
      body: { switch: 'delivery', on: true, expectedVersion: 1 },
    };
    expect(await t.change.execute(contextOf(t, code, 'seller'), input)).toEqual(
      err({ code: 'access.denied' }),
    );
    expect(await t.change.execute(contextOf(t, code, 'admin', true), input)).toEqual(
      err({ code: 'access.denied' }),
    );
    t.notManager();
    expect(await t.change.execute(contextOf(t, code), input)).toEqual(
      err({ code: 'access.denied' }),
    );
    expect(t.locks).toEqual([]);
    expect(t.store.history).toEqual([]);
  });

  it('lists the areas that are not archived with counts and the manage flag', async () => {
    const t = setUp();
    t.store.put(marketOf(code), {
      code: 'harbour',
      region: 'R1',
      deliveryEnabled: true,
      version: 3,
      postcodes: ['4000-4179', '4205'],
    });
    t.store.put(marketOf(code), { code: 'old', archived: true });
    t.counts.set(code, new Map([['harbour', 12]]));
    for (const [postcode, count] of [
      ...([
        ['4000', 3],
        ['4205', 2],
        ['7000', 1],
        ['6000', 5],
      ] as const),
      ...Array.from({ length: 10 }, (_, i) => [`80${i + 10}`, 1] as const),
    ])
      t.waiting.set(postcode, count);
    const result = await t.view.execute(contextOf(t, code), undefined);
    expect(result).toEqual(
      ok({
        canManage: true,
        regions: ['R1'],
        fleets: [],
        areas: [
          {
            code: 'harbour',
            region: 'R1',
            sellerOnboardingEnabled: false,
            deliveryEnabled: true,
            version: 3,
            postcodes: ['4000-4179', '4205'],
            postcodeCount: 181,
            sellerCount: 12,
            waitingCount: 5,
          },
        ],
        // The ten postcodes most people wait in, then by postcode; all of them are counted.
        waitingOutside: {
          count: 16,
          postcodes: [
            { postcode: '6000', count: 5 },
            { postcode: '7000', count: 1 },
            ...Array.from({ length: 8 }, (_, i) => ({ postcode: `80${i + 10}`, count: 1 })),
          ],
        },
      }),
    );
    expect(t.units).toEqual(['read']);
    t.notManager();
    expect(await t.view.execute(contextOf(t, code), undefined)).toEqual(
      ok(expect.objectContaining({ canManage: false })),
    );
  });

  it('answers unavailable, never an empty list, when the store cannot be read', async () => {
    const t = setUp();
    t.store.failReads = true;
    expect(await t.view.execute(contextOf(t, code), undefined)).toEqual(
      err({ code: 'access.unavailable' }),
    );
    expect(await t.history.execute(contextOf(t, code), {})).toEqual(
      err({ code: 'access.unavailable' }),
    );
  });

  it('shows the history newest first with names, of one area or all', async () => {
    const t = setUp();
    t.store.put(marketOf(code), { code: 'harbour' });
    t.store.put(marketOf(code), { code: 'north' });
    const admin = contextOf(t, code);
    await t.change.execute(admin, {
      code: 'harbour',
      body: { switch: 'delivery', on: true, expectedVersion: 1 },
    });
    t.clock.advance(Temporal.Duration.from({ minutes: 1 }));
    await t.change.execute(admin, {
      code: 'north',
      body: { switch: 'sellerOnboarding', on: true, expectedVersion: 1 },
    });

    const all = await t.history.execute(contextOf(t, code), {});
    expect(all.ok && all.value.map((row) => [row.code, row.version, row.changedBy])).toEqual([
      ['north', 2, 'Sara K.'],
      ['harbour', 2, 'Sara K.'],
    ]);
    const one = await t.history.execute(contextOf(t, code), { area: 'harbour' });
    expect(one).toEqual(
      ok([
        {
          code: 'harbour',
          version: 2,
          change: 'switched',
          before: { switch: 'delivery', on: false },
          after: { switch: 'delivery', on: true },
          changedAt: START,
          changedBy: 'Sara K.',
          bySystem: false,
          note: null,
        },
      ]),
    );
    expect(await t.history.execute(contextOf(t, code), { area: 'Bad Code' })).toEqual(
      err({ code: 'validation.failed', fields: [{ path: 'area', code: 'value' }] }),
    );
    t.namesFail();
    const unnamed = await t.history.execute(contextOf(t, code), { area: 'north' });
    expect(unnamed.ok && unnamed.value[0]?.changedBy).toBeNull();
  });

  it('refuses the reads to a seller and without the view key', async () => {
    const t = setUp();
    expect(await t.view.execute(contextOf(t, code, 'seller'), undefined)).toEqual(
      err({ code: 'access.denied' }),
    );
    t.withhold();
    expect(await t.history.execute(contextOf(t, code), {})).toEqual(err({ code: 'access.denied' }));
  });
});
