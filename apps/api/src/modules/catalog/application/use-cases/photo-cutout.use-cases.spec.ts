import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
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
import { setPhotoCutout } from '../photo-cutout/photo-cutout-switch';
import {
  DEFAULT_STUDIO_SETTINGS,
  type PhotoStudioRepository,
  type StudioSettings,
  type StudioSettingsRecord,
} from '../ports/photo-studio.repository';
import { SetPhotoCutout } from './set-photo-cutout.use-case';
import { ViewPhotoCutout } from './view-photo-cutout.use-case';

// The Market's photo cutout switch (photo studio phase 2c-1) in memory, on both Market fixtures.
// The PostgreSQL side is test/db/catalog-photo-cutout.db-spec.ts.

const START = Temporal.Instant.from('2026-12-10T03:00:00Z');
const VERIFIED = Temporal.Instant.from('2026-12-10T02:59:00Z');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

class InMemoryStudio implements PhotoStudioRepository {
  readonly versions: StudioSettingsRecord[] = [];
  runs: Temporal.Instant[] = [];
  /** A version another admin saved meanwhile (the next append of it is refused). */
  taken: number | null = null;

  currentSettings(): Promise<StudioSettings | null> {
    return Promise.resolve(this.versions.at(-1)?.settings ?? null);
  }
  currentSettingsRecord(): Promise<StudioSettingsRecord | null> {
    return Promise.resolve(this.versions.at(-1) ?? null);
  }
  appendSettings(
    _market: MarketContext,
    settings: StudioSettings,
    createdAt: Temporal.Instant,
    createdBy: Id<'Account'>,
  ): Promise<boolean> {
    if (settings.version === this.taken) return Promise.resolve(false);
    this.versions.push({ settings, createdAt, createdBy });
    return Promise.resolve(true);
  }
  cutoutRunsSince(_market: MarketContext, since: Temporal.Instant): Promise<number> {
    return Promise.resolve(
      this.runs.filter((at) => Temporal.Instant.compare(at, since) >= 0).length,
    );
  }
  addMaster(): Promise<void> {
    return Promise.reject(new Error('not used'));
  }
  enqueue(): Promise<boolean> {
    return Promise.reject(new Error('not used'));
  }
  sellerCutoutsInMonth(): Promise<number> {
    return Promise.reject(new Error('not used'));
  }
  cutoutCounted(): Promise<boolean> {
    return Promise.reject(new Error('not used'));
  }
  cutoutRequestsSince(): Promise<number> {
    return Promise.reject(new Error('not used'));
  }
  reprocessCandidates(): Promise<never> {
    return Promise.reject(new Error('not used'));
  }
  countReprocessCandidates(): Promise<never> {
    return Promise.reject(new Error('not used'));
  }
  enqueueMany(): Promise<number> {
    return Promise.reject(new Error('not used'));
  }
}

function setUp() {
  const clock = new FixedClock(START);
  const ids = new SequenceIdGenerator(clock);
  const studio = new InMemoryStudio();
  const audits: AuditEntry[] = [];
  const audit: AuditWriter = {
    record: (_context, entry) => {
      audits.push(entry);
      return Promise.resolve();
    },
  };
  const checked: unknown[] = [];
  const authorisation: AuthorisationCheck = {
    check: (...args: unknown[]) => {
      checked.push(args);
      return Promise.resolve({ allowed: true });
    },
  };
  const gate = createUseCaseGate(markets, authorisation);
  const unitOfWork: UnitOfWork = {
    run: ((_market: unknown, work: () => Promise<unknown>) => work()) as UnitOfWork['run'],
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
  const deps = { unitOfWork, photoStudio: studio, audit, stepUp, clock };
  return {
    ids,
    studio,
    audits,
    checked,
    spent,
    refuse: (value: StepUpRefusal | null) => void (refusal = value),
    deps,
    set: new SetPhotoCutout(gate, deps),
    view: new ViewPhotoCutout(gate, deps),
  };
}
type Setup = ReturnType<typeof setUp>;

const contextOf = (
  t: Setup,
  code: string,
  population: 'admin' | 'seller' | 'customer',
): CallContext => {
  const market = testMarketContext(code, 'default');
  const actor = testAuthenticatedActor(market, {
    population,
    accountId: t.ids.next<'Account'>(),
    sessionId: t.ids.next<'Session'>(),
    sellerId: population === 'seller' ? t.ids.next<'Seller'>() : null,
  });
  return testCallContext(market, actor);
};

describe.each(TEST_MARKET_IDS)('photo cutout switch (photo studio 2c-1) in %s', (code) => {
  let t: Setup;
  let admin: CallContext;
  beforeEach(() => {
    t = setUp();
    admin = contextOf(t, code, 'admin');
  });

  it('reads the defaults (off, cap 100, studio off) before any version is saved', async () => {
    const read = await t.view.execute(admin, {});
    expect(read).toEqual(
      ok({
        mode: 'off',
        dailyCap: 100,
        version: 0,
        studioOn: false,
        runsLast24h: 0,
        changedAt: null,
      }),
    );
  });

  it('switching on spends a fresh two-step code, saves the next version and audits it', async () => {
    const result = await t.set.execute(admin, {
      body: { mode: 'local-cpu', dailyCap: 40, expectedVersion: 0 },
    });
    expect(result).toEqual(
      ok({
        mode: 'local-cpu',
        dailyCap: 40,
        version: 1,
        studioOn: false,
        runsLast24h: 0,
        changedAt: START,
        changed: true,
      }),
    );
    expect(t.spent).toEqual(['catalog.photo-cutout.change']);
    // The other settings come from the defaults; only the cutout fields change.
    expect(t.studio.versions[0]?.settings).toEqual({
      ...DEFAULT_STUDIO_SETTINGS,
      version: 1,
      cutoutMode: 'local-cpu',
      cutoutDailyCap: 40,
    });
    expect(t.audits).toHaveLength(1);
    expect(t.audits[0]).toMatchObject({
      action: 'catalog.photo-studio.cutout-changed',
      targetType: 'catalog.photo-studio',
      targetId: 'market',
      before: { version: 0, mode: 'off', dailyCap: 100 },
      after: { version: 1, mode: 'local-cpu', dailyCap: 40, stepUpVerifiedAt: VERIFIED },
    });
  });

  it('copies the other settings of the current version', async () => {
    const current: StudioSettings = {
      ...DEFAULT_STUDIO_SETTINGS,
      version: 7,
      enabled: true,
      backgroundHex: '#FAFAFA',
      fillPercent: 80,
    };
    t.studio.versions.push({ settings: current, createdAt: START, createdBy: null });
    await t.set.execute(admin, { body: { mode: 'local-cpu', dailyCap: 100, expectedVersion: 7 } });
    expect(t.studio.versions.at(-1)?.settings).toEqual({
      ...current,
      version: 8,
      cutoutMode: 'local-cpu',
    });
  });

  it('without a fresh code nothing is written', async () => {
    t.refuse({ code: 'second-factor.required', actionKey: 'catalog.photo-cutout.change' });
    const result = await t.set.execute(admin, {
      body: { mode: 'local-cpu', dailyCap: 100, expectedVersion: 0 },
    });
    expect(result).toEqual(
      err({ code: 'second-factor.required', actionKey: 'catalog.photo-cutout.change' }),
    );
    expect(t.studio.versions).toEqual([]);
    expect(t.audits).toEqual([]);
  });

  it('switching off alone needs no code; changing the cap needs one, also while off', async () => {
    await t.set.execute(admin, { body: { mode: 'local-cpu', dailyCap: 50, expectedVersion: 0 } });
    t.refuse({ code: 'second-factor.required', actionKey: 'catalog.photo-cutout.change' });

    const off = await t.set.execute(admin, {
      body: { mode: 'off', dailyCap: 50, expectedVersion: 1 },
    });
    expect(off).toMatchObject({ ok: true, value: { mode: 'off', version: 2, changed: true } });
    expect(t.audits.at(-1)).toMatchObject({
      before: { version: 1, mode: 'local-cpu', dailyCap: 50 },
      after: { version: 2, mode: 'off', dailyCap: 50, stepUpVerifiedAt: null },
    });

    // Off with a new cap is more than switching off: it needs the code.
    await t.set.execute(admin, { body: { mode: 'local-cpu', dailyCap: 50, expectedVersion: 2 } });
    const offAndCap = await t.set.execute(admin, {
      body: { mode: 'off', dailyCap: 60, expectedVersion: 2 },
    });
    expect(offAndCap).toEqual(
      err({ code: 'second-factor.required', actionKey: 'catalog.photo-cutout.change' }),
    );
    expect(t.studio.versions).toHaveLength(2);
  });

  it('the same values change nothing and spend no code', async () => {
    const result = await t.set.execute(admin, {
      body: { mode: 'off', dailyCap: 100, expectedVersion: 0 },
    });
    expect(result).toMatchObject({ ok: true, value: { changed: false, version: 0 } });
    expect(t.spent).toEqual([]);
    expect(t.audits).toEqual([]);
  });

  it('a version other than the one seen is a conflict, and so is a version saved meanwhile', async () => {
    expect(
      await t.set.execute(admin, {
        body: { mode: 'local-cpu', dailyCap: 100, expectedVersion: 3 },
      }),
    ).toEqual(err({ code: 'conflict.stale' }));
    t.studio.taken = 1;
    expect(
      await t.set.execute(admin, {
        body: { mode: 'local-cpu', dailyCap: 100, expectedVersion: 0 },
      }),
    ).toEqual(err({ code: 'conflict.stale' }));
    expect(t.audits).toEqual([]);
  });

  it.each([
    [{ mode: 'gpu', dailyCap: 10, expectedVersion: 0 }, [{ path: 'mode', code: 'invalid' }]],
    [{ mode: 'off', dailyCap: 0, expectedVersion: 0 }, [{ path: 'dailyCap', code: 'range' }]],
    [{ mode: 'off', dailyCap: 5001, expectedVersion: 0 }, [{ path: 'dailyCap', code: 'range' }]],
    [{ mode: 'off', dailyCap: 1.5, expectedVersion: 0 }, [{ path: 'dailyCap', code: 'range' }]],
    [{ mode: 'off', dailyCap: 10 }, [{ path: 'expectedVersion', code: 'required' }]],
    [
      { mode: 'off', dailyCap: 10, expectedVersion: 0, enabled: true },
      [{ path: 'enabled', code: 'unknown-field' }],
    ],
    ['off', [{ path: '', code: 'type' }]],
  ])('refuses the body %j', async (body, fields) => {
    expect(await t.set.execute(admin, { body })).toEqual(
      err({ code: 'validation.failed', fields }),
    );
    expect(t.spent).toEqual([]);
  });

  it('refuses a seller, a customer and an acting-as session', async () => {
    const body = { mode: 'local-cpu', dailyCap: 10, expectedVersion: 0 };
    for (const who of ['seller', 'customer'] as const) {
      const context = contextOf(t, code, who);
      expect(await t.set.execute(context, { body })).toEqual(err({ code: 'access.denied' }));
    }
    // The flow itself (the gate admits only minted contexts, and no session carries the marker yet).
    const base = contextOf(t, code, 'admin');
    const actingAs = {
      ...base,
      actor: { ...base.actor, actingAs: { adminAccountId: t.ids.next<'Account'>() } },
    } as unknown as CallContext;
    expect(await setPhotoCutout(t.deps, actingAs, body)).toEqual(err({ code: 'access.denied' }));
    expect(t.studio.versions).toEqual([]);
  });

  it('the read is for admins only and counts the cutouts of the last 24 hours', async () => {
    t.studio.runs = [
      START.subtract({ hours: 25 }),
      START.subtract({ hours: 23 }),
      START.subtract({ minutes: 1 }),
    ];
    expect(await t.view.execute(admin, {})).toMatchObject({
      ok: true,
      value: { runsLast24h: 2 },
    });
    expect(await t.view.execute(contextOf(t, code, 'seller'), {})).toEqual(
      err({ code: 'access.denied' }),
    );
  });

  it('declares the protected key for the change and none for the read', () => {
    expect(SetPhotoCutout.access).toEqual({
      name: 'catalog.set-photo-cutout',
      rule: { kind: 'permissions', allOf: ['catalog.photo-cutout.manage'] },
    });
    expect(ViewPhotoCutout.access.rule).toEqual({ kind: 'own-resources' });
  });
});
