import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';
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
import { RecordingDocumentTasks } from '../../../../test/support/commission-document-fakes';
import { payoutStores } from '../../../../test/support/commission-payouts-fakes';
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
import type { AuthorisationCheck } from '../../../platform/authz';
import type { RevertRequest } from '../../../platform/change-review/change-review';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { COMMISSION_PAYOUTS_PAYOUT_TERMS_EDIT } from '../contracts/permissions';
import { COMMISSION_PAYOUTS_AUDIT_ACTIONS } from '../domain/audit';
import { firstPayoutNumbers } from '../domain/payout-settings';
import { ConfigCommissionPolicy } from '../infrastructure/config-commission-policy';
import { ConfigPayoutTermsPolicy } from '../infrastructure/config-payout-terms-policy';
import type { CommissionPayoutsDependencies } from './commission-payouts-dependencies';
import type { AnnouncementDependencies } from './market-commission-announcements';
import { PAYOUT_TERMS_SUBJECT_KIND } from './money-review';
import { SellerSettingReverter } from './money-reverters';
import { PAYOUT_TERMS_SCOPE } from './seller-setting-scope';
import { CancelSellerSetting } from './use-cases/cancel-seller-setting.use-case';
import { DueCommissionAnnouncements } from './use-cases/due-commission-announcements.use-case';
import { PreviewSellerSetting } from './use-cases/preview-seller-setting.use-case';
import { RecordMarketCommissionStarts } from './use-cases/record-market-commission-starts.use-case';
import { ScheduleSellerSetting } from './use-cases/schedule-seller-setting.use-case';
import { ViewSellerPayoutTerms } from './use-cases/view-seller-payout-terms.use-case';

// One seller's own payout terms with a start (ADR-0077, PR 3) on both Market fixtures: how long a change
// waits, what the two-step code is bound to, the review and its way back, and what the seller is told. The
// table's own guards are in the database spec.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2027-01-10T02:00:00Z');
const REASON = 'Agreed with the seller by phone.';
const HOLD = 'payout-hold-carrier';
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);
const [SELLER, OTHER, GHOST] = [id<'Seller'>(0x51), id<'Seller'>(0x52), id<'Seller'>(0x5f)];
const REQUEST = id<'SystemRequest'>(0x5e1);

describe.each(TEST_MARKETS)("a seller's own payout terms in market %s", (code) => {
  const market = testMarketContext(code, 'default');
  const policy = new ConfigCommissionPolicy(markets, new FakeTaxTopics());
  const { timeZone, currency } = policy.settings(market)!;
  const config = markets.get(market.marketId).commissionPayouts!.payoutTerms!;
  const first = firstPayoutNumbers(config)!;
  const hold = first[HOLD];
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const person = (population: 'admin' | 'seller') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: ADMIN,
        sessionId: id<'Session'>(0x61),
        sellerId: population === 'seller' ? SELLER : null,
      }),
      'seller-setting-ab',
    );
  const admin = person('admin');
  const actingAs = {
    ...admin,
    actor: { ...admin.actor, actingAs: { adminAccountId: ADMIN } },
  } as unknown as CallContext;
  const system = testCallContext(market, 'system', 'seller-setting-sy');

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
      documents: new RecordingDocumentTasks(),
      marketCommission: { differences: () => Promise.resolve(new Map()) } as never,
      commissionTax: {} as never,
      versions: new MemoryCommissionVersions(),
      differences: new MemoryCategoryDifferences(),
      policy,
      ...stores,
      sellers: {
        inPayoutReview: () => Promise.resolve(false),
        exists: (_context: CallContext, sellerId: Id<'Seller'>) =>
          Promise.resolve(sellerId !== GHOST),
      },
      authorisation: { check: () => Promise.resolve({ allowed: true }) },
      names: { namesOf: () => Promise.resolve(new Map([[ADMIN as string, 'Sara']])) },
      audit: {
        record: (_context: CallContext, entry: AuditEntry) => {
          const known = COMMISSION_PAYOUTS_AUDIT_ACTIONS.some((a) => a.action === entry.action);
          if (!known) throw new Error(`audit: unknown action ${entry.action}`);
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
  const change = (over: object = {}) => ({
    ...{ sellerId: SELLER, setting: HOLD, number: hold + 5, startsOn: dayIn(40), followsId: null },
    ...over,
  });
  const view = (context = admin, sellerId: unknown = SELLER) =>
    new ViewSellerPayoutTerms(gate, deps).execute(context, { sellerId });
  const viewed = async () => {
    const result = await view();
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };
  const ofHold = async () => (await viewed()).settings.find(({ setting }) => setting === HOLD)!;
  const show = (over: object = {}, context = admin) =>
    new PreviewSellerSetting(gate, deps).execute(context, change(over));
  const shown = async (over: object = {}) => {
    const result = await show(over);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const schedule = (over: object = {}, context = admin) =>
    new ScheduleSellerSetting(gate, deps).execute(context, {
      ...change(over),
      reason: REASON,
      ...over,
    });
  const scheduled = async (over: object = {}) => {
    const result = await schedule(over);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value.id;
  };
  const cancel = (versionId: unknown, over: object = {}, context = admin) =>
    new CancelSellerSetting(gate, deps).execute(context, {
      ...{ sellerId: SELLER, versionId, reason: REASON },
      ...over,
    });
  const invalid = (path: string, issue: string) =>
    err({ code: 'validation.failed', fields: [{ path, code: issue }] });
  const decisions = () => stores.outbox.events.map(({ payload }) => payload);
  const due = async () => {
    const result = await new DueCommissionAnnouncements(gate, deps).execute(system, {});
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };

  it("shows the Market's values until the seller has its own", async () => {
    const now = await viewed();
    expect(now).toMatchObject({ sellerId: SELLER, currency, timeZone, versions: [] });
    expect(
      now.settings.map(({ setting, own, market: general }) => [setting, own, general]),
    ).toEqual(Object.entries(first).map(([setting, number]) => [setting, null, number]));
    expect(await ofHold()).toMatchObject({ range: { min: 7, max: 60 }, versionId: null });
    const minimum = now.settings.find(({ setting }) => setting === 'payout-minimum');
    expect(minimum?.range.max).toBe(config.minimumMinorCap);
  });

  it('waits 30 days when it is worse, 72 hours when better, and else starts at once', async () => {
    const early = invalid('startsOn', 'notice');
    expect(await schedule({ startsOn: dayIn(30) })).toEqual(early);
    expect(await schedule({ startsOn: null })).toEqual(early);
    expect(await shown({ startsOn: dayIn(3) })).toMatchObject({
      ...{ direction: 'worse', noticeHours: 720, tooEarly: true, earliestDay: dayIn(31) },
      ...{ before: null, after: hold + 5, atOnce: false, currency, timeZone },
      steps: [{ startsAt: midnight(dayIn(3)), before: hold, after: hold + 5 }],
    });
    expect(await schedule({ startsOn: dayIn(31) })).toMatchObject({ ok: true });

    // Paid without an admin again: another admin has 72 hours to stop it.
    stores.sellerSettings.put(market, SELLER, { 'payout-approval': 1 });
    const followsId = stores.sellerSettings.rows.at(-1)!.id;
    const auto = { setting: 'payout-approval', number: 0, followsId };
    expect(await schedule({ ...auto, startsOn: null })).toEqual(early);
    expect(await schedule({ ...auto, startsOn: dayIn(3) })).toEqual(early);
    expect(await schedule({ ...auto, startsOn: dayIn(4) })).toMatchObject({ ok: true });

    const manual = { sellerId: OTHER, setting: 'payout-approval', number: 1, startsOn: null };
    const versionId = await scheduled(manual);
    const stored = stores.sellerSettings.rows.find((row) => row.id === versionId)!;
    expect(Temporal.Instant.compare(stored.startsAt!, T0)).toBe(1);
    expect(stored.startsAt!.since(T0).total('seconds')).toBeLessThanOrEqual(120);
  });

  it('counts a return to the Market as what the Market has and will have then', async () => {
    stores.sellerSettings.put(market, SELLER, { [HOLD]: hold + 5 });
    const followsId = stores.sellerSettings.rows[0]!.id;
    const back = { number: null, followsId };
    expect(await shown(back)).toMatchObject({ direction: 'better', noticeHours: 72 });
    // The Market itself holds longer from day 50 on: the return is worse from then on.
    stores.marketNumbers.payout = {
      [HOLD]: [
        { startsAt: null, value: hold },
        { startsAt: midnight(dayIn(50)), value: hold + 9 },
      ],
    };
    expect(await shown(back)).toMatchObject({
      ...{ direction: 'worse', noticeHours: 720 },
      steps: [
        { before: hold + 5, after: hold },
        { before: hold + 5, after: hold + 9 },
      ],
    });
  });

  it('does not decide on a change of the Market that may still be cancelled', async () => {
    // Harmless only because the Market's hold grows before: without that it would need 30 days.
    stores.marketNumbers.payout = {
      [HOLD]: [
        { startsAt: null, value: hold },
        { startsAt: midnight(dayIn(35)), value: hold + 9 },
      ],
    };
    const pending = err({ code: 'commission-payouts.market-change-pending' });
    expect(await show({ number: hold + 5, startsOn: dayIn(40) })).toEqual(pending);
    expect(await schedule({ number: hold + 5, startsOn: dayIn(40) })).toEqual(pending);
  });

  it('stores the Market as the value before, audits, tells the admins and opens a review', async () => {
    const { subject } = await shown();
    const result = await schedule();
    expect(result).toMatchObject({ ok: true, value: { request: { number: 1 } } });
    const [before, version] = stores.sellerSettings.rows;
    expect(before).toMatchObject({ number: null, startsAt: null, reason: null });
    expect(version).toMatchObject({
      ...{ sellerId: SELLER, number: hold + 5, startsAt: midnight(dayIn(40)), noticeHours: 720 },
      ...{ supersedesId: before!.id, scheduledBy: ADMIN, reason: REASON },
    });
    expect(audit).toMatchObject([
      {
        action: 'commission-payouts.seller-setting.schedule',
        before: { number: null },
        after: { sellerId: SELLER, setting: HOLD, number: hold + 5, worseForSeller: true },
      },
    ]);
    expect(JSON.stringify(audit)).not.toContain(REASON);
    expect(decisions()).toEqual([
      { versionId: version!.id, sellerId: SELLER, setting: HOLD, decision: 'scheduled' },
    ]);
    expect(stores.stepUp.spent).toEqual([COMMISSION_PAYOUTS_PAYOUT_TERMS_EDIT.key]);
    expect(stores.stepUp.subjects).toEqual([subject]);
    expect(review.opened).toMatchObject([
      {
        ...{ subjectKind: PAYOUT_TERMS_SUBJECT_KIND, subjectRef: `${SELLER}:${HOLD}` },
        ...{ before: { setting: HOLD, number: null }, after: { number: hold + 5 } },
        ...{ note: REASON, risk: 'high' },
      },
    ]);
  });

  it('asks for another code for another seller, value, start or version', async () => {
    const subjects = [
      (await shown()).subject,
      (await shown({ sellerId: OTHER })).subject,
      (await shown({ number: hold + 6 })).subject,
      (await shown({ startsOn: dayIn(41) })).subject,
      (await shown({ setting: 'payout-hold-seller-click', number: 60 })).subject,
    ];
    stores.sellerSettings.put(market, SELLER, { [HOLD]: null });
    subjects.push((await shown({ followsId: stores.sellerSettings.rows[0]!.id })).subject);
    expect(new Set(subjects).size).toBe(6);
  });

  it('refuses what is no change, no value, no start, no reason or no setting', async () => {
    const cases: readonly (readonly [object, string, string])[] = [
      [{ number: null }, 'number', 'unchanged'],
      [{ number: 6 }, 'number', 'range'],
      [{ number: 61 }, 'number', 'range'],
      [{ number: '9' }, 'number', 'range'],
      [{ setting: 'payout-minimum', number: config.minimumMinorCap + 1 }, 'number', 'range'],
      [{ startsOn: '2027-02-30' }, 'startsOn', 'format'],
      [{ setting: 'general-rate' }, 'setting', 'value'],
      // It has its own permission, code and routes.
      [{ setting: 'commission-rate', number: 1000 }, 'setting', 'value'],
      [{ followsId: undefined }, 'followsId', 'format'],
      [{ reason: 'short' }, 'reason', 'length'],
      [{ sellerId: 'nobody' }, 'sellerId', 'format'],
    ];
    for (const [over, path, issue] of cases) {
      expect(await schedule(over)).toEqual(invalid(path, issue));
    }
    expect([stores.sellerSettings.rows, audit, review.opened]).toEqual([[], [], []]);
  });

  it('holds one waiting change of a setting and refuses who saw an older state', async () => {
    const versionId = await scheduled();
    const pending = err({ code: 'commission-payouts.seller-setting-pending' });
    expect(await schedule()).toEqual(pending);
    // Another setting, or another seller, is not in its way.
    expect(await schedule({ sellerId: OTHER })).toMatchObject({ ok: true });
    clock.set(midnight(dayIn(40)));
    const stale = err({ code: 'commission-payouts.version-conflict' });
    expect(await schedule({ number: hold + 6 })).toEqual(stale);
    expect(await schedule({ number: hold + 6, followsId: versionId })).toMatchObject({ ok: true });
  });

  it('writes nothing of a decision without the code given for it', async () => {
    const refused = { code: 'second-factor.required' } as const;
    deps = { ...deps, stepUp: { consume: () => Promise.resolve(err(refused)) } as never };
    expect(await schedule()).toMatchObject({ ok: false, error: refused });
    expect([audit, decisions(), review.opened]).toEqual([[], [], []]);
  });

  it('cancels a waiting change once, with its own code, and not a started one', async () => {
    const versionId = await scheduled();
    const unknown = err({ code: 'commission-payouts.seller-setting-not-found' });
    expect(await cancel(versionId, { sellerId: OTHER })).toEqual(unknown);
    expect(await cancel(stores.sellerSettings.rows[0]!.id)).toEqual(unknown);
    expect(await cancel('nothing')).toEqual(unknown);
    expect(await cancel(versionId)).toEqual(ok({ id: versionId }));
    expect(stores.stepUp.subjects.at(-1)).toBe(`cancel:${versionId}`);
    expect(audit.at(-1)).toMatchObject({ before: { number: hold + 5 } });
    expect(decisions().at(-1)).toMatchObject({ versionId, decision: 'cancelled' });
    expect(await cancel(versionId)).toEqual(err({ code: 'commission-payouts.version-conflict' }));

    const again = await scheduled({ followsId: stores.sellerSettings.rows[0]!.id });
    clock.set(midnight(dayIn(40)).subtract({ minutes: 2 }));
    expect(await cancel(again)).toEqual(err({ code: 'commission-payouts.seller-setting-started' }));
    expect(await ofHold()).toMatchObject({
      own: null,
      next: { id: again, cancellable: false, sellerTold: true },
    });
    expect((await viewed()).versions).toMatchObject([
      { id: again, state: 'scheduled', scheduledBy: 'Sara' },
      { id: versionId, state: 'cancelled', cancelled: { by: 'Sara', reason: REASON } },
    ]);
  });

  it('ends the review of a change it cancels, and reviews what stays when no review held it', async () => {
    const versionId = await scheduled({ setting: 'payout-approval', number: 1, startsOn: null });
    clock.advance(Temporal.Duration.from({ hours: 1 }));
    const over = { setting: 'payout-approval', number: 0, followsId: versionId };
    const next = await scheduled(over);
    expect(await cancel(next)).toEqual(ok({ id: next }));
    const subjectRef = `${SELLER}:payout-approval`;
    expect(review.closed).toEqual([
      { subjectKind: PAYOUT_TERMS_SUBJECT_KIND, subjectRef, changeId: next, reason: REASON },
    ]);
    expect(review.opened).toHaveLength(2);

    // As the change that takes a rejected value back: nobody reviews it, so its end is reviewed.
    review.opened.length = 0;
    const silent = new RecordingReview().review('money', 'low');
    deps = { ...deps, review: silent };
    const taken = await scheduled(over);
    silent.opened.length = 0;
    expect(await cancel(taken)).toEqual(ok({ id: taken }));
    expect(silent.closed).toEqual([]);
    expect(silent.opened).toMatchObject([
      {
        ...{ subjectRef, note: REASON, risk: 'high', before: { number: null } },
        after: { number: 1, id: versionId },
      },
    ]);
    // What the seller had before anybody decided is nothing to review.
    silent.opened.length = 0;
    const other = await scheduled({ sellerId: OTHER });
    silent.opened.length = 0;
    expect(await cancel(other, { sellerId: OTHER })).toMatchObject({ ok: true });
    expect(silent.opened).toEqual([]);
  });

  it('looks at the seller again no later than another payout time starts', async () => {
    const cursorOf = (sellerId: Id<'Seller'>) => stores.cursors.find(market, sellerId);
    const nextSlotAt = midnight(dayIn(60));
    for (const sellerId of [SELLER, OTHER]) {
      await stores.cursors.ensure(market, sellerId, T0);
      const update = { lastSlotAt: T0, zone: timeZone, blockReason: null, evaluatedAt: T0 };
      await stores.cursors.save(market, sellerId, { ...update, nextSlotAt }, T0);
    }
    await scheduled();
    expect(await cursorOf(SELLER)).toMatchObject({ nextSlotAt });
    await scheduled({ setting: 'payout-time', number: first['payout-time'] + 30 });
    expect(await cursorOf(SELLER)).toMatchObject({ nextSlotAt: midnight(dayIn(40)), version: 2 });
    expect(await cursorOf(OTHER)).toMatchObject({ nextSlotAt, version: 1 });
  });

  it('is only for admins, and never for a session as a seller, before anything is read', async () => {
    const reading = jest.spyOn(stores.sellerSettings, 'live');
    const seller = jest.spyOn(deps.sellers, 'exists');
    for (const context of [person('seller'), actingAs, system]) {
      expect(await view(context)).toMatchObject({ ok: false });
      expect(await show({}, context)).toMatchObject({ ok: false });
      expect(await schedule({}, context)).toMatchObject({ ok: false });
      expect(await cancel(id(1), {}, context)).toMatchObject({ ok: false });
    }
    expect(await view(actingAs)).toEqual(err({ code: 'access.denied' }));
    expect(reading).not.toHaveBeenCalled();
    expect(seller).not.toHaveBeenCalled();
  });

  it('answers the same for an unknown seller, and unavailable when a read fails', async () => {
    const notFound = err({ code: 'commission-payouts.seller-not-found' });
    expect(await view(admin, GHOST)).toEqual(notFound);
    expect(await schedule({ sellerId: GHOST })).toEqual(notFound);
    expect(await cancel(id(1), { sellerId: GHOST })).toEqual(notFound);
    jest.spyOn(stores.sellerSettings, 'live').mockRejectedValue(new Error('down'));
    const unavailable = err({ code: 'commission-payouts.unavailable' });
    expect(await view()).toEqual(unavailable);
    expect(await schedule()).toEqual(unavailable);
  });

  describe('taken back in System requests', () => {
    const revert = (over: object = {}) => {
      const { subjectRef, before, after } = review.opened.at(-1)!;
      return new SellerSettingReverter(
        PAYOUT_TERMS_SCOPE,
        ScheduleSellerSetting.access,
        deps,
      ).revert(admin, {
        ...{ requestId: REQUEST, subjectRef, before, after },
        ...over,
      });
    };
    const live = () =>
      stores.sellerSettings.rows
        .filter(({ cancelled, startsAt }) => cancelled === null && startsAt !== null)
        .map(({ number, startsAt, noticeHours }) => ({ number, startsAt, noticeHours }));

    it('is cancelled before its start, once', async () => {
      const versionId = await scheduled();
      expect(await revert()).toBe('reverted');
      expect(live()).toEqual([]);
      expect(audit.at(-1)).toMatchObject({
        action: 'commission-payouts.seller-setting.reverted',
        after: { number: null, cancelled: true, requestId: REQUEST },
      });
      expect(decisions().at(-1)).toMatchObject({ versionId, decision: 'cancelled' });
      expect(await revert()).toBe('changed-since');
    });

    it('goes back after its start with the wait that any such change has', async () => {
      await scheduled();
      clock.set(midnight(dayIn(40)));
      expect(await revert()).toBe('reverted');
      // A shorter hold again: 72 hours, in which another admin can stop it.
      expect(live().at(-1)).toEqual({
        ...{ number: null, noticeHours: 72, startsAt: midnight(dayIn(4)) },
      });
      expect(review.opened).toHaveLength(1);
    });

    it('waits 30 days when going back is worse for the seller', async () => {
      stores.sellerSettings.put(market, SELLER, { [HOLD]: hold + 9 });
      const followsId = stores.sellerSettings.rows[0]!.id;
      await scheduled({ number: hold + 1, startsOn: dayIn(4), followsId });
      clock.set(midnight(dayIn(4)));
      expect(await revert()).toBe('reverted');
      expect(live().at(-1)).toMatchObject({
        ...{ number: hold + 9, noticeHours: 720, startsAt: midnight(dayIn(31)) },
      });
      expect((await due()).map(({ moment, sellerId }) => [moment, sellerId])).toContainEqual([
        'scheduled',
        SELLER,
      ]);
    });

    it('is asked again after the start when that is only two minutes away', async () => {
      await scheduled();
      clock.set(midnight(dayIn(40)).subtract({ minutes: 1 }));
      expect(await revert()).toBe('starting');
      expect(live()).toHaveLength(1);
    });

    it('needs the permission to change a payout term, and says no when that cannot be asked', async () => {
      const check = (authorisation: AuthorisationCheck['check']) =>
        new SellerSettingReverter(PAYOUT_TERMS_SCOPE, ScheduleSellerSetting.access, {
          ...deps,
          authorisation: { check: authorisation },
        }).check(admin);
      const asked: unknown[] = [];
      const answer =
        (allowed: boolean) => (_context: unknown, access: { readonly rule: unknown }) => {
          asked.push(access.rule);
          return Promise.resolve({ allowed } as never);
        };
      expect(await check(answer(true))).toBe('ok');
      expect(await check(answer(false))).toBe('not-permitted');
      expect(await check(() => Promise.reject(new Error('down')))).toBe('not-permitted');
      const rule = { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_PAYOUT_TERMS_EDIT.key] };
      expect(asked).toEqual([rule, rule]);
    });

    it('is not decided by whoever scheduled the value, whoever opened the request', async () => {
      await scheduled({ setting: 'payout-approval', number: 1, startsOn: null });
      const { after, before, subjectRef } = review.opened[0]!;
      const request = { requestId: REQUEST, after, before, subjectRef } as RevertRequest;
      const reverter = new SellerSettingReverter(
        PAYOUT_TERMS_SCOPE,
        ScheduleSellerSetting.access,
        deps,
      );
      const { accountId } = admin.actor as { readonly accountId: Id<'Account'> };
      expect(await reverter.isInterested(admin, request)).toBe(true);
      stores.sellerSettings.rows = stores.sellerSettings.rows.map((row) =>
        row.scheduledBy === accountId ? { ...row, scheduledBy: id<'Account'>(99) } : row,
      );
      expect(await reverter.isInterested(admin, request)).toBe(false);
      expect(await reverter.isInterested(admin, { ...request, after: {} })).toBe(false);
      // Theirs is the value that was taken back: a request about what stays would bring it back.
      const taken = stores.sellerSettings.rows.at(-1)!;
      stores.sellerSettings.rows = stores.sellerSettings.rows.map((row) =>
        row.id === taken.supersedesId ? { ...row, scheduledBy: accountId } : row,
      );
      expect(await reverter.isInterested(admin, { ...request, kept: true })).toBe(true);
      // An ordinary change over it may still be rejected by them.
      expect(await reverter.isInterested(admin, request)).toBe(false);
    });

    it('takes back a value that a withdrawn later change restored', async () => {
      const versionId = await scheduled({ setting: 'payout-approval', number: 1, startsOn: null });
      const first = review.opened[0]!;
      clock.advance(Temporal.Duration.from({ hours: 1 }));
      const over = { setting: 'payout-approval', number: 0, startsOn: dayIn(4) };
      await scheduled({ ...over, followsId: versionId });
      clock.set(midnight(dayIn(4)));
      expect(await revert()).toBe('reverted');
      // The approval of an admin is back, under another version, and its own review still counts.
      clock.advance(Temporal.Duration.from({ hours: 1 }));
      expect(await revert(first)).toBe('reverted');
      expect(live().at(-1)).toMatchObject({ number: null });
    });

    it('leaves a newer decision and what it cannot read alone', async () => {
      const versionId = await scheduled({ setting: 'payout-approval', number: 1, startsOn: null });
      const request = review.opened[0]!;
      clock.set(T0.add({ hours: 1 }));
      await scheduled({ setting: 'payout-approval', number: 0, followsId: versionId });
      expect(await revert(request)).toBe('changed-since');
      expect(await revert({ after: { terms: null }, before: { terms: null } })).toBe('gone');
      expect(await revert({ subjectRef: SELLER })).toBe('gone');
      await expect(
        new SellerSettingReverter(PAYOUT_TERMS_SCOPE, ScheduleSellerSetting.access, deps).revert(
          actingAs,
          { requestId: REQUEST } as never,
        ),
      ).rejects.toThrow('acting as themselves');
    });
  });

  describe('what the seller is told', () => {
    it('is a worse value until it starts, and its cancellation', async () => {
      const versionId = await scheduled();
      const told = { versionId, sellerId: SELLER, setting: HOLD, currency, timeZone, later: null };
      const values = { before: { number: hold }, after: { number: hold + 5 } };
      expect(await due()).toMatchObject([{ ...told, ...values, moment: 'scheduled' }]);
      clock.advance(Temporal.Duration.from({ hours: 24 * 20 }));
      expect(await due()).toMatchObject([{ ...told, moment: 'scheduled' }]);
      await cancel(versionId);
      expect(await due()).toMatchObject([{ ...told, ...values, moment: 'cancelled' }]);
      clock.advance(Temporal.Duration.from({ hours: 24 * 7 }));
      expect(await due()).toEqual([]);
    });

    it('is nothing about a cancellation that a newer change contradicts', async () => {
      await cancel(await scheduled());
      const again = await scheduled({
        ...{ followsId: stores.sellerSettings.rows[0]!.id, number: hold + 6 },
      });
      expect(await due()).toMatchObject([{ versionId: again, moment: 'scheduled' }]);
    });

    it('is anything else once it is in force, and nothing when the number stays the same', async () => {
      const versionId = await scheduled({
        ...{ setting: 'payout-minimum', number: first['payout-minimum'] - 1, startsOn: null },
      });
      // The Market's own value written down for this seller.
      await scheduled({ setting: 'payout-time', number: first['payout-time'], startsOn: null });
      expect(await due()).toEqual([]);
      clock.advance(Temporal.Duration.from({ minutes: 3 }));
      expect(await due()).toMatchObject([
        { versionId, moment: 'started', after: { number: first['payout-minimum'] - 1 } },
      ]);
    });

    it('says what a planned change of the Market makes of a return to its value', async () => {
      stores.sellerSettings.put(market, SELLER, { [HOLD]: hold + 5 });
      const startsAt = midnight(dayIn(50));
      stores.marketNumbers.payout = {
        [HOLD]: [
          { startsAt: null, value: hold },
          { startsAt, value: hold + 9 },
        ],
      };
      await scheduled({ number: null, followsId: stores.sellerSettings.rows[0]!.id });
      expect(await due()).toMatchObject([
        {
          ...{ moment: 'scheduled', before: { number: hold + 5 }, after: { number: hold } },
          later: { value: { number: hold + 9 }, startsAt },
        },
      ]);
    });
  });

  it('records a start once, with its audit row and the alert of the admins', async () => {
    const run = () => new RecordMarketCommissionStarts(gate, deps).execute(system, {});
    const versionId = await scheduled();
    expect(await run()).toEqual(ok({ recorded: 0 }));
    clock.set(midnight(dayIn(40)));
    expect(await run()).toEqual(ok({ recorded: 1 }));
    expect(await run()).toEqual(ok({ recorded: 0 }));
    expect(audit.at(-1)).toMatchObject({
      action: 'commission-payouts.seller-setting.start',
      after: { sellerId: SELLER, number: hold + 5 },
    });
    expect(decisions().at(-1)).toMatchObject({ versionId, decision: 'started' });
    expect(await ofHold()).toMatchObject({ own: hold + 5, versionId, next: null });
  });
});
