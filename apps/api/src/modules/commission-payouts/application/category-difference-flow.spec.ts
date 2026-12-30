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
  FakeCommissionCategories,
  MemoryOfferCategories,
  MemorySellerSettings,
} from '../../../../test/support/commission-payouts-fakes';
import { RecordingCpOutbox } from '../../../../test/support/commission-payouts-dispute-fakes';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';
import {
  MemoryCategoryDifferences,
  MemoryCommissionVersions,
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
import { ConfigCommissionPolicy } from '../infrastructure/config-commission-policy';
import { ConfigPayoutTermsPolicy } from '../infrastructure/config-payout-terms-policy';
import type { CategoryDifferenceDependencies } from './category-difference-flow';
import type { AnnouncementDependencies } from './market-commission-announcements';
import { MarketCommissionReader } from './market-commission-reader';
import { PayoutTermsResolver } from './payout-terms-resolver';
import { CancelCategoryDifference } from './use-cases/cancel-category-difference.use-case';
import { DueCommissionAnnouncements } from './use-cases/due-commission-announcements.use-case';
import { PreviewCategoryDifference } from './use-cases/preview-category-difference.use-case';
import { RecordMarketCommissionStarts } from './use-cases/record-market-commission-starts.use-case';
import { ScheduleCategoryDifference } from './use-cases/schedule-category-difference.use-case';
import { UntouchedSellers } from './use-cases/untouched-sellers.use-case';
import { ViewCategoryDifferences } from './use-cases/view-category-differences.use-case';

// The commission difference of a category as an admin's setting on both Market fixtures (ADR-0077): view,
// preview, schedule, cancel, the record of a start, and what sellers have to be told. The table's own
// guards are in the database spec.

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
const [PANTRY, DATES, MEDJOOL, OLIVES] = [
  id<'Category'>(0xc1),
  id<'Category'>(0xc2),
  id<'Category'>(0xc3),
  id<'Category'>(0xc4),
];

describe.each(TEST_MARKETS)('the category differences of market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const policy = new ConfigCommissionPolicy(markets, new FakeTaxTopics());
  const rate = policy.firstValues(market)!.generalRateBps;
  const { timeZone } = policy.settings(market)!;
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const person = (population: 'admin' | 'seller') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: ADMIN,
        sessionId: id<'Session'>(0x61),
        sellerId: population === 'seller' ? SELLER_A : null,
      }),
      'category-difference-ab',
    );
  const admin = person('admin');
  const actingAs = {
    ...admin,
    actor: { ...admin.actor, actingAs: { adminAccountId: ADMIN } },
  } as unknown as CallContext;
  const system = testCallContext(market, 'system', 'category-difference-sy');

  let clock: FixedClock;
  let versions: MemoryCommissionVersions;
  let differences: MemoryCategoryDifferences;
  let categories: FakeCommissionCategories;
  let sellerSettings: MemorySellerSettings;
  let audit: AuditEntry[];
  let outbox: RecordingCpOutbox;
  let stepUp: AllowingStepUp;
  let deps: CategoryDifferenceDependencies & AnnouncementDependencies;

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    clock = new FixedClock(T0);
    versions = new MemoryCommissionVersions();
    differences = new MemoryCategoryDifferences(versions);
    categories = new FakeCommissionCategories();
    categories.nodes = [
      { id: PANTRY, path: [PANTRY], name: 'Pantry' },
      { id: DATES, path: [DATES, PANTRY], name: 'Dates' },
      { id: MEDJOOL, path: [MEDJOOL, DATES, PANTRY], name: null },
      { id: OLIVES, path: [OLIVES, PANTRY], name: 'Olives' },
    ];
    sellerSettings = new MemorySellerSettings();
    audit = [];
    outbox = new RecordingCpOutbox();
    stepUp = new AllowingStepUp();
    deps = {
      ...{ versions, differences, categories, sellerSettings, policy, stepUp, outbox, clock },
      unitOfWork: new FakeUnitOfWork(),
      offerCategories: new MemoryOfferCategories(),
      marketCommission: new MarketCommissionReader(policy, versions),
      terms: new PayoutTermsResolver(
        new ConfigPayoutTermsPolicy(markets),
        versions,
        sellerSettings,
      ),
      sellers: { approved: () => Promise.resolve(new Set([SELLER_A, SELLER_B, SELLER_C])) },
      names: { namesOf: () => Promise.resolve(new Map([[ADMIN as string, 'Sara']])) },
      storeNames: {
        storeNames: (_context, ids) => Promise.resolve(new Map(ids.map((s) => [s, 'Green Shop']))),
      },
      audit: {
        record: (_context: CallContext, entry: AuditEntry) => {
          const known = COMMISSION_PAYOUTS_AUDIT_ACTIONS.some((a) => a.action === entry.action);
          if (!known) throw new Error(`audit: unknown action ${entry.action}`);
          audit.push(entry);
          return Promise.resolve();
        },
      },
      ids: new SequenceIdGenerator(clock),
    };
  });
  afterEach(() => jest.restoreAllMocks());

  const dayIn = (days: number) =>
    clock.now().toZonedDateTimeISO(timeZone).toPlainDate().add({ days }).toString();
  const change = (over: object = {}) => ({
    ...{ categoryId: DATES, differenceBps: 300, startsOn: dayIn(40), followsId: null },
    ...over,
  });
  const show = (over: object = {}, context = admin) =>
    new PreviewCategoryDifference(gate, deps).execute(context, change(over));
  const shown = async (over: object = {}) => {
    const result = await show(over);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const schedule = (over: object = {}, context = admin) =>
    new ScheduleCategoryDifference(gate, deps).execute(context, {
      ...change(over),
      ...{ reason: REASON, ...over },
    });
  const scheduled = async (over: object = {}) => {
    const result = await schedule(over);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value.id;
  };
  const cancel = (versionId: unknown, context = admin, reason: unknown = REASON) =>
    new CancelCategoryDifference(gate, deps).execute(context, { versionId, reason });
  const viewed = async () => {
    const result = await new ViewCategoryDifferences(gate, deps).execute(admin, {});
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };
  const due = async () => {
    const result = await new DueCommissionAnnouncements(gate, deps).execute(system, {});
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };
  const moments = async () => (await due()).map(({ versionId, moment }) => [versionId, moment]);
  const untouched = async (startsAt: Temporal.Instant) => {
    const result = await new UntouchedSellers(gate, deps).execute(system, {
      change: { setting: 'category-difference', startsAt },
      sellerIds: [SELLER_A, SELLER_B, SELLER_C],
    });
    return result.ok ? [...result.value] : result.error;
  };
  const midnight = (day: string) =>
    Temporal.PlainDate.from(day).toZonedDateTime(timeZone).toInstant();
  const invalid = (path: string, issue: string) =>
    err({ code: 'validation.failed', fields: [{ path, code: issue }] });
  /** A difference that is in force since the first moment. */
  const inForce = async (categoryId: Id<'Category'>, differenceBps: number) => {
    await scheduled({ categoryId, differenceBps });
    clock.set(midnight(dayIn(40)));
  };

  it('shows the tree, and no difference until somebody decides one', async () => {
    sellerSettings.put(market, SELLER_B, { 'commission-rate': 900 });
    expect(await viewed()).toEqual({
      ...{ now: T0, timeZone, maxDifferenceBps: 3000, generalRateBps: rate, generalNext: null },
      ...{ differences: [], versions: [], sellersWithOwnRate: 1 },
      categories: [
        { id: PANTRY, path: 'Pantry', effectiveBps: 0 },
        { id: DATES, path: 'Pantry > Dates', effectiveBps: 0 },
        { id: MEDJOOL, path: 'Pantry > Dates > Hidden category', effectiveBps: 0 },
        { id: OLIVES, path: 'Pantry > Olives', effectiveBps: 0 },
      ],
    });
  });

  it('previews without writing: the rates, whom it touches and its first day', async () => {
    sellerSettings.put(market, SELLER_B, { 'commission-rate': 900 });
    const more = await shown({ startsOn: dayIn(3) });
    expect(more).toMatchObject({
      ...{ categoryPath: 'Pantry > Dates', before: null, after: 300, beforeBps: 0, afterBps: 300 },
      ...{ rateBefore: rate, rateAfter: rate + 300, categoriesBelow: 1, direction: 'worse' },
      ...{ noticeHours: 720, tooEarly: true, earliestDay: dayIn(31), atOnce: false },
      sellers: { touched: 2, all: 3 },
    });
    expect(await shown({ differenceBps: -300 })).toMatchObject({
      ...{ direction: 'better', noticeHours: 72, tooEarly: false, rateAfter: rate - 300 },
    });
    expect(differences.rows).toEqual([]);
    expect(audit).toEqual([]);
    expect(stepUp.spent).toEqual([]);
  });

  it('asks the two-step code for exactly this change', async () => {
    const { subject } = await shown();
    for (const other of [{ categoryId: OLIVES }, { differenceBps: 301 }, { startsOn: dayIn(41) }]) {
      expect((await shown(other)).subject).not.toBe(subject);
    }
    await scheduled();
    expect(stepUp.spent).toEqual([MARKET_COMMISSION_SCHEDULE_STEP_UP]);
    expect(stepUp.subjects).toEqual([subject]);
  });

  it('schedules with a first version, an audit row and the event, and shows it', async () => {
    const versionId = await scheduled();
    expect(differences.locked).toBe(1);
    expect(differences.rows).toHaveLength(2);
    const [first] = differences.rows;
    expect(first).toMatchObject({ categoryId: DATES, differenceBps: null, decided: null });
    expect(audit).toMatchObject([
      {
        action: 'commission-payouts.category-difference.schedule',
        targetId: versionId,
        before: { categoryId: DATES, effectBps: 0 },
        after: { differenceBps: 300, effectBps: 300, noticeHours: 720, reasonGiven: true },
      },
    ]);
    expect(JSON.stringify(audit)).not.toContain(REASON);
    expect(outbox.events.map(({ payload }) => payload)).toEqual([
      { versionId, decision: 'scheduled' },
    ]);
    const startsAt = midnight(dayIn(40));
    expect(await viewed()).toMatchObject({
      differences: [
        {
          ...{ categoryId: DATES, path: 'Pantry > Dates', inUse: true, differenceBps: null },
          ...{ since: null, versionId: first!.id },
          next: {
            id: versionId,
            differenceBps: 300,
            startsAt,
            cancellable: true,
            sellersTold: true,
          },
        },
      ],
      versions: [{ id: versionId, state: 'scheduled', scheduledBy: 'Sara', reason: REASON }],
    });
  });

  it('reaches the categories below it, unless one has points of its own', async () => {
    await inForce(PANTRY, 300);
    const effects = async () => (await viewed()).categories.map(({ effectiveBps }) => effectiveBps);
    expect(await effects()).toEqual([300, 300, 300, 300]);
    // 0 is a decision too: it stops the points from above.
    expect(await shown({ differenceBps: 0 })).toMatchObject({
      ...{ before: null, after: 0, beforeBps: 300, afterBps: 0, direction: 'better' },
    });
    await scheduled({ differenceBps: 0, startsOn: dayIn(4) });
    clock.set(midnight(dayIn(4)));
    expect(await effects()).toEqual([300, 0, 0, 300]);
    const rows = (await viewed()).differences;
    // Only Olives follows Pantry any more, and back to following it is a change for the worse.
    const pantry = { categoryId: PANTRY, followsId: rows[0]!.versionId, differenceBps: 400 };
    expect((await shown(pantry)).categoriesBelow).toBe(1);
    expect(await shown({ differenceBps: null, followsId: rows[1]!.versionId })).toMatchObject({
      ...{ before: 0, after: null, beforeBps: 0, afterBps: 300, direction: 'worse' },
    });
  });

  it('starts at once only when no product carries another rate', async () => {
    await inForce(PANTRY, 300);
    expect(await shown({ startsOn: null })).toMatchObject({ direction: 'same', atOnce: true });
    await scheduled({ startsOn: null });
    clock.set(clock.now().add({ minutes: 10 }));
    expect((await viewed()).differences[1]).toMatchObject({ differenceBps: 300, next: null });
    expect(await schedule({ categoryId: OLIVES, differenceBps: 200, startsOn: null })).toEqual(
      invalid('startsOn', 'notice'),
    );
  });

  it('lets the difference of an archived category only be taken away, at once', async () => {
    await inForce(DATES, -300);
    categories.nodes = categories.nodes.filter(({ path }) => !path.includes(DATES));
    const [row] = (await viewed()).differences;
    expect(row).toMatchObject({ categoryId: DATES, inUse: false, differenceBps: -300 });
    const followsId = row!.versionId;
    expect(await schedule({ differenceBps: 200, followsId })).toEqual(
      err({ code: 'commission-payouts.category-not-found' }),
    );
    const away = { differenceBps: null, startsOn: null, followsId };
    expect(await shown(away)).toMatchObject({
      ...{ categoryPath: 'Pantry > Dates', direction: 'same', atOnce: true },
      ...{ rateBefore: rate, rateAfter: rate, categoriesBelow: 0 },
    });
    const taken = await scheduled(away);
    clock.set(clock.now().add({ minutes: 10 }));
    expect((await viewed()).differences[0]).toMatchObject({ differenceBps: null, next: null });
    // Only the start of the difference itself is told, not that it is gone.
    expect((await due()).map(({ versionId }) => versionId)).not.toContain(taken);
  });

  it('refuses what is not a change it can do', async () => {
    for (const [over, path, issue] of [
      [{ categoryId: 'x' }, 'categoryId', 'format'],
      [{ differenceBps: 3001 }, 'differenceBps', 'range'],
      [{ differenceBps: 1.5 }, 'differenceBps', 'range'],
      [{ differenceBps: undefined }, 'differenceBps', 'range'],
      [{ differenceBps: null }, 'differenceBps', 'unchanged'],
      [{ followsId: 'x' }, 'followsId', 'format'],
      [{ startsOn: dayIn(30) }, 'startsOn', 'notice'],
      [{ reason: 'no' }, 'reason', 'length'],
    ] as const) {
      expect(await schedule(over)).toEqual(invalid(path, issue));
    }
    expect(await schedule({ categoryId: id<'Category'>(0xff) })).toEqual(
      err({ code: 'commission-payouts.category-not-found' }),
    );
    expect(await schedule({ followsId: id(0xff) })).toEqual(
      err({ code: 'commission-payouts.version-conflict' }),
    );
    expect(differences.rows).toEqual([]);
    expect(stepUp.spent).toEqual([]);
  });

  it('lets one change wait along a path, and names the category it waits for', async () => {
    await scheduled();
    const pending = (category: Id<'Category'>, path: string) =>
      err({
        code: 'commission-payouts.category-change-pending',
        category: { id: category, path },
      });
    for (const categoryId of [PANTRY, DATES, MEDJOOL]) {
      expect(await schedule({ categoryId })).toEqual(pending(DATES, 'Pantry > Dates'));
    }
    // A category beside it is free, and then stands in the way of the one above both.
    await scheduled({ categoryId: OLIVES });
  });

  it('refuses while a waiting rate of one seller was given a shorter wait than it would need', async () => {
    // Better than the general rate, so decided with 72 hours; worse than the category would then be.
    sellerSettings.put(market, SELLER_B, { 'commission-rate': rate - 200 }, midnight(dayIn(5)));
    sellerSettings.rows = sellerSettings.rows.map((row) =>
      row.startsAt === null ? row : { ...row, noticeHours: 72 },
    );
    const pending = err({
      code: 'commission-payouts.seller-changes-pending',
      sellers: [{ id: SELLER_B, name: 'Green Shop' }],
      total: 1,
    });
    expect(await show({ differenceBps: -300 })).toEqual(pending);
    expect(await schedule({ differenceBps: -300 })).toEqual(pending);
    expect(await show({ differenceBps: 300 })).toMatchObject({ ok: true });
  });

  it('cancels before the start, with the code given for it, and not after', async () => {
    const versionId = await scheduled();
    expect(await cancel('x')).toEqual(
      err({ code: 'commission-payouts.market-commission-not-found' }),
    );
    // The first version is no decision.
    expect(await cancel(differences.rows[0]!.id)).toEqual(
      err({ code: 'commission-payouts.market-commission-not-found' }),
    );
    expect(await cancel(versionId, admin, 'no')).toEqual(invalid('reason', 'length'));
    expect(await cancel(versionId)).toEqual(ok({ id: versionId }));
    expect(stepUp.spent.at(-1)).toBe(MARKET_COMMISSION_CANCEL_STEP_UP);
    expect(stepUp.subjects.at(-1)).toBe(versionId);
    expect(await cancel(versionId)).toEqual(err({ code: 'commission-payouts.version-conflict' }));
    expect((await viewed()).versions[0]).toMatchObject({
      state: 'cancelled',
      cancelled: { by: 'Sara', reason: REASON },
    });
    const again = await scheduled({ followsId: differences.rows[0]!.id });
    clock.set(midnight(dayIn(40)));
    expect(await cancel(again)).toEqual(
      err({ code: 'commission-payouts.market-commission-started' }),
    );
  });

  it('records a start once, with its audit row and event', async () => {
    const versionId = await scheduled();
    const record = () => new RecordMarketCommissionStarts(gate, deps).execute(system, {});
    expect(await record()).toEqual(ok({ recorded: 0 }));
    clock.set(midnight(dayIn(40)));
    expect(await record()).toEqual(ok({ recorded: 1 }));
    expect(await record()).toEqual(ok({ recorded: 0 }));
    expect(audit.at(-1)).toMatchObject({
      action: 'commission-payouts.category-difference.start',
      targetId: versionId,
      after: { categoryId: DATES, differenceBps: 300 },
    });
    expect(outbox.events.at(-1)!.payload).toMatchObject({ decision: 'started' });
  });

  it('tells sellers of a rise ahead, of its cancellation, and of a fall once it is in force', async () => {
    const rise = await scheduled();
    const [told] = await due();
    expect(told).toMatchObject({
      ...{ versionId: rise, moment: 'scheduled', setting: 'category-difference', sellerId: null },
      ...{ before: { rateBps: rate }, after: { rateBps: rate + 300 } },
      category: { id: DATES, path: 'Pantry > Dates' },
      startsAt: midnight(dayIn(40)),
    });
    await cancel(rise);
    expect(await moments()).toEqual([[rise, 'cancelled']]);
    const followsId = differences.rows[0]!.id;
    const fall = await scheduled({ differenceBps: -300, startsOn: dayIn(4), followsId });
    expect(await moments()).toEqual([[rise, 'cancelled']]);
    clock.set(midnight(dayIn(4)));
    // "It stays as it is" would contradict what is in force now.
    expect(await moments()).toEqual([[fall, 'started']]);
  });

  it('says nothing when the rate a product carries stays the same', async () => {
    await inForce(PANTRY, 300);
    const before = await moments();
    await scheduled({ startsOn: null });
    expect(await moments()).toEqual(before);
  });

  it('leaves out who has a rate of its own, and not who only waits for one', async () => {
    await scheduled();
    const startsAt = midnight(dayIn(40));
    sellerSettings.put(market, SELLER_A, { 'commission-rate': 900 });
    sellerSettings.put(market, SELLER_B, { 'commission-rate': 900 }, midnight(dayIn(5)));
    expect(await untouched(startsAt)).toEqual([SELLER_A]);
    // Its own rate ends before the category changes.
    sellerSettings.put(market, SELLER_A, { 'commission-rate': null }, midnight(dayIn(35)));
    expect(await untouched(startsAt)).toEqual([]);
  });

  it('says of a general rate that some categories have another one', async () => {
    await inForce(DATES, 300);
    versions.rows = [
      {
        ...{ id: id(0x71), setting: 'general-rate', value: { rateBps: rate }, startsAt: null },
        ...{ supersedesId: null, reason: null, scheduledBy: null, cancelled: null, createdAt: T0 },
      },
      {
        ...{ id: id(0x72), setting: 'general-rate', value: { rateBps: rate + 100 } },
        ...{ startsAt: midnight(dayIn(40)), supersedesId: id(0x71), reason: REASON },
        ...{ scheduledBy: ADMIN, cancelled: null, createdAt: clock.now() },
      },
    ] as unknown as typeof versions.rows;
    const general = (await due()).find(({ setting }) => setting === 'general-rate');
    expect(general?.byCategory).toEqual({ before: true, after: true });
  });

  it('is for admins only, never in an acting-as session', async () => {
    for (const context of [actingAs, person('seller')]) {
      for (const answer of [
        await new ViewCategoryDifferences(gate, deps).execute(context, {}),
        await show({}, context),
        await schedule({}, context),
        await cancel(id(0x99), context),
      ]) {
        expect(answer).toMatchObject({ error: { code: 'access.denied' } });
      }
    }
  });

  it('answers that it is unavailable when the tree cannot be read', async () => {
    categories.down = true;
    expect(await schedule()).toEqual(err({ code: 'commission-payouts.unavailable' }));
    expect(differences.rows).toEqual([]);
  });
});
