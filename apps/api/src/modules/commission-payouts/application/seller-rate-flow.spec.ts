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
import { FakeCommissionTax } from '../../../../test/support/fake-commission-tax';
import { payoutStores } from '../../../../test/support/commission-payouts-fakes';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';
import {
  MemoryCategoryDifferences,
  MemoryCommissionVersions,
} from '../../../../test/support/market-commission-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { RecordingReview } from '../../../../test/support/system-request-fakes';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import type { RevertRequest } from '../../../platform/change-review/change-review';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import {
  COMMISSION_PAYOUTS_RATE_EDIT,
  COMMISSION_PAYOUTS_SETTLEMENT_VIEW,
} from '../contracts/permissions';
import { MAX_RATE_BPS } from '../domain/commission';
import { ConfigCommissionPolicy } from '../infrastructure/config-commission-policy';
import { ConfigPayoutTermsPolicy } from '../infrastructure/config-payout-terms-policy';
import type { CommissionPayoutsDependencies } from './commission-payouts-dependencies';
import type { AnnouncementDependencies } from './market-commission-announcements';
import { MarketCommissionReader } from './market-commission-reader';
import { COMMISSION_RATE_SUBJECT_KIND } from './money-review';
import { SellerSettingReverter } from './money-reverters';
import { COMMISSION_RATE_SCOPE } from './seller-setting-scope';
import { CancelSellerRate } from './use-cases/cancel-seller-rate.use-case';
import { CancelSellerSetting } from './use-cases/cancel-seller-setting.use-case';
import { ListOwnRates } from './use-cases/list-own-rates.use-case';
import { DueCommissionAnnouncements } from './use-cases/due-commission-announcements.use-case';
import { PreviewSellerRate } from './use-cases/preview-seller-rate.use-case';
import { RecordMarketCommissionStarts } from './use-cases/record-market-commission-starts.use-case';
import { ScheduleSellerRate } from './use-cases/schedule-seller-rate.use-case';
import { ScheduleSellerSetting } from './use-cases/schedule-seller-setting.use-case';
import { ViewCommissionRate } from './use-cases/view-commission-rate.use-case';

// One seller's own commission rate with a start (ADR-0077, PR 5) on both Market fixtures. The flow is
// that of the payout terms (seller-setting-flow.spec.ts); here is what a rate adds: which way is
// worse, the general rate under it, its own permission, code and review, and that neither group
// reaches the other.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2027-01-10T02:00:00Z');
const REASON = 'Agreed with the seller by phone.';
const RATE = 'commission-rate';
const HOLD = 'payout-hold-carrier';
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);
const [SELLER, OTHER] = [id<'Seller'>(0x51), id<'Seller'>(0x52)];
const REQUEST = id<'SystemRequest'>(0x5e1);

describe.each(TEST_MARKETS)("a seller's own commission rate in market %s", (code) => {
  const market = testMarketContext(code, 'default');
  const policy = new ConfigCommissionPolicy(markets, new FakeTaxTopics());
  const { timeZone, currency } = policy.settings(market)!;
  const { generalRateBps: general, exclusiveRule } = policy.firstValues(market)!;
  const rule = exclusiveRule!;
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const admin = testCallContext(
    market,
    testAuthenticatedActor(market, {
      ...{ population: 'admin', accountId: ADMIN, sellerId: null },
      sessionId: id<'Session'>(0x61),
    }),
    'seller-rate-ab',
  );
  const system = testCallContext(market, 'system', 'seller-rate-sy');

  let clock: FixedClock;
  let audit: AuditEntry[];
  let stores: ReturnType<typeof payoutStores>;
  let review: RecordingReview;
  let deps: CommissionPayoutsDependencies & AnnouncementDependencies;

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    clock = new FixedClock(T0);
    audit = [];
    stores = payoutStores(new ConfigPayoutTermsPolicy(markets));
    review = new RecordingReview().review('money', 'low');
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      ledger: {} as never,
      documents: {} as never,
      commissionTax: new FakeCommissionTax(),
      marketCommission: new MarketCommissionReader(policy, stores.marketNumbers),
      versions: new MemoryCommissionVersions(),
      differences: new MemoryCategoryDifferences(),
      policy,
      ...stores,
      sellers: {
        exists: () => Promise.resolve(true),
        inPayoutReview: () => Promise.resolve(false),
      },
      authorisation: { check: () => Promise.resolve({ allowed: true }) },
      names: { namesOf: () => Promise.resolve(new Map([[ADMIN as string, 'Sara']])) },
      audit: {
        record: (_context: CallContext, entry: AuditEntry) => {
          audit.push(entry);
          return Promise.resolve();
        },
      },
      review,
      ids: new SequenceIdGenerator(clock),
      clock,
    };
  });

  afterEach(() => jest.restoreAllMocks());

  const dayIn = (days: number) =>
    clock.now().toZonedDateTimeISO(timeZone).toPlainDate().add({ days }).toString();
  const midnight = (day: string) =>
    Temporal.PlainDate.from(day).toZonedDateTime(timeZone).toInstant();
  const invalid = (path: string, issue: string) =>
    err({ code: 'validation.failed', fields: [{ path, code: issue }] });
  const value = async <T>(
    work: Promise<
      { readonly ok: true; readonly value: T } | { readonly ok: false; error: unknown }
    >,
  ): Promise<T> => {
    const result = await work;
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const change = (over: object = {}) => ({
    ...{ sellerId: SELLER, number: general - 300, startsOn: dayIn(40), followsId: null },
    ...{ reason: REASON, ...over },
  });
  const view = () => value(new ViewCommissionRate(gate, deps).execute(admin, { sellerId: SELLER }));
  const show = (over: object = {}) =>
    new PreviewSellerRate(gate, deps).execute(admin, change(over));
  const schedule = (over: object = {}) =>
    new ScheduleSellerRate(gate, deps).execute(admin, change(over));
  const scheduled = async (over: object = {}) => (await value(schedule(over))).id;
  const cancel = (versionId: unknown) =>
    new CancelSellerRate(gate, deps).execute(admin, {
      ...{ sellerId: SELLER, versionId, reason: REASON },
    });
  /** A rate the seller had before anything here was decided. */
  const had = (number: number) => {
    stores.sellerSettings.put(market, SELLER, { [RATE]: number });
    return stores.sellerSettings.rows.at(-1)!.id;
  };
  const generalRises = (number: number, startsAt: Temporal.Instant) => {
    stores.marketNumbers.stored = {
      generalRate: [
        { startsAt: null, value: general },
        { startsAt, value: number },
      ],
      exclusiveRule: [],
    };
  };
  const due = () => value(new DueCommissionAnnouncements(gate, deps).execute(system, {}));

  it('shows what the seller pays, what it would pay without its own rate, and for its own customers', async () => {
    expect(await view()).toMatchObject({
      ...{ sellerId: SELLER, rateBps: general, source: 'market', marketRateBps: general },
      ...{ exclusive: rule, currency, timeZone, versions: [] },
      setting: { setting: RATE, own: null, market: general, range: { min: 0, max: MAX_RATE_BPS } },
    });
    const versionId = had(0);
    generalRises(general + 100, midnight(dayIn(50)));
    // Zero is a rate of its own, not "none"; the floor holds for an exclusive customer only.
    const own = await view();
    expect(own).toMatchObject({
      ...{ rateBps: 0, source: 'seller', marketRateBps: general, exclusive: { rateBps: 0 } },
      setting: { own: 0, versionId, next: null, marketNext: { number: general + 100 } },
    });
  });

  it('waits 72 hours when it is lower and 30 days when it is higher or another end of a lower rate', async () => {
    const early = invalid('startsOn', 'notice');
    expect(await schedule({ startsOn: null })).toEqual(early);
    expect(await schedule({ startsOn: dayIn(3) })).toEqual(early);
    expect(await value(show({ startsOn: dayIn(4) }))).toMatchObject({
      ...{ direction: 'better', noticeHours: 72, before: null, after: general - 300 },
      steps: [{ before: general, after: general - 300 }],
    });
    expect(await value(show({ number: general + 1 }))).toMatchObject({
      ...{ direction: 'worse', noticeHours: 720, earliestDay: dayIn(31) },
    });

    const followsId = had(general - 300);
    const back = { number: null, followsId };
    expect(await schedule({ ...back, startsOn: dayIn(30) })).toEqual(early);
    expect(await schedule({ ...back, startsOn: dayIn(31) })).toMatchObject({ ok: true });
  });

  it('counts the planned general rate in a return to it, and not one that may be cancelled', async () => {
    const followsId = had(general + 50);
    const back = { number: null, followsId };
    expect(await value(show(back))).toMatchObject({ direction: 'better', noticeHours: 72 });
    generalRises(general + 100, midnight(dayIn(50)));
    expect(await value(show(back))).toMatchObject({ direction: 'worse', noticeHours: 720 });

    // Lower only than the general rate that is planned; without that plan it would need 30 days.
    generalRises(general + 100, midnight(dayIn(35)));
    stores.sellerSettings.rows = [];
    const pending = err({ code: 'commission-payouts.market-change-pending' });
    expect(await schedule({ number: general + 50 })).toEqual(pending);
  });

  describe('while a category has a commission difference', () => {
    const DATES = '01990000-0000-7000-8000-0000000000c1' as Id<'Category'>;
    beforeEach(() => {
      stores.marketNumbers.differences = new Map([[DATES, [{ startsAt: null, value: -500 }]]]);
    });

    it('takes the strictest wait: lower than the general rate, higher than in that category', async () => {
      expect(await value(show())).toMatchObject({
        ...{ direction: 'worse', noticeHours: 720, categoriesDiffer: true },
        // What is shown stays the general rate.
        steps: [{ before: general, after: general - 300 }],
      });
      expect(await value(show({ number: general - 500 }))).toMatchObject({ direction: 'better' });
      expect((await view()).setting.categoriesDiffer).toBe(true);
    });

    it('tells the seller of its own rate, also when it is the general one', async () => {
      const versionId = await scheduled({ number: general });
      expect(await due()).toMatchObject([
        {
          ...{ versionId, moment: 'scheduled', startsAt: midnight(dayIn(40)) },
          ...{ before: { rateBps: general }, after: { rateBps: general } },
          byCategory: { before: true, after: false },
        },
      ]);
    });
  });

  it('refuses a rate over the most a seller may pay, no rate, no reason and an older state', async () => {
    const cases: readonly (readonly [object, string, string])[] = [
      [{ number: MAX_RATE_BPS + 1 }, 'number', 'range'],
      [{ number: -1 }, 'number', 'range'],
      [{ number: 12.5 }, 'number', 'range'],
      [{ number: '900' }, 'number', 'range'],
      [{ number: null }, 'number', 'unchanged'],
      [{ reason: 'short' }, 'reason', 'length'],
    ];
    for (const [over, path, issue] of cases) {
      expect(await schedule(over)).toEqual(invalid(path, issue));
    }
    had(900);
    expect(await schedule()).toEqual(err({ code: 'commission-payouts.version-conflict' }));
    expect([audit, review.opened]).toEqual([[], []]);
  });

  it('spends its own code for exactly this change, and opens a review of the rate', async () => {
    const { subject } = await value(show());
    const subjects = [subject];
    for (const over of [
      { sellerId: OTHER },
      { number: general - 301 },
      { number: null, followsId: undefined },
      { startsOn: dayIn(41) },
    ]) {
      const other = await show(over);
      if (other.ok) subjects.push(other.value.subject);
    }
    expect(new Set(subjects).size).toBe(4);

    const versionId = await scheduled();
    expect(stores.stepUp.spent).toEqual([COMMISSION_PAYOUTS_RATE_EDIT.key]);
    expect(stores.stepUp.subjects).toEqual([subject]);
    expect(review.opened).toMatchObject([
      {
        ...{ subjectKind: COMMISSION_RATE_SUBJECT_KIND, subjectRef: SELLER, risk: 'high' },
        ...{ before: { rateBps: null }, after: { rateBps: general - 300, id: versionId } },
        note: REASON,
      },
    ]);
    expect(audit).toMatchObject([
      {
        action: 'commission-payouts.seller-setting.schedule',
        before: { number: null },
        after: { sellerId: SELLER, setting: RATE, number: general - 300, worseForSeller: false },
      },
    ]);
    expect(stores.outbox.events.map(({ payload }) => payload)).toEqual([
      { versionId, sellerId: SELLER, setting: RATE, decision: 'scheduled' },
    ]);
  });

  it('never touches a payout term, nor is touched by who may change those', async () => {
    const rate = await scheduled({ setting: HOLD });
    expect(stores.sellerSettings.rows.map(({ setting }) => setting)).toEqual([RATE, RATE]);
    const hold = await value(
      new ScheduleSellerSetting(gate, deps).execute(admin, {
        ...change({ setting: HOLD, number: 60 }),
      }),
    );
    const unknown = err({ code: 'commission-payouts.seller-setting-not-found' });
    expect(await cancel(hold.id)).toEqual(unknown);
    expect(
      await new CancelSellerSetting(gate, deps).execute(admin, {
        ...{ sellerId: SELLER, versionId: rate, reason: REASON },
      }),
    ).toEqual(unknown);
    expect((await view()).versions.map((version) => version.id)).toEqual([rate]);
    expect(await cancel(rate)).toEqual(ok({ id: rate }));
    expect(review.closed).toMatchObject([
      { subjectKind: COMMISSION_RATE_SUBJECT_KIND, subjectRef: SELLER, changeId: rate },
    ]);
  });

  it('may start at once when the seller pays the same, with its code and its review', async () => {
    expect(await value(show({ number: general, startsOn: null }))).toMatchObject({
      ...{ direction: 'same', noticeHours: 0, atOnce: true },
    });
    expect(await schedule({ number: general, startsOn: null })).toMatchObject({ ok: true });
    expect(review.opened).toHaveLength(1);
  });

  describe('that keeps a planned rise of the general rate from the seller', () => {
    const pending = err({ code: 'commission-payouts.market-change-pending' });
    const revert = () => {
      const { subjectRef, before, after } = review.opened.at(-1)!;
      return new SellerSettingReverter(
        COMMISSION_RATE_SCOPE,
        ScheduleSellerRate.access,
        deps,
      ).revert(admin, { requestId: REQUEST, subjectRef, before, after });
    };
    const waiting = () => stores.sellerSettings.rows.at(-1)!.cancelled === null;

    it('stays while the rise is less than 30 days away', async () => {
      const id = await scheduled({ startsOn: dayIn(20) });
      const rise = midnight(dayIn(31));
      generalRises(general + 500, rise);
      clock.set(rise.subtract({ hours: 719 }));
      expect(await cancel(id)).toEqual(pending);
      expect(await revert()).toBe('other-change-waits');
      expect(waiting()).toBe(true);
      expect(review.closed).toEqual([]);
      // The rise is cancelled first: nothing holds the seller's change any more.
      stores.marketNumbers.stored = {
        generalRate: [{ startsAt: null, value: general }],
        exclusiveRule: [],
      };
      expect(await cancel(id)).toEqual(ok({ id }));
    });

    it('may go with the whole notice left, or when the rise is no worse for the seller', async () => {
      const id = await scheduled({ startsOn: dayIn(20) });
      const rise = midnight(dayIn(31));
      generalRises(general + 500, rise);
      clock.set(rise.subtract({ hours: 720 }));
      expect(await cancel(id)).toEqual(ok({ id }));

      stores.sellerSettings.rows = [];
      await scheduled({ startsOn: dayIn(20) });
      generalRises(general - 100, midnight(dayIn(25)));
      expect(await revert()).toBe('reverted');
    });

    it('can always be taken away when the seller was told of the rise before it', async () => {
      const rise = midnight(dayIn(31));
      const decided = (decidedAt: Temporal.Instant) => {
        stores.marketNumbers.stored = {
          generalRate: [
            { startsAt: null, value: general },
            { startsAt: rise, value: general + 500, decidedAt },
          ],
          exclusiveRule: [],
        };
      };
      const start = clock.now();
      clock.set(start.add({ hours: 24 * 5 }));
      const id = await scheduled({ number: 0, startsOn: dayIn(4) });
      // Minutes before the seller's own change: the notice may not have gone out.
      decided(clock.now().subtract({ minutes: 10 }));
      expect(await cancel(id)).toEqual(pending);
      decided(start);
      expect(await revert()).toBe('reverted');
    });

    it('may go when it starts after the rise, which the seller was told of', async () => {
      const id = await scheduled({ startsOn: dayIn(20) });
      generalRises(general + 500, midnight(dayIn(10)));
      expect(await cancel(id)).toEqual(ok({ id }));
    });
  });

  describe('taken back in System requests', () => {
    const reverter = () =>
      new SellerSettingReverter(COMMISSION_RATE_SCOPE, ScheduleSellerRate.access, deps);
    const request = (over: object = {}): RevertRequest => {
      const { subjectRef, before, after } = review.opened.at(-1)!;
      return { requestId: REQUEST, subjectRef, before, after, ...over };
    };

    it('is cancelled before its start, once', async () => {
      await scheduled();
      expect(await reverter().revert(admin, request())).toBe('reverted');
      expect((await view()).setting.next).toBeNull();
      expect(await reverter().revert(admin, request())).toBe('changed-since');
    });

    it('goes back after its start, 30 days later when that is a higher rate', async () => {
      await scheduled({ startsOn: dayIn(4) });
      clock.set(midnight(dayIn(4)));
      expect((await view()).rateBps).toBe(general - 300);
      expect(await reverter().revert(admin, request())).toBe('reverted');
      expect((await view()).setting.next).toMatchObject({
        ...{ number: null, startsAt: midnight(dayIn(31)), sellerTold: true },
      });
    });

    it('is gone for a request of before the rates had dates, another seller or a payout term', async () => {
      await scheduled();
      const old = { before: { rateBps: null }, after: { rateBps: general - 300 } };
      expect(await reverter().revert(admin, request(old))).toBe('gone');
      expect(await reverter().isInterested(admin, request(old))).toBe(false);
      expect(await reverter().revert(admin, request({ subjectRef: OTHER }))).toBe('gone');
      expect(await reverter().isInterested(admin, request())).toBe(true);
      const { id: hold } = await value(
        new ScheduleSellerSetting(gate, deps).execute(admin, change({ setting: HOLD, number: 60 })),
      );
      const after = { rateBps: 60, id: hold };
      expect(await reverter().revert(admin, request({ subjectRef: SELLER, after }))).toBe('gone');
    });
  });

  it('lists the sellers with a rate in force now, never one that waits or went back', async () => {
    const list = (sellerIds: readonly Id<'Seller'>[] | null) =>
      value(new ListOwnRates(gate, deps).execute(admin, sellerIds));
    await scheduled({ startsOn: dayIn(4) });
    expect((await list(null)).size).toBe(0);
    clock.set(midnight(dayIn(4)));
    expect(await list(null)).toEqual(new Map([[SELLER, general - 300]]));
    expect(await list([OTHER])).toEqual(new Map());
    expect(ListOwnRates.access.rule).toEqual({
      kind: 'permissions',
      allOf: [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key],
    });
  });

  describe('what the seller is told', () => {
    it('is a higher rate before it starts, in the numbers it really pays', async () => {
      const versionId = await scheduled({ number: general + 200 });
      const told = {
        ...{ versionId, sellerId: SELLER, setting: RATE, later: null },
        ...{ before: { rateBps: general }, after: { rateBps: general + 200 } },
      };
      expect(await due()).toMatchObject([{ ...told, moment: 'scheduled' }]);
      await cancel(versionId);
      expect(await due()).toMatchObject([{ ...told, moment: 'cancelled' }]);
    });

    it('is a lower rate once it is in force', async () => {
      const versionId = await scheduled({ startsOn: dayIn(4) });
      expect(await due()).toEqual([]);
      clock.set(midnight(dayIn(4)));
      expect(await due()).toMatchObject([
        { versionId, moment: 'started', after: { rateBps: general - 300 } },
      ]);
      const run = () => new RecordMarketCommissionStarts(gate, deps).execute(system, {});
      expect(await run()).toEqual(ok({ recorded: 1 }));
      expect(audit.at(-1)).toMatchObject({
        action: 'commission-payouts.seller-setting.start',
        after: { sellerId: SELLER, setting: RATE, number: general - 300 },
      });
    });
  });
});
