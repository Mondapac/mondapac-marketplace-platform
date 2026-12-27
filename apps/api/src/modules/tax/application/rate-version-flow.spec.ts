import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import {
  MemoryRateVersions,
  startedVersion,
} from '../../../../test/support/tax-rate-versions-fake';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { StepUpProofConsumer, StepUpRefusal } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { TAX_AUDIT_ACTIONS } from '../domain/audit';
import type { RateTable } from '../domain/rate-version';
import { ConfigTaxPolicy } from '../infrastructure/config-tax-policy';
import {
  cancelRateVersion,
  createRateVersion,
  discardRateVersion,
  listRateVersions,
  MAX_DRAFTS,
  scheduleRateVersion,
  updateRateVersion,
} from './rate-version-flow';
import type { TaxDependencies } from './tax-dependencies';
import { CancelRateVersion } from './use-cases/cancel-rate-version.use-case';
import { CreateRateVersion } from './use-cases/create-rate-version.use-case';
import { DiscardRateVersion } from './use-cases/discard-rate-version.use-case';
import { ListRateVersions } from './use-cases/list-rate-versions.use-case';
import { ScheduleRateVersion } from './use-cases/schedule-rate-version.use-case';
import { TryAmount } from './use-cases/try-amount.use-case';
import { FakeTaxControls } from '../../../../test/support/tax-controls-fakes';
import { UpdateRateVersion } from './use-cases/update-rate-version.use-case';

// The rate versions of a Market on both Market fixtures: prepare, change, discard, schedule and
// cancel, who may do it, the two-step code of exactly one version, and what the audit holds.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-25T10:00:00Z');
const REASON = 'Agreed with the tax adviser.';
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);
const SESSION = id<'Session'>(0x61);
const GHOST = id<'TaxStrategy'>(0xfff);
const ACTIONS = new Set<string>(TAX_AUDIT_ACTIONS.map((a) => a.action));

describe.each([['AU'], ['ZZ']] as const)('rate versions in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const config = markets.get(market.marketId);
  const categories = config.catalog!.taxCategories.map((category) => category.code);
  const builtIn = new ConfigTaxPolicy(markets).settings(market)!.builtIn;
  const sorted = (rates: RateTable) => ({
    categoryRatesBps: [...categories].sort().map((c) => rates.categoryRatesBps[c]!),
    deliveryRateBps: rates.deliveryRateBps,
    commissionRateBps: rates.commissionRateBps,
    defaultRateBps: rates.defaultRateBps,
  });
  const newRates: RateTable = {
    categoryRatesBps: Object.fromEntries(categories.map((c, i) => [c, 1200 - 100 * i])),
    deliveryRateBps: 1200,
    commissionRateBps: 1100,
    defaultRateBps: 1250,
  };
  const body = { name: 'From July', ...newRates, startsOn: '2027-07-01' };
  const nowBody = { name: 'From July', ...newRates, startsNow: true };
  const start = Temporal.PlainDate.from('2027-07-01').toZonedDateTime(config.timezone).toInstant();

  const allowed = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const actor = (population: 'admin' | 'seller' | 'customer') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: ADMIN,
        sessionId: SESSION,
        sellerId: population === 'seller' ? id<'Seller'>(0x51) : null,
      }),
      `tax-${population}-abcd`,
    );
  const admin = actor('admin');

  let clock: FixedClock;
  let versions: MemoryRateVersions;
  let entries: AuditEntry[];
  /** The subjects a fresh code was given for; each is good once. */
  let codes: string[];
  let refusal: StepUpRefusal | null;
  let deps: TaxDependencies;
  let taxControls: FakeTaxControls;
  let usual: number | null;

  beforeEach(() => {
    clock = new FixedClock(T0);
    versions = new MemoryRateVersions();
    entries = [];
    codes = [];
    refusal = null;
    taxControls = new FakeTaxControls();
    usual = 1450;
    const stepUp: StepUpProofConsumer = {
      consume: (_c, actionKey, subject) => {
        if (refusal !== null) return Promise.resolve(err(refusal));
        const at = codes.indexOf(`${actionKey} ${subject}`);
        if (at < 0) return Promise.resolve(err({ code: 'second-factor.required', actionKey }));
        codes.splice(at, 1);
        return Promise.resolve(ok({ sessionId: SESSION, verifiedAt: clock.now() }));
      },
    };
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      versions,
      policy: new ConfigTaxPolicy(markets),
      registrations: { at: () => Promise.reject(new Error('not asked here')) },
      ownRegistrations: {} as TaxDependencies['ownRegistrations'],
      answers: { confirmed: () => Promise.reject(new Error('not asked here')) },
      commissionTaxRule: { inForce: () => Promise.reject(new Error('not asked here')) },
      placedOrders: { countIn: () => Promise.reject(new Error('not asked here')) },
      adminNames: { namesOf: () => Promise.resolve(new Map([[ADMIN, 'Sara']])) },
      stepUp,
      secondAdmin: taxControls,
      usualCommission: { rateBps: () => Promise.resolve(usual) },
      audit: {
        record: (_c, entry) => {
          if (!ACTIONS.has(entry.action)) throw new Error(`unknown action ${entry.action}`);
          entries.push(entry);
          return Promise.resolve();
        },
      },
      ids: new SequenceIdGenerator(clock),
      clock,
    };
  });

  const create = (input: unknown = body, context: CallContext = admin) =>
    new CreateRateVersion(allowed, deps).execute(context, { body: input });
  const made = async (input: unknown = body) => {
    const result = await create(input);
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };
  type Seen = { readonly id: unknown; readonly version: unknown };
  const schedule = (seen: Seen, more: object = {}, context: CallContext = admin) =>
    new ScheduleRateVersion(allowed, deps).execute(context, {
      versionId: seen.id,
      version: seen.version,
      reason: REASON,
      followsId: null,
      ...more,
    });
  const cancel = (seen: Seen, more: object = {}, context: CallContext = admin) =>
    new CancelRateVersion(allowed, deps).execute(context, {
      versionId: seen.id,
      version: seen.version,
      reason: REASON,
      ...more,
    });
  const code_ = (action: 'schedule' | 'cancel', seen: Seen) =>
    codes.push(`tax.rate-version.${action} ${String(seen.id)}:${String(seen.version)}`);
  const scheduled = async (input: unknown = body, followsId: string | null = null) => {
    const draft = await made(input);
    code_('schedule', draft);
    const result = await schedule(draft, { followsId });
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };
  const list = async (context: CallContext = admin) => {
    const result = await new ListRateVersions(allowed, deps).execute(context, {});
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };

  it('answers the built-in rates of the Market while there is no version', async () => {
    expect(await list()).toEqual({
      now: T0,
      timeZone: config.timezone,
      currency: config.defaultCurrency,
      pricesIncludeTax: config.pricesIncludeTax,
      usualCommissionBps: 1450,
      categories: config.catalog!.taxCategories.map(({ code, labelKey }) => ({ code, labelKey })),
      builtIn: {
        categoryRatesBps: config.tax!.categoryRatesBps,
        deliveryRateBps: config.tax!.defaultRateBps,
        commissionRateBps: config.tax!.defaultRateBps,
        defaultRateBps: config.tax!.defaultRateBps,
      },
      inForceId: null,
      versions: [],
    });
  });

  it('leaves the usual commission empty when it cannot be read', async () => {
    usual = null;
    expect((await list()).usualCommissionBps).toBeNull();
  });

  it('prepares a draft that charges nothing, and audits its rates without its name', async () => {
    const draft = await made();
    expect(draft.version).toBe(1);
    const { versions: listed, inForceId } = await list();
    expect(inForceId).toBeNull();
    expect(listed).toEqual([
      {
        id: draft.id,
        version: 1,
        name: 'From July',
        state: 'draft',
        startsAt: start,
        startsNow: false,
        takenOver: false,
        rates: newRates,
        follows: { versionId: null },
        subject: `${draft.id}:1`,
        createdAt: T0,
        updatedAt: T0,
        updatedBy: 'Sara',
        blockedBy: null,
        scheduled: null,
        cancelled: null,
      },
    ]);
    expect(entries).toMatchObject([
      {
        action: 'tax.rate-version.create',
        targetId: draft.id,
        after: { ...sorted(newRates), version: 1, startsAt: start },
      },
    ]);
    expect(JSON.stringify(entries)).not.toContain('From July');
  });

  it('refuses a draft that leaves a category out, and one too many', async () => {
    const [, ...rest] = Object.entries(newRates.categoryRatesBps);
    expect(await create({ ...body, categoryRatesBps: Object.fromEntries(rest) })).toEqual(
      err({
        code: 'validation.failed',
        fields: [{ path: `categoryRatesBps.${categories[0]}`, code: 'range' }],
      }),
    );
    for (let n = 0; n < MAX_DRAFTS; n += 1) await made();
    expect(await create()).toEqual(err({ code: 'tax.rate-version-too-many-drafts' }));
  });

  it('changes and discards a draft at the version the admin saw', async () => {
    const draft = await made();
    const update = (version: unknown, versionId: unknown = draft.id) =>
      new UpdateRateVersion(allowed, deps).execute(admin, {
        versionId,
        version,
        body: { ...nowBody, version, name: 'At once' },
      });
    const discard = (version: unknown) =>
      new DiscardRateVersion(allowed, deps).execute(admin, { versionId: draft.id, version });

    expect(await update(1)).toEqual(ok({ id: draft.id, version: 2 }));
    expect(entries.at(-1)).toMatchObject({
      action: 'tax.rate-version.update',
      before: { version: 1, startsAt: start },
      after: { version: 2, startsAt: null },
    });
    expect(await update(1)).toEqual(err({ code: 'conflict.stale' }));
    expect(await update(1, GHOST)).toEqual(err({ code: 'tax.rate-version-not-found' }));
    expect(await update('1')).toMatchObject({ error: { fields: [{ path: 'version' }] } });
    expect(await update(1, 'x')).toMatchObject({ error: { fields: [{ path: 'versionId' }] } });
    expect(await discard(1)).toEqual(err({ code: 'conflict.stale' }));
    expect((await discard(2)).ok).toBe(true);
    expect(entries.at(-1)).toMatchObject({ action: 'tax.rate-version.discard' });
    expect(await discard(2)).toEqual(err({ code: 'tax.rate-version-not-found' }));
  });

  it('schedules a draft with the code of exactly this version, and it starts on its day', async () => {
    const draft = await made();
    expect(await schedule(draft)).toEqual(
      err({ code: 'second-factor.required', actionKey: 'tax.rate-version.schedule' }),
    );
    // A code for cancelling, or for another version of the row, opens nothing.
    code_('cancel', draft);
    code_('schedule', { id: draft.id, version: 2 });
    expect((await schedule(draft)).ok).toBe(false);
    // The unit is rolled back by the real store; the fake is put back by hand.
    versions.rows.clear();
    entries.length = 0;

    const version = await scheduled();
    expect(await list()).toMatchObject({
      inForceId: null,
      versions: [
        { id: version.id, state: 'scheduled', scheduled: { at: T0, by: 'Sara', reason: REASON } },
      ],
    });
    expect(entries.at(-1)).toMatchObject({
      action: 'tax.rate-version.schedule',
      targetId: version.id,
      before: { ...sorted(builtIn), followedVersionId: null },
      after: {
        ...sorted(newRates),
        version: 2,
        startsAt: start,
        startsNow: false,
        decision: 'single-admin',
        reasonGiven: true,
        stepUpSessionId: SESSION,
        stepUpVerifiedAt: T0,
      },
    });
    expect(JSON.stringify(entries)).not.toContain(REASON);
    clock.set(start);
    expect(await list()).toMatchObject({
      inForceId: version.id,
      versions: [{ state: 'in-force' }],
    });
  });

  it('needs another admin than the one who prepared the draft while two are required', async () => {
    const OTHER = id<'Account'>(0xae);
    const other = testCallContext(
      market,
      testAuthenticatedActor(market, {
        ...{ population: 'admin', accountId: OTHER, sessionId: SESSION, sellerId: null },
      }),
      'tax-other-admin-abcd',
    );
    const draft = await made();
    expect((await list()).versions).toMatchObject([{ blockedBy: null }]);
    taxControls.require(ADMIN, OTHER);
    expect((await list()).versions).toMatchObject([{ blockedBy: 'tax.second-admin-required' }]);
    expect((await list(other)).versions).toMatchObject([{ blockedBy: null }]);
    code_('schedule', draft);
    expect(await schedule(draft)).toEqual(err({ code: 'tax.second-admin-required' }));
    taxControls.require(ADMIN);
    expect(await schedule(draft, {}, other)).toEqual(err({ code: 'tax.second-admin-waiting' }));
    taxControls.require(ADMIN, OTHER);
    const version = await schedule(draft, {}, other);
    expect(version).toMatchObject({ ok: true });
    expect(entries.at(-1)).toMatchObject({
      action: 'tax.rate-version.schedule',
      after: { decision: 'second-admin' },
    });
    // Cancelling before the start stays with one admin.
    const seen = { id: draft.id, version: draft.version + 1 };
    code_('cancel', seen);
    expect(await cancel(seen, {}, other)).toMatchObject({ ok: true });
    expect(entries.at(-1)).toMatchObject({ after: { decision: 'single-admin' } });
  });

  it('starts a version at once, and it follows the one before it', async () => {
    const first = await scheduled(nowBody);
    expect((await list()).inForceId).toBe(first.id);
    clock.advance(Temporal.Duration.from({ hours: 1 }));
    const second = await scheduled(nowBody, first.id);
    expect(await list()).toMatchObject({
      inForceId: second.id,
      versions: [
        {
          id: second.id,
          state: 'in-force',
          startsAt: clock.now(),
          follows: { versionId: first.id },
        },
        { id: first.id, state: 'ended', follows: { versionId: null } },
      ],
    });
    expect(entries.at(-1)).toMatchObject({
      before: { ...sorted(newRates), followedVersionId: first.id },
      after: { startsNow: true },
    });
  });

  it('refuses a schedule the admin compared with another version, a passed and a taken start', async () => {
    const draft = await made();
    code_('schedule', draft);
    expect(await schedule(draft, { followsId: GHOST })).toEqual(err({ code: 'conflict.stale' }));
    expect(await schedule(draft, { followsId: 'x' })).toMatchObject({
      error: { fields: [{ path: 'followsId', code: 'format' }] },
    });
    expect(await schedule(draft, { reason: 'short' })).toMatchObject({
      error: { fields: [{ path: 'reason', code: 'length' }] },
    });
    // Another version that starts earlier is scheduled meanwhile: the draft now follows that one.
    const earlier = await scheduled({ ...body, startsOn: '2027-06-01' });
    expect(await schedule(draft)).toEqual(err({ code: 'conflict.stale' }));
    expect(codes).toHaveLength(1);
    const other = await scheduled(body, earlier.id);
    expect(await schedule(draft, { followsId: earlier.id })).toEqual(
      err({ code: 'tax.rate-version-start-taken' }),
    );
    expect(await schedule(other)).toEqual(err({ code: 'tax.rate-version-state' }));
    clock.set(start);
    expect(await schedule(draft)).toEqual(err({ code: 'tax.rate-version-start-passed' }));
  });

  it('refuses a draft made before the Market had one of its categories', async () => {
    const draft = await made();
    const row = versions.rows.get(draft.id)!;
    const [first, ...rest] = Object.entries(newRates.categoryRatesBps);
    versions.put({ ...row, rates: { ...newRates, categoryRatesBps: Object.fromEntries(rest) } });
    expect(await schedule(draft)).toMatchObject({
      error: { fields: [{ path: 'categoryRatesBps', code: 'missing-category' }] },
    });
    // On a version in force the category takes its built-in rate.
    versions.put({
      ...startedVersion(draft.id, T0, { ...newRates, categoryRatesBps: Object.fromEntries(rest) }),
    });
    const [listed] = (await list()).versions;
    expect(listed!.rates!.categoryRatesBps[first![0]]).toBe(builtIn.categoryRatesBps[first![0]]);
  });

  it('cancels a version before its start only, with a code of its own', async () => {
    const version = await scheduled();
    expect(await cancel(version)).toEqual(
      err({ code: 'second-factor.required', actionKey: 'tax.rate-version.cancel' }),
    );
    versions.rows.clear();
    const again = await scheduled();
    code_('cancel', again);
    expect((await cancel(again)).ok).toBe(true);
    expect((await list()).versions).toMatchObject([
      { state: 'cancelled', follows: null, cancelled: { by: 'Sara', reason: REASON } },
    ]);
    expect(entries.at(-1)).toMatchObject({
      action: 'tax.rate-version.cancel',
      before: { ...sorted(newRates), startsAt: start },
      after: { ...sorted(builtIn), version: 3, followedVersionId: null, reasonGiven: true },
    });
    expect(await cancel({ id: again.id, version: 3 })).toEqual(
      err({ code: 'tax.rate-version-state' }),
    );

    const started = await scheduled(nowBody);
    code_('cancel', started);
    expect(await cancel(started)).toEqual(err({ code: 'tax.rate-version-started' }));
    expect(codes).toHaveLength(1);
  });

  it('answers a refusal of the database as a change made meanwhile, and any other error as an outage', async () => {
    const version = await made();
    for (const [originalCode, code] of [
      ['23001', 'conflict.stale'],
      ['23505', 'conflict.stale'],
      ['23514', 'access.unavailable'],
    ] as const) {
      const refusal = Object.assign(new Error('refused'), {
        name: 'DriverAdapterError',
        cause: { originalCode },
      });
      const real = versions.schedule.bind(versions);
      versions.schedule = () => Promise.reject(refusal);
      expect(await schedule(version)).toEqual(err({ code }));
      versions.schedule = real;
    }
  });

  it('decides nothing about a start in its last minute', async () => {
    const version = await scheduled();
    const next = await made();
    const toStart = clock.now().until(start);
    clock.advance(toStart.subtract({ seconds: 60 }));
    code_('cancel', version);
    expect(await cancel(version)).toEqual(err({ code: 'tax.rate-version-started' }));
    expect(await schedule(next)).toEqual(err({ code: 'tax.rate-version-start-passed' }));
  });

  it('shows a strategy taken over from the release before as in force since an unknown day', async () => {
    versions.put({
      ...startedVersion(GHOST, T0, { ...newRates, categoryRatesBps: {} }),
      startsAt: null,
      unnamedCategoryRateBps: 1250,
      scheduledAt: null,
      scheduledBy: null,
      scheduleReason: null,
    });
    const { versions: listed, inForceId } = await list();
    expect(inForceId).toBe(GHOST);
    expect(listed).toMatchObject([
      { state: 'in-force', takenOver: true, startsAt: null, follows: null, scheduled: null },
    ]);
    expect(Object.values(listed[0]!.rates!.categoryRatesBps)).toEqual(categories.map(() => 1250));
    // The first version of our own follows it.
    expect((await scheduled(body, GHOST)).version).toBe(2);
    expect(await cancel({ id: GHOST, version: 2 })).toEqual(
      err({ code: 'tax.rate-version-started' }),
    );
  });

  it('lets no seller or customer read or write, and no acting-as session past the gate', async () => {
    const acting = {
      ...admin,
      actor: { ...admin.actor, actingAs: { adminAccountId: ADMIN } },
    } as unknown as CallContext;
    const draft = await made();
    code_('schedule', draft);
    const denied = err({ code: 'access.denied' });
    for (const context of [actor('seller'), actor('customer')]) {
      expect(await create(body, context)).toEqual(denied);
      expect(await schedule(draft, {}, context)).toEqual(denied);
      expect(await cancel(draft, {}, context)).toEqual(denied);
      await expect(list(context)).rejects.toThrow('access.denied');
    }
    // The flows themselves, behind a gate that let the session through.
    const seen = { versionId: draft.id, version: 1, reason: REASON, followsId: null };
    expect(await listRateVersions(deps, acting)).toEqual(denied);
    expect(await createRateVersion(deps, acting, { body })).toEqual(denied);
    expect(await updateRateVersion(deps, acting, { ...seen, body })).toEqual(denied);
    expect(await discardRateVersion(deps, acting, seen)).toEqual(denied);
    expect(await scheduleRateVersion(deps, acting, seen)).toEqual(denied);
    expect(await cancelRateVersion(deps, acting, seen)).toEqual(denied);
    expect(versions.rows.get(draft.id)?.version).toBe(1);
    expect(codes).toHaveLength(1);
  });

  it('passes on what the two-step check says, and writes no audit', async () => {
    const draft = await made();
    entries.length = 0;
    for (const [given, answer] of [
      [
        { code: 'second-factor.enrolment-required', actionKey: 'tax.rate-version.schedule' },
        { code: 'second-factor.enrolment-required', actionKey: 'tax.rate-version.schedule' },
      ],
      [{ code: 'access.unavailable' }, { code: 'access.unavailable' }],
      [{ code: 'access.denied' }, { code: 'access.denied' }],
    ] as const) {
      const row = versions.rows.get(draft.id)!;
      refusal = given;
      expect(await schedule(draft)).toEqual(err(answer));
      versions.put(row);
    }
    expect(entries).toEqual([]);
  });

  it('answers access.unavailable when the store fails, and a stale row as a conflict', async () => {
    const draft = await made();
    code_('schedule', draft);
    versions.scheduled = () => Promise.reject(new Error('connection lost'));
    expect(await schedule(draft)).toEqual(err({ code: 'access.unavailable' }));
  });

  describe('try an amount', () => {
    const free = categories.at(-1)!;
    const tryIt = (more: object = {}) =>
      new TryAmount(allowed, deps).execute(admin, {
        amountMinor: '1100',
        categoryCode: categories[0],
        sellerRegistered: true,
        commissionRateBps: 1500,
        versionId: null,
        ...more,
      });

    it('shows the rates in force beside a chosen draft, and stores nothing', async () => {
      const draft = await made();
      entries.length = 0;
      const result = await tryIt({ versionId: draft.id });
      if (!result.ok) throw new Error(result.error.code);
      const { current, chosen } = result.value;
      const worked = {
        // AU: $11.00 holds $1.00, commission on $10.00; at 12 % it holds $1.18.
        AU: [
          { rateBps: 1000, tax: 100n, net: 1000n, gross: 1100n, commission: 150n },
          { rateBps: 1200, tax: 118n, net: 982n, gross: 1100n, commission: 147n },
        ],
        // ZZ adds the tax on top, so the commission does not change.
        ZZ: [
          { rateBps: 1500, tax: 165n, net: 1100n, gross: 1265n, commission: 165n },
          { rateBps: 1200, tax: 132n, net: 1100n, gross: 1232n, commission: 165n },
        ],
      }[code];
      expect(current).toEqual({ versionId: null, ...worked[0] });
      expect(chosen).toEqual({ versionId: draft.id, ...worked[1] });
      expect(entries).toEqual([]);
      expect(versions.locks).toBe(1);
    });

    it('takes no tax from a seller who is not registered or a tax-free category', async () => {
      expect(await tryIt({ sellerRegistered: false })).toMatchObject({
        value: { current: { tax: 0n, commission: 165n }, chosen: null },
      });
      expect(await tryIt({ categoryCode: free })).toMatchObject({
        value: { current: { tax: 0n } },
      });
      expect(await tryIt({ sellerRegistered: null, categoryCode: null })).toMatchObject({
        value: { current: { rateBps: builtIn.defaultRateBps } },
      });
    });

    it('refuses bad input, an unknown version and damaged rates', async () => {
      expect(
        await tryIt({
          amountMinor: '-1',
          categoryCode: 'alcohol',
          sellerRegistered: 'yes',
          commissionRateBps: 5001,
          versionId: 'x',
        }),
      ).toEqual(
        err({
          code: 'validation.failed',
          fields: [
            { path: 'amountMinor', code: 'range' },
            { path: 'categoryCode', code: 'unknown-category' },
            { path: 'sellerRegistered', code: 'type' },
            { path: 'commissionRateBps', code: 'range' },
            { path: 'versionId', code: 'format' },
          ],
        }),
      );
      expect(await tryIt({ versionId: GHOST })).toEqual(
        err({ code: 'tax.rate-version-not-found' }),
      );
      versions.damaged = true;
      expect(await tryIt()).toEqual(err({ code: 'tax.unavailable' }));
    });
  });
});
