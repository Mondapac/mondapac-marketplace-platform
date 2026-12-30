import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  AllowingStepUp,
  MemoryCursors,
  MemorySellerSettings,
  MemoryOfferCategories,
} from '../../../../test/support/commission-payouts-fakes';
import { RecordingCpOutbox } from '../../../../test/support/commission-payouts-dispute-fakes';
import {
  MemoryCategoryDifferences,
  MemoryCommissionVersions,
  MemoryPreview,
} from '../../../../test/support/market-commission-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import {
  MARKET_COMMISSION_CANCEL_STEP_UP,
  MARKET_COMMISSION_SCHEDULE_STEP_UP,
} from '../contracts/step-up';
import { COMMISSION_PAYOUTS_AUDIT_ACTIONS } from '../domain/audit';
import { firstPayoutNumbers } from '../domain/payout-settings';
import {
  fieldsOf,
  MARKET_COMMISSION_SETTINGS,
  type MarketCommissionSetting,
} from '../domain/market-commission-change';
import { ConfigCommissionPolicy } from '../infrastructure/config-commission-policy';
import { ConfigPayoutTermsPolicy } from '../infrastructure/config-payout-terms-policy';
import { ConfigSafetyLimits } from '../infrastructure/config-safety-limits';
import type { AnnouncementDependencies } from './market-commission-announcements';
import { ADVISER_TOPICS } from '../../tax/contracts/adviser-topics.contract';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';
import type { MarketCommissionDependencies } from './market-commission-flow';
import { MarketCommissionReader } from './market-commission-reader';
import { PayoutTermsResolver } from './payout-terms-resolver';
import { CancelMarketCommission } from './use-cases/cancel-market-commission.use-case';
import { DueCommissionAnnouncements } from './use-cases/due-commission-announcements.use-case';
import { PreviewMarketCommission } from './use-cases/preview-market-commission.use-case';
import { RecordMarketCommissionStarts } from './use-cases/record-market-commission-starts.use-case';
import { ScheduleMarketCommission } from './use-cases/schedule-market-commission.use-case';
import { UntouchedSellers } from './use-cases/untouched-sellers.use-case';
import { ViewMarketCommission } from './use-cases/view-market-commission.use-case';

// The Market's commission as an admin's setting on both Market fixtures (ADR-0077): preview, schedule,
// cancel, history, the record of a start, and what sellers have to be told. The table's own guards are
// in the database spec.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2027-01-10T02:00:00Z');
const REASON = 'Agreed for the new season.';
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);
const [SELLER_A, SELLER_B, SELLER_C] = [id<'Seller'>(1), id<'Seller'>(2), id<'Seller'>(3)];
const conflict = (sqlState: string) =>
  Object.assign(new Error('refused'), {
    name: 'DriverAdapterError',
    cause: { originalCode: sqlState },
  });

describe.each(TEST_MARKETS)('the commission of market %s as a setting', (code) => {
  const market = testMarketContext(code, 'default');
  const policy = new ConfigCommissionPolicy(markets, new FakeTaxTopics());
  const first = policy.firstValues(market)!;
  const { timeZone, currency } = policy.settings(market)!;
  const rate = first.generalRateBps;
  const rule = first.exclusiveRule!;
  const terms = firstPayoutNumbers(markets.get(market.marketId).commissionPayouts!.payoutTerms!)!;
  const gate = createUseCaseGate(markets, {
    check: () => Promise.resolve({ allowed: true }),
  });
  const person = (population: 'admin' | 'seller') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: ADMIN,
        sessionId: id<'Session'>(0x61),
        sellerId: population === 'seller' ? SELLER_A : null,
      }),
      'market-commission-ab',
    );
  /** A session of Login as Seller. */
  const actingAs = (context: CallContext) =>
    ({
      ...context,
      actor: { ...context.actor, actingAs: { adminAccountId: ADMIN } },
    }) as unknown as CallContext;
  const admin = person('admin');
  const system = testCallContext(market, 'system', 'market-commission-sy');

  let clock: FixedClock;
  let versions: MemoryCommissionVersions;
  let preview: MemoryPreview;
  let audit: AuditEntry[];
  let outbox: RecordingCpOutbox;
  let stepUp: AllowingStepUp;
  let sellerSettings: MemorySellerSettings;
  let cursors: MemoryCursors;
  let deps: MarketCommissionDependencies & AnnouncementDependencies;

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    clock = new FixedClock(T0);
    versions = new MemoryCommissionVersions();
    preview = new MemoryPreview();
    audit = [];
    outbox = new RecordingCpOutbox();
    stepUp = new AllowingStepUp();
    sellerSettings = new MemorySellerSettings();
    cursors = new MemoryCursors();
    const payoutTerms = new ConfigPayoutTermsPolicy(markets);
    deps = {
      ...{ payoutTerms, sellerSettings, cursors },
      terms: new PayoutTermsResolver(payoutTerms, versions, sellerSettings),
      unitOfWork: new FakeUnitOfWork(),
      versions,
      differences: new MemoryCategoryDifferences(versions),
      offerCategories: new MemoryOfferCategories(),
      marketCommission: new MarketCommissionReader(policy, versions),
      policy,
      preview,
      safety: new ConfigSafetyLimits(markets),
      sellers: { approved: () => Promise.resolve(new Set([SELLER_A, SELLER_B, SELLER_C])) },
      names: { namesOf: () => Promise.resolve(new Map([[ADMIN as string, 'Sara']])) },
      storeNames: {
        storeNames: (_context, ids) =>
          Promise.resolve(new Map(ids.map((id) => [id, 'Green Shop']))),
      },
      stepUp,
      audit: {
        record: (_context: CallContext, entry: AuditEntry) => {
          const known = COMMISSION_PAYOUTS_AUDIT_ACTIONS.some((a) => a.action === entry.action);
          if (!known) throw new Error(`audit: unknown action ${entry.action}`);
          audit.push(entry);
          return Promise.resolve();
        },
      },
      outbox,
      ids: new SequenceIdGenerator(clock),
      clock,
    };
  });

  afterEach(() => jest.restoreAllMocks());

  const ownRate = (
    sellerId: Id<'Seller'>,
    bps: number | null = rate - 500,
    startsAt?: Temporal.Instant,
  ) => sellerSettings.put(market, sellerId, { 'commission-rate': bps }, startsAt);
  const dayIn = (days: number) =>
    clock.now().toZonedDateTimeISO(timeZone).toPlainDate().add({ days }).toString();
  const midnight = (day: string) =>
    Temporal.PlainDate.from(day).toZonedDateTime(timeZone).toInstant();
  const view = (context = admin) => new ViewMarketCommission(gate, deps).execute(context, {});
  const viewed = async () => {
    const result = await view();
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };
  const change = (over: object = {}) => ({
    setting: 'general-rate',
    value: { rateBps: rate + 100 },
    startsOn: dayIn(40),
    followsId: null,
    ...over,
  });
  const show = (over: object = {}, context = admin) =>
    new PreviewMarketCommission(gate, deps).execute(context, change(over));
  const schedule = (over: object = {}, context = admin) =>
    new ScheduleMarketCommission(gate, deps).execute(context, {
      ...change(over),
      reason: REASON,
      ...over,
    });
  const cancel = (versionId: unknown, context = admin, reason: unknown = REASON) =>
    new CancelMarketCommission(gate, deps).execute(context, { versionId, reason });
  const scheduled = async (over: object = {}) => {
    const result = await schedule(over);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value.id;
  };
  const invalid = (path: string, issue: string) =>
    err({ code: 'validation.failed', fields: [{ path, code: issue }] });
  const due = async () => {
    const result = await new DueCommissionAnnouncements(gate, deps).execute(system, {});
    if (!result.ok) throw new Error(result.error.code);
    return result.value.map(({ versionId, setting, moment }) => [versionId, setting, moment]);
  };
  const decisions = () => outbox.events.map(({ payload }) => payload);

  it('shows the values of the Market file until a change, with the limits nobody can change here', async () => {
    ownRate(SELLER_B);
    const shown = await viewed();
    expect(shown.settings).toMatchObject([
      {
        setting: 'general-rate',
        value: { rateBps: rate },
        since: null,
        versionId: null,
        next: null,
      },
      { setting: 'exclusive-customer', value: rule, since: null, versionId: null, next: null },
      { setting: 'payout-days', value: { number: terms['payout-days'] }, next: null },
      { setting: 'payout-time' },
      { setting: 'payout-minimum', value: { number: terms['payout-minimum'] } },
      { setting: 'payout-hold-carrier', value: { number: terms['payout-hold-carrier'] } },
      { setting: 'payout-hold-seller-click' },
      { setting: 'payout-approval' },
      { setting: 'dispute-lead-days', value: { leadDays: first.disputeLeadDays }, next: null },
    ]);
    expect(shown).toMatchObject({ currency, timeZone, versions: [], sellersWithOwnRate: 1 });
    expect(shown).toMatchObject({ categoriesWithDifference: 0 });
    expect(shown.safety).toEqual(new ConfigSafetyLimits(markets).of(market));
  });

  it('previews a change without writing: who and which sales it touches, and its first day', async () => {
    ownRate(SELLER_B);
    preview.sales = [
      {
        ownRate: false,
        standardRateBps: null,
        categoryDifferenceBps: null,
        rewarded: false,
        lines: 4,
        base: 100_000n,
      },
    ];
    const shown = await show({ startsOn: dayIn(3) });
    if (!shown.ok) throw new Error(shown.error.code);
    expect(shown.value).toMatchObject({
      before: { rateBps: rate },
      after: { rateBps: rate + 100 },
      worseForSellers: true,
      noticeHours: 720,
      tooEarly: true,
      earliestDay: dayIn(31),
      sellers: { touched: 2, all: 3 },
      sales: { days: 30, standard: { lines: 4, base: 100_000n } },
    });
    const { after, now } = shown.value.sales!.standard!;
    expect(after - now).toBe(1_000n);
    expect(preview.asked).toEqual([{ currency, since: T0.subtract({ hours: 720 }).toString() }]);
    expect([versions.rows, audit, outbox.events, stepUp.spent]).toEqual([[], [], [], []]);
  });

  it('does not shorten the wait a seller, or another admin, was promised for one seller', async () => {
    // The seller's automatic payouts change nothing while the Market pays automatically, so they waited
    // for nothing; with an approval in the Market they would need 72 hours.
    const manual = terms['payout-approval'];
    const start = midnight(dayIn(2));
    const own = { 'payout-approval': 0 };
    sellerSettings.put(market, SELLER_A, own, start);
    const waiting = sellerSettings.rows.at(-1)!;
    const toManual = { setting: 'payout-approval', value: { number: 1 }, startsOn: null };
    if (manual === 1) return expect(await show(toManual)).toEqual(invalid('value', 'unchanged'));
    const refused = err({
      code: 'commission-payouts.seller-changes-pending',
      sellers: [{ id: SELLER_A, name: 'Green Shop' }],
      total: 1,
    });
    expect(await show(toManual)).toEqual(refused);
    expect(await schedule(toManual)).toEqual(refused);
    expect(versions.rows).toEqual([]);
    // Cancelled, it stands in nobody's way.
    await sellerSettings.cancel(market, waiting.id, { at: T0, by: ADMIN, reason: REASON });
    const done = await schedule(toManual);
    if (!done.ok) throw new Error(JSON.stringify(done.error));
    expect(done).toEqual(ok({ id: versions.rows.at(-1)!.id }));
  });

  it('does not raise the general rate sooner than a seller who waits to go back to it was told', async () => {
    // 72 hours were enough: with the general rate of today this is better for the seller.
    ownRate(SELLER_A, rate + 50);
    ownRate(SELLER_A, null, midnight(dayIn(4)));
    sellerSettings.rows = sellerSettings.rows.map((row) =>
      row.startsAt === null ? row : { ...row, noticeHours: 72 },
    );
    const refused = err({
      code: 'commission-payouts.seller-changes-pending',
      sellers: [{ id: SELLER_A, name: 'Green Shop' }],
      total: 1,
    });
    expect(await show()).toEqual(refused);
    expect(await schedule()).toEqual(refused);
    // Lower for everybody: the seller loses nothing by it.
    expect(await show({ value: { rateBps: rate - 100 } })).toMatchObject({ ok: true });
    // The rule for exclusive customers has no value for one seller.
    const value = { ...rule, months: rule.months + 1 };
    expect(await show({ setting: 'exclusive-customer', value })).toMatchObject({ ok: true });
  });

  it('says that sellers cannot be counted instead of a number', async () => {
    deps = { ...deps, sellers: { approved: () => Promise.resolve('unavailable') } };
    expect(await show()).toMatchObject({ ok: true, value: { sellers: null } });
  });

  it('keeps the value it replaces as the first version, copied on the server, and audits both', async () => {
    const shown = await show();
    const versionId = await scheduled();
    const [copy, version] = versions.rows;
    expect(versions.rows).toHaveLength(2);
    expect(copy).toMatchObject({
      setting: 'general-rate',
      value: { rateBps: first.generalRateBps },
      startsAt: null,
      supersedesId: null,
      scheduledBy: null,
      reason: null,
    });
    expect(version).toMatchObject({
      id: versionId,
      value: { rateBps: rate + 100 },
      startsAt: midnight(dayIn(40)),
      supersedesId: copy!.id,
      scheduledBy: ADMIN,
      reason: REASON,
    });
    expect(audit).toMatchObject([
      {
        before: { rateBps: first.generalRateBps, supersedesId: copy!.id },
        after: { rateBps: rate + 100, noticeHours: 720, worseForSellers: true, reasonGiven: true },
      },
    ]);
    expect(JSON.stringify(audit)).not.toContain(REASON);
    // The code was given for exactly what the preview showed.
    expect(stepUp.spent).toEqual([MARKET_COMMISSION_SCHEDULE_STEP_UP]);
    expect(stepUp.subjects).toEqual([shown.ok ? shown.value.subject : null]);
    expect(decisions()).toEqual([{ versionId, setting: 'general-rate', decision: 'scheduled' }]);
  });

  it('copies the rule for exclusive customers the same way', async () => {
    const value = { ...rule, months: rule.months + 1 };
    await scheduled({ setting: 'exclusive-customer', value });
    expect(versions.rows.map((row) => row.value)).toEqual([first.exclusiveRule, value]);
  });

  it('asks for another code when the value, the start or what it follows is another', async () => {
    const subjectOf = async (over: object) => {
      const shown = await show(over);
      return shown.ok ? shown.value.subject : shown.error.code;
    };
    const subjects = [
      await subjectOf({}),
      await subjectOf({ value: { rateBps: rate + 101 } }),
      await subjectOf({ startsOn: dayIn(41) }),
    ];
    const versionId = await scheduled();
    clock.set(midnight(dayIn(40)));
    const after = change({ followsId: versionId, value: { rateBps: rate + 200 } });
    subjects.push(await subjectOf(after));
    expect(new Set(subjects).size).toBe(4);
    expect(subjects.every((subject) => /^general-rate:[0-9a-f]{64}$/.test(subject))).toBe(true);
  });

  it('names every field of every setting in the subject of the code', async () => {
    const subjectOf = async (setting: MarketCommissionSetting, value: object) => {
      const shown = await show({ setting, value });
      return shown.ok ? shown.value.subject : null;
    };
    for (const setting of MARKET_COMMISSION_SETTINGS) {
      const fields = fieldsOf(setting, 100_000);
      const low = Object.fromEntries(fields.map(({ name, min }) => [name, min + 1]));
      for (const { name, max } of fields) {
        // The value in force is no change and has no subject; at least two others have one each.
        const numbers = max === 1 ? [0, 1] : [max - 2, max - 1, max];
        const subjects = await Promise.all(
          numbers.map((number) => subjectOf(setting, { ...low, [name]: number })),
        );
        const given = subjects.filter((subject) => subject !== null);
        expect(given.length).toBeGreaterThanOrEqual(numbers.length - 1);
        expect(new Set(given).size).toBe(given.length);
      }
    }
  });

  it('starts what is worse after 30 days and anything else after 72 hours, at the earliest', async () => {
    const early = invalid('startsOn', 'notice');
    expect(await schedule({ startsOn: dayIn(30) })).toEqual(early);
    const better = { value: { rateBps: rate - 100 } };
    expect(await schedule({ ...better, startsOn: dayIn(3) })).toEqual(early);
    expect(await schedule({ startsOn: dayIn(400) })).toEqual(invalid('startsOn', 'range'));
    expect(await schedule({ ...better, startsOn: dayIn(4) })).toMatchObject({ ok: true });
    // Shorter for new customers and a bigger reduction: one field is worse, so 30 days.
    const mixed = { ...rule, reductionBps: rule.reductionBps + 1, months: rule.months - 1 };
    const other = { setting: 'exclusive-customer', value: mixed };
    expect(await schedule({ ...other, startsOn: dayIn(30) })).toEqual(early);
    expect(await schedule({ ...other, startsOn: dayIn(31) })).toMatchObject({ ok: true });
  });

  describe('of the lead days of disputes', () => {
    const lead = (leadDays: number, over: object = {}) => ({
      setting: 'dispute-lead-days',
      value: { leadDays },
      startsOn: dayIn(1),
      ...over,
    });
    const days = first.disputeLeadDays;

    it('may start the next day either way, touches every seller and no sales', async () => {
      ownRate(SELLER_B);
      for (const next of [days + 2, days - 1]) {
        expect(await show(lead(next))).toMatchObject({
          ok: true,
          value: {
            before: { leadDays: days },
            after: { leadDays: next },
            worseForSellers: false,
            noticeHours: 0,
            tooEarly: false,
            earliestDay: dayIn(1),
            sellers: { touched: 3, all: 3 },
            sales: null,
          },
        });
      }
      expect(preview.asked).toEqual([]);
      expect(await schedule(lead(days + 2, { startsOn: dayIn(0) }))).toEqual(
        invalid('startsOn', 'notice'),
      );
      expect(await schedule(lead(15))).toEqual(invalid('value.leadDays', 'range'));
    });

    it('keeps the first value, audits both, and tells sellers once it holds, never before', async () => {
      const versionId = await scheduled(lead(days + 2));
      expect(versions.rows.map(({ value }) => value)).toEqual([
        { leadDays: days },
        { leadDays: days + 2 },
      ]);
      expect(audit).toMatchObject([
        { before: { leadDays: days }, after: { leadDays: days + 2, worseForSellers: false } },
      ]);
      const shown = (await viewed()).settings.find((row) => row.setting === 'dispute-lead-days');
      expect(shown).toMatchObject({ next: { sellersTold: false } });
      expect(await due()).toEqual([]);
      clock.set(midnight(dayIn(1)));
      expect(await due()).toEqual([[versionId, 'dispute-lead-days', 'started']]);
    });
  });

  it('refuses what is no change, no value, no day, no reason or no setting', async () => {
    expect(await schedule({ value: { rateBps: rate } })).toEqual(invalid('value', 'unchanged'));
    expect(await schedule({ value: { rateBps: 3001 } })).toEqual(invalid('value.rateBps', 'range'));
    expect(await schedule({ startsOn: '2027-02-30' })).toEqual(invalid('startsOn', 'format'));
    expect(await schedule({ reason: 'short' })).toEqual(invalid('reason', 'length'));
    expect(await schedule({ setting: 'other' })).toEqual(invalid('setting', 'value'));
    expect(await schedule({ followsId: undefined })).toEqual(invalid('followsId', 'format'));
    expect(versions.rows).toEqual([]);
  });

  it('holds one waiting change, and answers a conflict to who saw an older state', async () => {
    const versionId = await scheduled();
    const pending = err({ code: 'commission-payouts.market-commission-pending' });
    expect(await schedule()).toEqual(pending);
    expect(await show()).toEqual(pending);
    clock.set(midnight(dayIn(40)));
    const stale = err({ code: 'commission-payouts.version-conflict' });
    expect(await schedule({ value: { rateBps: rate + 300 } })).toEqual(stale);
    expect(await schedule({ value: { rateBps: rate + 300 }, followsId: versionId })).toMatchObject({
      ok: true,
    });
  });

  it.each(['23505', '23001'])(
    'answers a conflict when the table refuses with %s',
    async (state) => {
      versions.refusal = conflict(state);
      const answer = err({ code: 'commission-payouts.version-conflict' });
      expect(await schedule()).toEqual(answer);
      versions.refusal = null;
      const versionId = await scheduled();
      versions.refusal = conflict(state);
      expect(await cancel(versionId)).toEqual(answer);
      expect(audit).toHaveLength(1);
    },
  );

  it('writes nothing without the code given for it', async () => {
    const refused = { code: 'second-factor.required' } as const;
    deps = { ...deps, stepUp: { consume: () => Promise.resolve(err(refused)) } as never };
    const result = await schedule();
    expect(result).toMatchObject({ ok: false, error: refused });
    expect([audit, outbox.events]).toEqual([[], []]);
  });

  it('cancels a waiting change once, with its own code, and not a started or unknown one', async () => {
    const versionId = await scheduled();
    expect(await cancel(versionId, admin, 'no')).toEqual(invalid('reason', 'length'));
    expect(await cancel(versionId)).toEqual(ok({ id: versionId }));
    expect(stepUp.spent.at(-1)).toBe(MARKET_COMMISSION_CANCEL_STEP_UP);
    expect(stepUp.subjects.at(-1)).toBe(versionId);
    expect(audit.at(-1)).toMatchObject({ before: { rateBps: rate + 100 } });
    expect(decisions().at(-1)).toMatchObject({ versionId, decision: 'cancelled' });
    expect(await cancel(versionId)).toEqual(err({ code: 'commission-payouts.version-conflict' }));
    const unknown = err({ code: 'commission-payouts.market-commission-not-found' });
    expect(await cancel('nothing')).toEqual(unknown);
    expect(await cancel(id(0x999))).toEqual(unknown);
    // The copy of the Market file's value is no decision.
    expect(await cancel(versions.rows[0]!.id)).toEqual(unknown);

    const again = await scheduled({ followsId: versions.rows[0]!.id });
    clock.set(midnight(dayIn(40)).subtract({ minutes: 2 }));
    expect(await cancel(again)).toEqual(
      err({ code: 'commission-payouts.market-commission-started' }),
    );
    expect(await viewed()).toMatchObject({
      settings: expect.arrayContaining([
        expect.objectContaining({
          next: expect.objectContaining({
            ...{ id: again, cancellable: false, sellersTold: true },
          }) as unknown,
        }),
      ]) as unknown,
      versions: [
        { id: again, state: 'scheduled', scheduledBy: 'Sara', cancelled: null },
        { id: versionId, state: 'cancelled', cancelled: { by: 'Sara', reason: REASON } },
      ],
    });
  });

  it('is only for admins, and never for a session as a seller, before anything is read', async () => {
    const reading = jest.spyOn(versions, 'live');
    const denied = err({ code: 'access.denied' });
    for (const context of [person('seller'), actingAs(admin), system]) {
      expect(await view(context)).toMatchObject({ ok: false });
      expect(await show({}, context)).toMatchObject({ ok: false });
      expect(await schedule({}, context)).toMatchObject({ ok: false });
      expect(await cancel(id(1), context)).toMatchObject({ ok: false });
    }
    expect(await view(actingAs(admin))).toEqual(denied);
    expect(reading).not.toHaveBeenCalled();
  });

  it('answers unavailable, never a value, when the read fails or a row is damaged', async () => {
    const unavailable = err({ code: 'commission-payouts.unavailable' });
    versions.rows = [
      {
        ...{ id: id(1), setting: 'general-rate', value: { rateBps: 1 }, createdAt: T0 },
        ...{ startsAt: T0, supersedesId: id(2), scheduledBy: ADMIN, reason: REASON },
        cancelled: null,
      },
    ];
    expect(await view()).toEqual(unavailable);
    expect(await show()).toEqual(unavailable);
    expect(await schedule()).toEqual(unavailable);
  });

  it('records a start once, with its audit row and the alert of the admins', async () => {
    const run = () => new RecordMarketCommissionStarts(gate, deps).execute(system, {});
    const versionId = await scheduled();
    expect(await run()).toEqual(ok({ recorded: 0 }));
    clock.set(midnight(dayIn(40)));
    expect(await run()).toEqual(ok({ recorded: 1 }));
    expect(await run()).toEqual(ok({ recorded: 0 }));
    expect(audit).toHaveLength(2);
    expect(decisions().at(-1)).toMatchObject({ versionId, decision: 'started' });
    expect((await viewed()).settings[0]).toMatchObject({
      value: { rateBps: rate + 100 },
      versionId,
      since: midnight(dayIn(40)),
    });
  });

  it('tells sellers of a worse value until it starts, of its cancellation, and of a better one after', async () => {
    const worse = await scheduled();
    const start = midnight(dayIn(40));
    const better = await scheduled({
      setting: 'exclusive-customer',
      value: { ...rule, months: rule.months + 1 },
    });
    const planned = [worse, 'general-rate', 'scheduled'];
    expect(await due()).toEqual([planned]);
    clock.set(start.subtract({ seconds: 1 }));
    expect(await due()).toEqual([planned]);
    clock.set(start);
    expect(await due()).toEqual([[better, 'exclusive-customer', 'started']]);
    clock.set(start.add({ hours: 7 * 24 }));
    expect(await due()).toEqual([]);

    const next = await scheduled({ followsId: worse, value: { rateBps: rate + 200 } });
    await cancel(next);
    expect(await due()).toEqual([[next, 'general-rate', 'cancelled']]);
    const lower = await scheduled({ followsId: worse, value: { rateBps: rate } });
    await cancel(lower);
    // Nobody was told of the better value, so nobody hears that it was cancelled.
    expect(await due()).toEqual([[next, 'general-rate', 'cancelled']]);
  });

  it('does not tell a cancellation that a newer change contradicts', async () => {
    const first = await scheduled();
    await cancel(first);
    const followsId = versions.rows[0]!.id;
    // A better value is told when it starts: until then the cancellation is still true.
    const better = await scheduled({ followsId, value: { rateBps: rate - 100 } });
    expect(await due()).toEqual([[first, 'general-rate', 'cancelled']]);
    await cancel(better);
    const again = await scheduled({ followsId, value: { rateBps: rate + 200 } });
    expect(await due()).toEqual([[again, 'general-rate', 'scheduled']]);
  });

  it('tells of a waiting change however many decisions came after it', async () => {
    const worse = await scheduled();
    const reading = jest.spyOn(versions, 'history').mockResolvedValue([]);
    expect(await due()).toEqual([[worse, 'general-rate', 'scheduled']]);
    reading.mockRestore();
  });

  it('says whether referral rewards may be used, and "not yet" when that cannot be read', async () => {
    const topics = new FakeTaxTopics([]);
    deps = { ...deps, policy: new ConfigCommissionPolicy(markets, topics) };
    expect(await viewed()).toMatchObject({ rewardsAllowed: false });
    topics.open = new Set(ADVISER_TOPICS);
    expect(await viewed()).toMatchObject({ rewardsAllowed: true });
    topics.down = true;
    expect(await viewed()).toMatchObject({ rewardsAllowed: false });
  });

  it('answers which of some sellers a change does not reach, to the system only', async () => {
    ownRate(SELLER_B);
    ownRate(SELLER_C);
    const startsAt = midnight(dayIn(40));
    const asking = (setting: MarketCommissionSetting, context: CallContext) =>
      new UntouchedSellers(gate, deps).execute(context, {
        ...{ change: { setting, startsAt }, sellerIds: [SELLER_A, SELLER_B] },
      });
    expect(await asking('general-rate', system)).toEqual(ok(new Set([SELLER_B])));
    expect(await asking('exclusive-customer', system)).toEqual(ok(new Set()));
    sellerSettings.put(market, SELLER_A, { 'payout-hold-carrier': 20 });
    // Its own days end after the Market's change starts: then the change does reach it.
    sellerSettings.put(market, SELLER_B, { 'payout-hold-carrier': 20 });
    sellerSettings.put(
      market,
      SELLER_B,
      { 'payout-hold-carrier': null },
      startsAt.add({ hours: 24 }),
    );
    expect(await asking('payout-hold-carrier', system)).toEqual(ok(new Set([SELLER_A])));
    expect(await asking('payout-minimum', system)).toEqual(ok(new Set()));
    expect(await asking('general-rate', admin)).toMatchObject({ ok: false });
  });

  describe('the payout terms', () => {
    const hold = terms['payout-hold-carrier'];
    const payout = (setting: string, number: number, over: object = {}) => ({
      ...{ setting, value: { number } },
      ...over,
    });

    it('wait 30 days when worse for sellers, 72 hours for a shorter hold, and else not at all', async () => {
      const early = invalid('startsOn', 'notice');
      const longer = payout('payout-hold-carrier', hold + 1);
      expect(await schedule({ ...longer, startsOn: dayIn(30) })).toEqual(early);
      expect(await schedule({ ...longer, startsOn: null })).toEqual(early);
      expect(await schedule({ ...longer, startsOn: dayIn(31) })).toMatchObject({ ok: true });
      const shorter = payout('payout-hold-seller-click', terms['payout-hold-seller-click'] - 1);
      expect(await schedule({ ...shorter, startsOn: dayIn(3) })).toEqual(early);
      expect(await schedule({ ...shorter, startsOn: dayIn(4) })).toMatchObject({ ok: true });
      const lower = payout('payout-minimum', terms['payout-minimum'] - 1, { startsOn: null });
      expect(await show(lower)).toMatchObject({
        ok: true,
        value: { direction: 'neutral', atOnce: true, noticeHours: 0, tooEarly: false, sales: null },
      });
      const versionId = await scheduled(lower);
      expect(versions.rows.at(-1)).toMatchObject({
        id: versionId,
        value: { number: terms['payout-minimum'] - 1 },
      });
    });

    it('treat a payout day less as worse, even with another day in its place', async () => {
      const shown = await show(payout('payout-days', 0b1000000, { startsOn: dayIn(40) }));
      expect(shown).toMatchObject({ ok: true, value: { direction: 'worse' } });
      const more = await show(payout('payout-days', 0b1111111, { startsOn: null }));
      expect(more).toMatchObject({ ok: true, value: { direction: 'neutral', atOnce: true } });
    });

    it('refuse a hold outside 7 to 60 days and a minimum above the cap of the Market', async () => {
      const outside = invalid('value.number', 'range');
      for (const days of [6, 61]) {
        expect(await schedule(payout('payout-hold-carrier', days))).toEqual(outside);
      }
      const cap = markets.get(market.marketId).commissionPayouts!.payoutTerms!.minimumMinorCap;
      expect(await schedule(payout('payout-minimum', cap + 1))).toEqual(outside);
      expect(await show(payout('payout-minimum', cap))).toMatchObject({ ok: true });
    });

    it('make every seller be looked at again no later than a new day or time starts', async () => {
      await cursors.ensure(market, SELLER_A, T0);
      const later = midnight(dayIn(60));
      const update = { lastSlotAt: T0, zone: timeZone, blockReason: null, evaluatedAt: T0 };
      await cursors.save(market, SELLER_A, { ...update, nextSlotAt: later }, T0);
      await scheduled(payout('payout-minimum', terms['payout-minimum'] + 1));
      expect(await cursors.find(market, SELLER_A)).toMatchObject({ nextSlotAt: later, version: 1 });
      await scheduled(payout('payout-time', terms['payout-time'] + 1));
      expect(await cursors.find(market, SELLER_A)).toMatchObject({
        ...{ nextSlotAt: midnight(dayIn(40)), version: 2 },
      });
    });

    it('are told to sellers like the commission: ahead when worse, else once in force', async () => {
      const worse = await scheduled(payout('payout-hold-carrier', hold + 7));
      const better = await scheduled(
        payout('payout-hold-seller-click', terms['payout-hold-seller-click'] - 1),
      );
      const result = await new DueCommissionAnnouncements(gate, deps).execute(system, {});
      expect(result).toMatchObject({
        ok: true,
        value: [
          {
            ...{ versionId: worse, sellerId: null, moment: 'scheduled', currency, later: null },
            ...{ before: { number: hold }, after: { number: hold + 7 } },
          },
        ],
      });
      clock.set(midnight(dayIn(40)));
      expect(await due()).toEqual([[better, 'payout-hold-seller-click', 'started']]);
    });
  });
});
