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
import {
  DEFAULT_STUDIO_SETTINGS,
  type PhotoStudioRepository,
  type StudioSettings,
  type StudioSettingsRecord,
} from '../ports/photo-studio.repository';
import { setPhotoStudioSettings } from '../photo-cutout/photo-studio-settings';
import { SetPhotoStudioSettings } from './set-photo-studio-settings.use-case';
import { ViewPhotoStudioSettings } from './view-photo-studio-settings.use-case';

// The Market's photo studio settings (photo studio phase 3a) in memory, on both Market fixtures.
// The versions are the same table as the cutout switch (photo-cutout.use-cases.spec.ts).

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
    set: new SetPhotoStudioSettings(gate, deps),
    view: new ViewPhotoStudioSettings(gate, deps),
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

const LOOK = {
  enabled: true,
  backgroundHex: '#fafafa',
  fillPercent: 80,
  shadowStrength: 30,
  retouchStrength: 60,
  invisibleMark: false,
};

describe.each(TEST_MARKET_IDS)('photo studio settings (photo studio 3a) in %s', (code) => {
  let t: Setup;
  let admin: CallContext;
  beforeEach(() => {
    t = setUp();
    admin = contextOf(t, code, 'admin');
  });

  it('reads the defaults (studio off, white, 85%) before any version is saved', async () => {
    expect(await t.view.execute(admin, {})).toEqual(
      ok({
        enabled: false,
        backgroundHex: '#FFFFFF',
        fillPercent: 85,
        shadowStrength: 40,
        retouchStrength: 50,
        invisibleMark: true,
        cutoutMode: 'off',
        version: 0,
        changedAt: null,
      }),
    );
  });

  it('a change spends a fresh code, saves the next version (cutout copied) and audits it', async () => {
    const current: StudioSettings = {
      ...DEFAULT_STUDIO_SETTINGS,
      version: 4,
      cutoutMode: 'local-cpu',
      cutoutDailyCap: 30,
    };
    t.studio.versions.push({ settings: current, createdAt: START, createdBy: null });
    const result = await t.set.execute(admin, { body: { ...LOOK, expectedVersion: 4 } });
    expect(result).toEqual(
      ok({
        ...LOOK,
        backgroundHex: '#FAFAFA',
        cutoutMode: 'local-cpu',
        version: 5,
        changedAt: START,
        changed: true,
      }),
    );
    expect(t.spent).toEqual(['catalog.photo-studio.change']);
    expect(t.studio.versions.at(-1)?.settings).toEqual({
      ...current,
      ...LOOK,
      backgroundHex: '#FAFAFA',
      version: 5,
    });
    expect(t.audits).toHaveLength(1);
    expect(t.audits[0]).toMatchObject({
      action: 'catalog.photo-studio.settings-changed',
      targetType: 'catalog.photo-studio',
      targetId: 'market',
      before: { version: 4, enabled: false, backgroundRgb: 0xffffff, fillPercent: 85 },
      after: {
        version: 5,
        enabled: true,
        backgroundRgb: 0xfafafa,
        fillPercent: 80,
        shadowStrength: 30,
        retouchStrength: 60,
        invisibleMark: false,
        stepUpVerifiedAt: VERIFIED,
      },
    });
  });

  it('without a fresh code nothing is written', async () => {
    t.refuse({ code: 'second-factor.required', actionKey: 'catalog.photo-studio.change' });
    const result = await t.set.execute(admin, { body: { ...LOOK, expectedVersion: 0 } });
    expect(result).toEqual(
      err({ code: 'second-factor.required', actionKey: 'catalog.photo-studio.change' }),
    );
    expect(t.studio.versions).toEqual([]);
    expect(t.audits).toEqual([]);
  });

  it('switching the studio off alone needs no code; off with a new look needs one', async () => {
    await t.set.execute(admin, { body: { ...LOOK, expectedVersion: 0 } });
    t.refuse({ code: 'second-factor.required', actionKey: 'catalog.photo-studio.change' });
    const off = await t.set.execute(admin, {
      body: { ...LOOK, enabled: false, expectedVersion: 1 },
    });
    expect(off).toMatchObject({ ok: true, value: { enabled: false, version: 2, changed: true } });
    expect(t.audits.at(-1)).toMatchObject({ after: { enabled: false, stepUpVerifiedAt: null } });

    const offAndLook = await t.set.execute(admin, {
      body: { ...LOOK, enabled: false, fillPercent: 90, expectedVersion: 2 },
    });
    expect(offAndLook).toEqual(
      err({ code: 'second-factor.required', actionKey: 'catalog.photo-studio.change' }),
    );
    expect(t.studio.versions).toHaveLength(2);
  });

  it('the invisible mark alone is a change: a fresh code, the next version, in the audit (3g)', async () => {
    const before = { ...LOOK, enabled: false, backgroundHex: '#FFFFFF', fillPercent: 85 };
    await t.set.execute(admin, { body: { ...before, invisibleMark: true, expectedVersion: 0 } });
    t.refuse({ code: 'second-factor.required', actionKey: 'catalog.photo-studio.change' });
    expect(
      await t.set.execute(admin, { body: { ...before, invisibleMark: false, expectedVersion: 1 } }),
    ).toEqual(err({ code: 'second-factor.required', actionKey: 'catalog.photo-studio.change' }));
    t.refuse(null);
    const off = await t.set.execute(admin, {
      body: { ...before, invisibleMark: false, expectedVersion: 1 },
    });
    expect(off).toMatchObject({ ok: true, value: { invisibleMark: false, version: 2 } });
    expect(t.studio.versions.at(-1)?.settings.invisibleMark).toBe(false);
    expect(t.audits.at(-1)).toMatchObject({
      before: { invisibleMark: true },
      after: { invisibleMark: false },
    });
  });

  it('the same values (any letter case) change nothing and spend no code', async () => {
    const result = await t.set.execute(admin, {
      body: {
        enabled: false,
        backgroundHex: '#ffffff',
        fillPercent: 85,
        shadowStrength: 40,
        retouchStrength: 50,
        invisibleMark: true,
        expectedVersion: 0,
      },
    });
    expect(result).toMatchObject({ ok: true, value: { changed: false, version: 0 } });
    expect(t.spent).toEqual([]);
    expect(t.audits).toEqual([]);
  });

  it('a version other than the one read is conflict.stale, also when another admin saved first', async () => {
    expect(await t.set.execute(admin, { body: { ...LOOK, expectedVersion: 3 } })).toEqual(
      err({ code: 'conflict.stale' }),
    );
    t.studio.taken = 1;
    expect(await t.set.execute(admin, { body: { ...LOOK, expectedVersion: 0 } })).toEqual(
      err({ code: 'conflict.stale' }),
    );
    expect(t.audits).toEqual([]);
  });

  it.each([
    [{ ...LOOK, backgroundHex: 'white' }, 'backgroundHex', 'invalid'],
    [{ ...LOOK, backgroundHex: '#FFF' }, 'backgroundHex', 'invalid'],
    [{ ...LOOK, fillPercent: 49 }, 'fillPercent', 'range'],
    [{ ...LOOK, fillPercent: 101 }, 'fillPercent', 'range'],
    [{ ...LOOK, shadowStrength: -1 }, 'shadowStrength', 'range'],
    [{ ...LOOK, retouchStrength: 100.5 }, 'retouchStrength', 'range'],
    [{ ...LOOK, enabled: 'yes' }, 'enabled', 'invalid'],
    [{ ...LOOK, invisibleMark: 1 }, 'invisibleMark', 'invalid'],
    [{ ...LOOK, invisibleMark: undefined }, 'invisibleMark', 'required'],
    [{ ...LOOK, extra: 1 }, 'extra', 'unknown-field'],
  ])('refuses %j at %s (%s)', async (body, path, fieldCode) => {
    const result = await t.set.execute(admin, { body: { ...body, expectedVersion: 0 } });
    expect(result).toMatchObject({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path, code: fieldCode }] },
    });
    expect(t.spent).toEqual([]);
  });

  it('refuses a seller, a customer and an acting-as session', async () => {
    for (const population of ['seller', 'customer'] as const) {
      const other = contextOf(t, code, population);
      expect(await t.view.execute(other, {})).toEqual(err({ code: 'access.denied' }));
      expect(await t.set.execute(other, { body: { ...LOOK, expectedVersion: 0 } })).toEqual(
        err({ code: 'access.denied' }),
      );
    }
    // The flow itself (the gate admits only minted contexts, and no session carries the marker yet).
    const base = contextOf(t, code, 'admin');
    const actingAs = {
      ...base,
      actor: { ...base.actor, actingAs: { adminAccountId: t.ids.next<'Account'>() } },
    } as unknown as CallContext;
    expect(await setPhotoStudioSettings(t.deps, actingAs, { ...LOOK, expectedVersion: 0 })).toEqual(
      err({ code: 'access.denied' }),
    );
    expect(t.studio.versions).toEqual([]);
  });
});
