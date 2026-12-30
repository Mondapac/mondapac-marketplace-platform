import { err, minorUnitExponent, ok, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { FakeStepUp } from '../../../../test/support/promotions-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { ChangeActorSource } from '../../../platform/audit/change-trail';
import type { IdentityFacade } from '../../identity';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { UuidV7IdGenerator } from '../../../platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { PlanColumn } from '../domain/program-draft';
import { rewardJson } from '../domain/rewards';
import { ConfigLoyaltyPolicy } from '../infrastructure/config-loyalty-policy';
import { LateBoundProgramPeers } from '../infrastructure/late-bound-program-peers';
import { FacadeProgramPeers } from '../infrastructure/facade-program-peers';
import type { ProgramDependencies } from './program-dependencies';
import { publishProgram } from './program-flow';
import type { ProgramSettings } from './ports/loyalty-policy';
import { InMemoryActivities } from './testing/in-memory-activities';
import { InMemoryPrograms } from './testing/in-memory-programs';
import { InMemoryRedemptions } from './testing/in-memory-redemptions';
import { CancelProgramChange } from './use-cases/cancel-program-change.use-case';
import { ListProgramVersions } from './use-cases/list-program-versions.use-case';
import { PreviewProgram } from './use-cases/preview-program.use-case';
import { PublishProgram } from './use-cases/publish-program.use-case';
import { RenameProgram } from './use-cases/rename-program.use-case';
import { SwitchRedemption } from './use-cases/switch-redemption.use-case';
import { ViewProgram } from './use-cases/view-program.use-case';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';

// The points program as an admin sets it, over fakes, in both Market fixtures (marketing PR 6.2).

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2027-03-01T09:00:00Z');
const STEP_UP = 'loyalty.program.publish';

describe.each(['AU', 'ZZ'])('the points program of market %s for its admins', (code) => {
  const market = testMarketContext(code, 'default');
  const { defaultCurrency: currency, timezone } = markets.get(market.marketId);
  /** Hundredths of a major unit or whole ones: what fits both currencies under the limit. */
  const unit = 10n ** BigInt(minorUnitExponent(currency));
  let clock: FixedClock;
  const ids = new UuidV7IdGenerator({ now: () => clock.now() });
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const actor = (population: 'admin' | 'customer') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: '01990000-0000-7000-8000-00000000a001' as Id<'Account'>,
        sessionId: '01990000-0000-7000-8000-00000000a002' as Id<'Session'>,
        sellerId: null,
      }),
    );
  const admin = actor('admin');
  const GOLD = '01990000-0000-7000-8000-000000000001' as Id<'MembershipPlan'>;

  let deps: ProgramDependencies;
  let programs: InMemoryPrograms;
  let activities: InMemoryActivities;
  let redemptions: InMemoryRedemptions;
  let stepUp: FakeStepUp;
  let audited: AuditEntry[];
  let plans: readonly PlanColumn[] | null;
  let sales: bigint | null;
  let lossNoticeOn: boolean;
  /** What an admin changed of the limits. */
  let changed: Partial<ProgramSettings>;
  let noticeDays: number | null;

  beforeEach(() => {
    clock = new FixedClock(T0);
    programs = new InMemoryPrograms();
    activities = new InMemoryActivities();
    redemptions = new InMemoryRedemptions();
    stepUp = new FakeStepUp(() => clock.now());
    audited = [];
    plans = [{ id: GOLD, name: 'Gold', programName: 'Club', published: true }];
    sales = null;
    lossNoticeOn = true;
    changed = {};
    noticeDays = 60;
    const settingsOf = (of: MarketContext) => {
      const settings = new ConfigLoyaltyPolicy(markets, new FakeTaxTopics()).program(of);
      return settings === null ? null : { ...settings, ...changed, lossNoticeOn };
    };
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      programs,
      redemptions,
      activities,
      peers: {
        plans: () => Promise.resolve(plans),
        salesOfLastMonth: () => Promise.resolve(sales),
        planNames: () => Promise.resolve(new Map()),
        memberLevels: () => Promise.resolve(null),
        adminNames: () => Promise.resolve(new Map()),
        settledAdmins: () => Promise.resolve(null),
      },
      policy: {
        program: settingsOf,
        inForce: (of) => Promise.resolve(settingsOf(of)),
        inForceInUnit: (of) => Promise.resolve(settingsOf(of)),
        taxConfirmed: () => Promise.resolve(true),
      },
      notice: { days: () => Promise.resolve(noticeDays) },
      stepUp,
      audit: {
        record: (_context, entry) => {
          audited.push(entry);
          return Promise.resolve();
        },
      },
      ids,
      clock,
    };
  });

  const draft = (base = 100, over: object = {}) => ({
    rates: [{ fromMinor: '0', on: true, base, plans: { [GOLD]: 200 } }],
    // One point a unit and 5 units for 500 points: 1%.
    rewards: [
      {
        id: null,
        kind: 'STORE_CREDIT',
        on: true,
        points: 500,
        perMonth: null,
        perYear: null,
        amountMinor: String(5n * unit),
      },
    ] as unknown[],
    expiryMonths: 12,
    ...over,
  });
  /** The same rewards as in force, by their ids. */
  const again = (base = 100, over: object = {}) =>
    draft(base, { rewards: programs.versions.at(-1)!.rewards.map(rewardJson), ...over });
  const publish = (input: object) => {
    stepUp.fresh = true;
    return new PublishProgram(gate, deps).execute(admin, {
      startsOn: null,
      expectedVersion: programs.versions.length,
      ...input,
    });
  };
  const rename = (name: string, expectedVersion = programs.names.length) =>
    new RenameProgram(gate, deps).execute(admin, { name, expectedVersion });
  const cancel = (version: number) => {
    stepUp.fresh = true;
    return new CancelProgramChange(gate, deps).execute(admin, { version });
  };
  const preview = async (input: object) => {
    const read = await new PreviewProgram(gate, deps).execute(admin, input);
    if (!read.ok) throw new Error(read.error.code);
    return read.value;
  };
  const view = async () => {
    const read = await new ViewProgram(gate, deps).execute(admin, undefined);
    if (!read.ok) throw new Error(read.error.code);
    return read.value;
  };
  const wrong = (path: string, failure: string) =>
    err({ code: 'validation.failed', fields: [{ path, code: failure }] });
  const started = async () => {
    expect(await rename('Mondapoint')).toMatchObject({ ok: true });
    expect(await publish(draft())).toMatchObject({ ok: true });
    audited.length = 0;
    stepUp.spent.length = 0;
  };

  it('starts empty, wants a name first, then publishes at once with a code', async () => {
    expect(await view()).toMatchObject({
      current: null,
      scheduled: null,
      lastVersion: 0,
      name: null,
      settings: { currency, timeZone: timezone, maxRewardMinor: 2000n, maxReturnBps: 1000 },
    });
    expect(await publish(draft())).toEqual(err({ code: 'loyalty.name-missing' }));
    expect(await rename('Mondapoint')).toMatchObject({ value: { version: 1, name: 'Mondapoint' } });
    const first = await publish(draft());
    expect(first).toMatchObject({
      value: { version: 1, currency, effectiveFrom: T0, worse: false, cancelledAt: null },
    });
    expect(programs.versions[0]!.rewards[0]!.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(stepUp.spent).toEqual([STEP_UP]);
    expect(audited.map(({ action }) => action)).toEqual([
      'loyalty.program.renamed',
      'loyalty.program.published',
    ]);
    expect(JSON.stringify(audited)).not.toContain('Mondapoint');
    expect((await view()).current?.version).toBe(1);
  });

  it('needs a fresh code, and writes nothing without one', async () => {
    await started();
    stepUp.fresh = false;
    const input = { ...again(150), startsOn: null, expectedVersion: 1 };
    const needed = err({ code: 'second-factor.required', actionKey: STEP_UP });
    expect(await new PublishProgram(gate, deps).execute(admin, input)).toEqual(needed);
    expect([programs.versions.length, audited.length]).toEqual([1, 0]);
  });

  it('accepts a loss only from the day that leaves the notice time', async () => {
    await started();
    const { earliestWorseStart: first } = await view();
    const lower = again(50);
    expect(await publish(lower)).toEqual(wrong('startsOn', 'notice'));
    const early = first.subtract({ days: 1 }).toString();
    expect(await publish({ ...lower, startsOn: early })).toEqual(wrong('startsOn', 'notice'));
    expect(stepUp.spent).toEqual([]);
    expect(await publish({ ...lower, startsOn: first.toString() })).toMatchObject({
      value: { version: 2, worse: true },
    });
    const { effectiveFrom, publishedAt } = programs.versions[1]!;
    expect(effectiveFrom.since(publishedAt).total('hours')).toBeGreaterThanOrEqual(60 * 24);
    const waiting = await view();
    expect(waiting.current?.version).toBe(1);
    expect(waiting.scheduled).toMatchObject({
      version: { version: 2 },
      losses: [{ kind: 'RATE', planId: null, before: 100, after: 50 }],
    });
    clock.set(effectiveFrom);
    expect(await view()).toMatchObject({ current: { version: 2 }, scheduled: null });
  });

  it('follows the days of notice of the rule, and an announced start keeps its own', async () => {
    await started();
    noticeDays = 30;
    const shown = await view();
    expect(shown.noticeDays).toBe(30);
    const day = shown.earliestWorseStart;
    expect(await publish({ ...again(50), startsOn: day.subtract({ days: 1 }).toString() })).toEqual(
      wrong('startsOn', 'notice'),
    );
    expect(await publish({ ...again(50), startsOn: day.toString() })).toMatchObject({ ok: true });
    const { effectiveFrom, publishedAt } = programs.versions[1]!;
    const hours = effectiveFrom.since(publishedAt).total('hours');
    expect(hours).toBeGreaterThanOrEqual(31 * 24);
    expect(hours).toBeLessThan(33 * 24);
    // Longer from now on: buyers were told of this start already.
    noticeDays = 90;
    clock.set(effectiveFrom);
    expect(await view()).toMatchObject({ current: { version: 2 }, scheduled: null });
  });

  it('shows and publishes nothing while the days of notice cannot be read', async () => {
    await started();
    noticeDays = null;
    const unavailable = err({ code: 'loyalty.unavailable' });
    expect(await publish(again(150))).toEqual(unavailable);
    expect(await new ViewProgram(gate, deps).execute(admin)).toEqual(unavailable);
    expect(programs.versions).toHaveLength(1);
  });

  it('lets one change wait at a time, and takes it back with a code', async () => {
    await started();
    const day = (await view()).earliestWorseStart.toString();
    await publish({ ...again(50), startsOn: day });
    expect(await publish(again(150))).toEqual(err({ code: 'loyalty.change-scheduled' }));
    expect(await cancel(1)).toEqual(err({ code: 'loyalty.not-scheduled' }));
    stepUp.fresh = false;
    expect(await new CancelProgramChange(gate, deps).execute(admin, { version: 2 })).toMatchObject({
      error: { code: 'second-factor.required' },
    });
    expect(await cancel(2)).toMatchObject({ value: { version: 2, cancelledAt: T0 } });
    expect(await cancel(2)).toEqual(err({ code: 'loyalty.not-scheduled' }));
    // Its number is never used again, and it never starts.
    expect(await publish({ ...again(150), expectedVersion: 1 })).toEqual(
      err({ code: 'loyalty.program-changed' }),
    );
    expect(await publish(again(150))).toMatchObject({ value: { version: 3 } });
    clock.set(T0.add({ hours: 24 * 90 }));
    expect((await view()).current?.version).toBe(3);
    expect(audited.map(({ action }) => action)).toEqual([
      'loyalty.program.published',
      'loyalty.program.change-cancelled',
      'loyalty.program.published',
    ]);
  });

  it('changes nothing for the same program or name, and never writes over another admin', async () => {
    await started();
    expect(await publish(again())).toEqual(ok(programs.versions[0]));
    expect(await rename('Mondapoint')).toEqual(ok(programs.names[0]));
    expect([programs.versions.length, programs.names.length, stepUp.spent.length]).toEqual([
      1, 1, 0,
    ]);
    const changed = err({ code: 'loyalty.program-changed' });
    expect(await rename('Star points', 0)).toEqual(changed);
    programs.taken = true;
    expect(await publish(again(150))).toEqual(changed);
    expect(await rename('Star points')).toEqual(changed);
    expect(audited).toEqual([]);
  });

  it('shows the cost of a draft, refuses one that gives back too much, and saves nothing', async () => {
    await started();
    const plain = await preview(again());
    expect(plain).toMatchObject({ fields: [], losses: [], unchanged: true, earliestStart: null });
    expect(plain).toMatchObject({ cost: { lowBps: 100, highBps: 200 }, month: null });
    sales = 1_000_001n;
    const lower = await preview(again(50));
    expect(lower.month).toEqual({ salesMinor: sales, lowMinor: 5001n, highMinor: 20001n });
    expect(lower.earliestStart).toEqual((await view()).earliestWorseStart);
    const tooMuch = again(1000, { rates: [{ fromMinor: '0', on: true, base: 1000, plans: {} }] });
    expect((await preview(tooMuch)).fields).toEqual([]);
    const rich = draft(1000, {
      rewards: [{ ...(draft().rewards[0] as object), points: 499 }],
    });
    expect((await preview(rich)).fields).toEqual([{ path: 'rates', code: 'return-too-high' }]);
    expect(await publish(rich)).toEqual(wrong('rates', 'return-too-high'));
    expect((await preview({})).fields).toHaveLength(3);
    expect(programs.versions).toHaveLength(1);
  });

  it('checks a draft against the limits an admin set, not those of the Market file', async () => {
    await started();
    const reward = draft().rewards[0] as object;
    changed = { maxReturnBps: 100 };
    expect((await preview(draft())).fields).toEqual([{ path: 'rates', code: 'return-too-high' }]);
    changed = { maxRewardMinor: 1n };
    expect(await publish(draft())).toMatchObject({
      error: { code: 'validation.failed', fields: [{ code: 'too-much' }] },
    });
    changed = { minDeliveryPoints: 450, minPlanMonthPoints: 450 };
    const delivery = draft(100, {
      rewards: [
        reward,
        {
          id: null,
          kind: 'FREE_DELIVERY',
          on: true,
          points: 400,
          perMonth: null,
          perYear: null,
          minSpendMinor: '0',
          days: 30,
        },
      ],
    });
    expect((await preview(delivery)).fields).toMatchObject([{ code: 'too-few' }]);
    changed = {};
    expect((await preview(delivery)).fields).toEqual([]);
    expect((await view()).settings.maxReturnBps).toBe(1000);
  });

  it('changes missions at once for the better, and for the worse from the first of a month', async () => {
    await started();
    const missions = (points: number, over: object = {}) => ({
      ways: [{ kind: 'NEW_SHOP', on: true, points, perMonth: 3, shops: null }],
      monthCap: 200,
      monthBudget: 5000,
      ...over,
    });
    expect(await publish(again(100, { activities: missions(30) }))).toMatchObject({
      value: { version: 2, worse: false, effectiveFrom: T0 },
    });
    expect(audited.at(-1)).toMatchObject({
      after: { activitiesOn: 1, activitiesBudget: 5000, activitiesMonthCap: 200 },
    });
    await activities.takeBudget(market, '2027-03-01', 90, 5000);
    await activities.takeBudget(market, '2027-02-01', 70, 5000);
    expect(await view()).toMatchObject({ activitiesGiven: 90 });
    // A panel that knows nothing of them keeps them; the budget is no promise.
    expect(await publish(again())).toEqual(ok(programs.versions[1]));
    // Buyers are not mailed about missions.
    lossNoticeOn = false;
    expect(
      await publish(again(100, { activities: missions(30, { monthBudget: 200 }) })),
    ).toMatchObject({ value: { version: 3, effectiveFrom: T0 } });
    const less = again(100, { activities: missions(20) });
    const shown = await preview(less);
    expect(shown).toMatchObject({
      losses: [],
      activityLosses: [{ kind: 'NEW_SHOP', change: 'LESS' }],
    });
    const startsOn = shown.earliestStart!.toString();
    expect(startsOn).toBe('2027-04-01');
    expect(await publish(less)).toEqual(wrong('startsOn', 'month-start'));
    expect(await publish({ ...less, startsOn: '2027-04-02' })).toEqual(
      wrong('startsOn', 'month-start'),
    );
    expect(await publish({ ...less, startsOn })).toMatchObject({
      value: { version: 4, worse: false },
    });
    expect(await view()).toMatchObject({ scheduled: { losses: [] } });
  });

  it('takes nothing away while buyers are not told about it', async () => {
    await rename('Mondapoint');
    await publish(draft());
    lossNoticeOn = false;
    const startsOn = (await view()).earliestWorseStart.toString();
    expect(await publish({ ...again(50), startsOn })).toEqual(
      err({ code: 'loyalty.loss-notice-off' }),
    );
    expect(await publish(again(150))).toMatchObject({ ok: true });
  });

  it('prices a cheaper reward by the points buyers hold from higher rates', async () => {
    await rename('Mondapoint');
    const credit = draft().rewards[0] as object;
    const rates = (base: number) => ({ rates: [{ fromMinor: '0', on: true, base, plans: {} }] });
    // Ten points a unit, then one: the points of the first version stay.
    await publish(draft(0, rates(1000)));
    const cheap = {
      ...rates(100),
      rewards: [{ ...credit, id: programs.versions[0]!.rewards[0]!.id, points: 499 }],
    };
    const held = wrong('rewards', 'held-points-too-high');
    const startsOn = (await view()).earliestWorseStart.toString();
    expect(await publish({ ...draft(), ...cheap, startsOn })).toEqual(held);
    // Not by way of a lower rate first, either.
    expect(await publish({ ...again(), ...rates(100), startsOn })).toMatchObject({ ok: true });
    clock.set(programs.versions[1]!.effectiveFrom);
    expect(await publish({ ...draft(), ...cheap })).toEqual(held);
  });

  it('lists the versions by page, also when nobody can name the admins', async () => {
    await started();
    for (let base = 101; base <= 121; base += 1) await publish(again(base));
    const page = (before?: string) =>
      new ListProgramVersions(gate, deps).execute(admin, { ...(before && { before }) });
    const first = await page();
    expect(first).toMatchObject({ value: { next: 3 } });
    expect(first.ok && first.value.items.length).toBe(20);
    expect(await page('3')).toMatchObject({
      value: {
        next: null,
        items: [
          { version: { version: 2 }, publishedByName: null },
          { version: { version: 1 }, publishedByName: null },
        ],
      },
    });
    expect(await page('0')).toEqual(wrong('before', 'value'));
  });

  it('is for admins as themselves, and fails closed without plans', async () => {
    const actingAs = { ...admin, actor: { ...admin.actor, actingAs: { sellerId: 'x' } } };
    const input = { ...draft(), startsOn: null, expectedVersion: 0 };
    for (const context of [actor('customer'), actingAs]) {
      expect(await publishProgram(deps, context, input)).toEqual(err({ code: 'access.denied' }));
    }
    plans = null;
    expect(await publish(draft())).toEqual(err({ code: 'loyalty.unavailable' }));
    expect(await new ViewProgram(gate, deps).execute(admin, undefined)).toEqual(
      err({ code: 'loyalty.unavailable' }),
    );
  });

  it('reads the plans of the buyers and the paid goods of 30 days, or says it does not know', async () => {
    const choice = (audience: 'buyer' | 'seller') => ({
      id: audience,
      name: `${audience} club`,
      audience,
      status: 'published' as never,
      plans: [{ id: GOLD, name: 'Gold', published: true }],
      benefits: [],
    });
    const finance = (refreshedAt: Temporal.Instant | null) =>
      ok({ refreshedAt, current: { gmvWithTax: 7n } }) as never;
    let settled: Awaited<ReturnType<IdentityFacade['settledPlatformAdmins']>> = err({
      code: 'access.unavailable',
    });
    const peers = (programs_: unknown, answer: () => Promise<never>) =>
      new FacadeProgramPeers(
        {
          programChoices: () => Promise.resolve(programs_ as never),
          buyerPlanNames: () => Promise.resolve(new Map([[GOLD, { name: 'Gold', known: true }]])),
          adminBuyerCounts: () => Promise.reject(new Error('not asked')),
        },
        { marketplaceFinance: answer },
        { labelsOf },
        { settledPlatformAdmins: () => Promise.resolve(settled) },
      );
    let labelsOf: ChangeActorSource['labelsOf'] = () => Promise.reject(new Error('down'));
    const known = peers([choice('buyer'), choice('seller')], () => Promise.resolve(finance(T0)));
    expect(await known.plans(admin)).toEqual([
      { id: GOLD, name: 'Gold', programName: 'buyer club', published: true },
    ]);
    expect(await known.salesOfLastMonth(admin)).toBe(7n);
    const unknown = [
      () => Promise.resolve(finance(null)),
      () => Promise.resolve(err({ code: 'access.denied' }) as never),
      () => Promise.reject(new Error('down')),
    ];
    for (const answer of unknown) {
      expect(await peers(null, answer).salesOfLastMonth(admin)).toBeNull();
    }
    expect(await peers(null, unknown[0]!).plans(admin)).toBeNull();

    const [sara, gone] = [ids.next<'Account'>(), ids.next<'Account'>()];
    expect(await known.adminNames(admin, [sara])).toEqual(new Map());
    labelsOf = () =>
      Promise.resolve(
        new Map([
          [sara, { kind: 'member' as const, displayName: 'Sara' }],
          [gone, { kind: 'member' as const, displayName: null }],
        ]),
      );
    const late = new LateBoundProgramPeers();
    expect([await late.plans(admin), await late.salesOfLastMonth(admin)]).toEqual([null, null]);
    expect(await late.adminNames(admin, [sara])).toEqual(new Map());
    // Nobody counts as a second admin while identity is not there or does not answer.
    expect(await late.settledAdmins(admin)).toBeNull();
    late.bind(peers([], unknown[0]!));
    expect(await late.settledAdmins(admin)).toBeNull();
    settled = ok([sara]);
    expect(await late.settledAdmins(admin)).toEqual([sara]);
    expect(await late.plans(admin)).toEqual([]);
    expect(await late.adminNames(admin, [sara, gone])).toEqual(new Map([[sara, 'Sara']]));
  });

  it('stops turning points into rewards without a code, and starts it again with one', async () => {
    const set = (on: unknown, expectedVersion: unknown, context = admin) =>
      new SwitchRedemption(gate, deps).execute(context, { on, expectedVersion });
    expect(await set(true, 0)).toEqual(ok({ version: 0, on: true }));
    // A stale page or no version never keeps an admin from stopping, and each stop is written.
    expect(await set(false, 7)).toEqual(ok({ version: 1, on: false }));
    expect(await set(false, undefined)).toEqual(ok({ version: 2, on: false }));
    const seen = await new ViewProgram(gate, deps).execute(admin, undefined);
    expect(seen).toMatchObject({ value: { redemption: { version: 2, on: false } } });
    expect(await set(true, 0)).toEqual(err({ code: 'loyalty.program-changed' }));
    expect(await set(true, undefined)).toMatchObject({ error: { code: 'validation.failed' } });
    stepUp.fresh = false;
    expect(await set(true, 2)).toEqual(err({ code: 'second-factor.required', actionKey: STEP_UP }));
    stepUp.fresh = true;
    expect(await set(true, 2)).toEqual(ok({ version: 3, on: true }));
    redemptions.taken = true;
    expect(await set(false, 2)).toEqual(err({ code: 'loyalty.program-changed' }));
    expect(await set('off', 2)).toMatchObject({ error: { fields: [{ path: 'on' }] } });
    expect(await set(false, 2, actor('customer'))).toMatchObject({ ok: false });
    expect(
      audited.map(({ action, after }) => [
        action,
        (after as { on?: boolean } | null | undefined)?.on,
      ]),
    ).toEqual([
      ['loyalty.redemption.switched', false],
      ['loyalty.redemption.switched', false],
      ['loyalty.redemption.switched', true],
    ]);
  });
});
