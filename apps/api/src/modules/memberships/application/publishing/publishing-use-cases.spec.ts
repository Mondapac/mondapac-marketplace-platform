import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import type {
  AppliedChange,
  RevertRequest,
} from '../../../../platform/change-review/change-review';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { plainContent, type DraftContent } from '../../domain/version-content';
import { ConfigMarketFacts } from '../../infrastructure/config-market-facts';
import type { ProgramRecord } from '../ports/plan-builder.repository';
import { InMemoryMembers } from '../testing/in-memory-members';
import { InMemoryMemberships } from '../testing/in-memory-memberships';
import { InMemoryPlanBuilder } from '../testing/in-memory-plan-builder';
import { InMemoryPlanSchedules } from '../testing/in-memory-plan-schedules';
import { PurchaseLedger } from '../testing/purchase-ledger';
import { CancelPlanSchedule } from '../use-cases/cancel-plan-schedule.use-case';
import { ChangeProgramStatus } from '../use-cases/change-program-status.use-case';
import { CheckPlanPublish } from '../use-cases/check-plan-publish.use-case';
import { ComparePlanVersions } from '../use-cases/compare-plan-versions.use-case';
import { EstimatePlan } from '../use-cases/estimate-plan.use-case';
import { ListPlanVersions } from '../use-cases/list-plan-versions.use-case';
import { PublishPlan } from '../use-cases/publish-plan.use-case';
import { RestorePlanVersion } from '../use-cases/restore-plan-version.use-case';
import { RunPlanSchedules } from '../use-cases/run-plan-schedules.use-case';
import { SavePlanDraft } from '../use-cases/save-plan-draft.use-case';
import { SeedSellerPlans } from '../use-cases/seed-seller-plans.use-case';
import { PlanPublishReverter, ProgramStatusReverter } from './plan-reverters';
import type { PublishingDependencies } from './publishing-dependencies';
import { FakeTaxTopics } from '../../../../../test/support/fake-tax-topics';

// Publishing plans (build PR 0.4) in both Market fixtures, with the stores in memory: what is
// refused before the two-step code is spent, the schedule's start and return, the notice, the
// review by a second person, and what turning a program on asks for.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-24T09:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);
const PHOTOS = (cutoutsPerMonth: number) => ({
  key: 'catalog.photo-studio',
  value: { cutoutMode: 'automatic', cutoutsPerMonth, whenLimitReached: 'no-cutout' },
});

describe.each([['AU'], ['ZZ']] as const)('publishing plans in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  const zone = markets.get(market.marketId).timezone;
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const as = (on = market) =>
    testCallContext(
      on,
      testAuthenticatedActor(on, {
        population: 'admin',
        accountId: ADMIN,
        sessionId: id<'Session'>(0x61),
        sellerId: null,
      }),
      'publish-abcd',
    );
  const local = (at: Temporal.Instant) =>
    at.toZonedDateTimeISO(zone).toPlainDateTime().toString({ smallestUnit: 'minute' });
  const days = (n: number, from = T0) => from.toZonedDateTimeISO(zone).add({ days: n }).toInstant();

  let clock: FixedClock;
  let builder: InMemoryPlanBuilder;
  let schedules: InMemoryPlanSchedules;
  let noticeDays: number | null;
  let members: InMemoryMembers;
  let memberships: InMemoryMemberships;
  let audit: AuditEntry[];
  let reviews: AppliedChange[];
  let codes: number;
  let deps: PublishingDependencies;
  beforeEach(() => {
    clock = new FixedClock(T0);
    builder = new InMemoryPlanBuilder();
    schedules = new InMemoryPlanSchedules();
    noticeDays = 30;
    members = new InMemoryMembers();
    memberships = new InMemoryMemberships();
    audit = [];
    reviews = [];
    codes = 1_000;
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      memberships,
      planBuilder: builder,
      schedules,
      notice: { days: () => Promise.resolve(noticeDays) },
      members,
      purchases: new PurchaseLedger(),
      marketFacts: new ConfigMarketFacts(markets, new FakeTaxTopics()),
      sellers: { storeNames: () => Promise.resolve(new Map()) },
      audit: {
        record: (_context: CallContext, entry: AuditEntry) => {
          audit.push(entry);
          return Promise.resolve();
        },
      },
      liveAdmin: { holds: () => Promise.resolve(false) },
      stepUp: {
        consume: (_context, actionKey) => {
          if (codes === 0) {
            return Promise.resolve(
              err({ code: 'second-factor.required' as const, actionKey }) as never,
            );
          }
          codes -= 1;
          return Promise.resolve(ok({ sessionId: id<'Session'>(0x61), verifiedAt: T0 }));
        },
      },
      review: {
        closeReview: () => Promise.reject(new Error('not used')),
        openReview: (_context, change) => {
          reviews.push(change);
          return Promise.resolve(
            ok({ id: id<'SystemRequest'>(0x99), number: 7, risk: 'high', reviewDueAt: T0 }),
          );
        },
        areaPolicy: () => Promise.resolve({ enabled: true, risk: 'high' }),
      },
      ids: new SequenceIdGenerator(clock),
      clock,
    };
  });

  /** A program with one plan that has `versions` published versions, oldest first, and a draft. */
  async function world(
    status: ProgramRecord['status'],
    versions: readonly DraftContent[],
    draft: DraftContent | null,
  ) {
    const programId = deps.ids.next<'MembershipProgram'>();
    const made = { createdAt: T0, createdBy: ADMIN, version: 1 };
    await builder.addProgram(market, {
      id: programId,
      key: 'wholesale',
      name: 'Wholesale',
      audience: 'seller',
      timeZone: zone,
      status,
      ...made,
    });
    const planId = deps.ids.next<'MembershipPlan'>();
    await builder.addPlan(market, {
      id: planId,
      programId,
      key: 'basic',
      rank: 1,
      isDefault: true,
      retiredAt: null,
      ...made,
    });
    for (const [index, { offers, ...content }] of versions.entries()) {
      await builder.addPublishedVersion(market, {
        id: deps.ids.next<'MembershipPlanVersion'>(),
        planId,
        number: index + 1,
        content,
        offers,
        publishedAt: T0,
        publishedBy: ADMIN,
        reason: null,
        appliesToMembers: false,
      });
    }
    if (draft !== null) await putDraft(planId, draft, versions.length || null);
    return { programId, planId };
  }
  async function putDraft(
    planId: Id<'MembershipPlan'>,
    { offers, ...content }: DraftContent,
    basedOnNumber: number | null,
  ) {
    await builder.addDraft(market, {
      id: deps.ids.next<'MembershipPlanVersion'>(),
      planId,
      revision: 1,
      basedOnNumber,
      content,
      offers,
      updatedAt: T0,
      updatedBy: ADMIN,
    });
  }
  const gives = (cutouts: number): DraftContent => ({
    ...plainContent('Basic', [PHOTOS(cutouts)]),
    offers: [],
  });
  const publish = (planId: unknown, input: Record<string, unknown> = {}, context = as()) =>
    new PublishPlan(gate, deps).execute(context, {
      planId,
      draftVersion: 1,
      reason: 'Better photos',
      ...input,
    });
  const run = async (at: Temporal.Instant) => {
    clock.set(at);
    return new RunPlanSchedules(gate, deps).execute(testCallContext(market, 'system'), {});
  };
  const live = async (planId: Id<'MembershipPlan'>) => {
    const plan = (await builder.plan(market, planId))!;
    return [plan.live?.number ?? null, plan.live?.benefits[0]?.value];
  };
  const cutouts = (n: number) => expect.objectContaining({ cutoutsPerMonth: n }) as unknown;
  const refusedOn = (path: string, issue: string) => ({
    ok: false,
    error: { code: 'validation.failed', fields: [{ path, code: issue }] },
  });

  it('publishes the reviewed draft as the next version, with one code, a reason and a review', async () => {
    const { planId } = await world('on', [gives(100)], gives(200));
    codes = 1;
    expect(await publish(planId)).toEqual({
      ok: true,
      value: {
        publishedNumber: 2,
        schedule: null,
        request: { id: id(0x99), number: 7 },
      },
    });
    expect(await live(planId)).toEqual([2, cutouts(200)]);
    expect((await builder.plan(market, planId))!.draft).toBeNull();
    expect(codes).toBe(0);
    expect(audit).toMatchObject([
      {
        action: 'memberships.plan-version.published',
        before: { number: 1 },
        after: { number: 2, origin: 'draft', worseForMembers: false },
      },
    ]);
    expect(reviews).toMatchObject([
      {
        area: 'money',
        risk: 'high',
        subjectRef: planId,
        before: { number: 1 },
        after: { number: 2, scheduleId: null, changes: ['benefits.catalog.photo-studio'] },
      },
    ]);
    // The same request again: the draft it reviewed is gone.
    expect(await publish(planId)).toEqual({ ok: false, error: { code: 'memberships.conflict' } });
  });

  it('refuses a draft saved after the review, and a used code, and writes nothing', async () => {
    const { planId } = await world('on', [gives(100)], gives(200));
    const { offers, ...content } = gives(300);
    const saved = await new SavePlanDraft(gate, deps).execute(as(), {
      planId,
      version: 1,
      content: { ...content, offers },
    });
    expect(saved.ok).toBe(true);
    expect(await publish(planId)).toEqual({ ok: false, error: { code: 'memberships.conflict' } });
    codes = 0;
    expect(await publish(planId, { draftVersion: 2 })).toEqual({
      ok: false,
      error: { code: 'second-factor.required', actionKey: 'memberships.plan.change' },
    });
    expect(await live(planId)).toEqual([1, cutouts(100)]);
    expect(reviews).toEqual([]);
  });

  it('refuses a bad body, another Market and an acting-as session before anything else', async () => {
    const { planId } = await world('on', [gives(100)], gives(200));
    expect(await publish('x', { draftVersion: 0, reason: ' ', applyNowToMembers: 1 })).toEqual({
      ok: false,
      error: {
        code: 'validation.failed',
        fields: [
          { path: 'planId', code: 'type' },
          { path: 'draftVersion', code: 'type' },
          { path: 'reason', code: 'value' },
          { path: 'applyNowToMembers', code: 'type' },
        ],
      },
    });
    expect(await publish(planId, {}, as(other))).toEqual({
      ok: false,
      error: { code: 'memberships.not-found' },
    });
    const context = as();
    const actingAs = {
      ...context,
      actor: { ...context.actor, actingAs: { adminAccountId: ADMIN } },
    } as unknown as CallContext;
    expect(await publish(planId, {}, actingAs)).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
    expect(codes).toBe(1_000);
  });

  it('refuses a draft that changes nothing', async () => {
    const { planId } = await world('on', [gives(100)], gives(100));
    expect(await publish(planId)).toEqual(refusedOn('draftVersion', 'unchanged'));
  });

  describe('the notice', () => {
    it('asks 30 days for a change that is worse for members, and takes it from then on', async () => {
      const { planId } = await world('on', [gives(200)], gives(100));
      expect(await publish(planId)).toEqual(refusedOn('startsAt', 'notice'));
      expect(await publish(planId, { startsAt: local(days(29)) })).toEqual(
        refusedOn('startsAt', 'notice'),
      );
      const done = await publish(planId, { startsAt: local(days(30)) });
      expect(done).toMatchObject({
        ok: true,
        // Nothing better and no price: no second person.
        value: { publishedNumber: null, schedule: { state: 'scheduled' }, request: null },
      });
      expect(await run(days(30).subtract({ minutes: 1 }))).toEqual({
        ok: true,
        value: { done: 0, failed: 0 },
      });
      expect(await live(planId)).toEqual([1, cutouts(200)]);
      await run(days(30));
      expect(await live(planId)).toEqual([2, cutouts(100)]);
    });

    it('follows the rule of the day it is decided, and an announced start keeps its own', async () => {
      const { planId } = await world('on', [gives(200)], gives(100));
      noticeDays = 14;
      expect(await publish(planId, { startsAt: local(days(13)) })).toEqual(
        refusedOn('startsAt', 'notice'),
      );
      expect(await publish(planId, { startsAt: local(days(14)) })).toMatchObject({
        ok: true,
        value: { schedule: { state: 'scheduled', noticeDays: 14 } },
      });
      // Longer from now on: the members were told of this start already.
      noticeDays = 60;
      await run(days(14));
      expect(await live(planId)).toEqual([2, cutouts(100)]);
    });

    it('publishes and checks nothing while the rule cannot be read', async () => {
      const { planId } = await world('on', [gives(100)], gives(200));
      noticeDays = null;
      const unavailable = err({ code: 'memberships.unavailable' });
      expect(await publish(planId)).toEqual(unavailable);
      expect(await new CheckPlanPublish(gate, deps).execute(as(), { planId })).toEqual(unavailable);
      expect(codes).toBe(1_000);
    });

    it('is not needed while the program is off', async () => {
      const { planId } = await world('off', [gives(200)], gives(100));
      expect(await publish(planId)).toMatchObject({ ok: true, value: { publishedNumber: 2 } });
    });

    it('is checked again at the start: a program turned on in between keeps its members safe', async () => {
      const { planId, programId } = await world('off', [gives(200)], gives(100));
      await publish(planId, { startsAt: local(days(2)) });
      const program = (await builder.program(market, programId))!;
      const next = { ...program, status: 'on' as const, version: 2 };
      await builder.setProgramStatus(market, next, ADMIN, T0, 1);
      await run(days(2));
      expect(schedules.rows[0]).toMatchObject({ state: 'closed', outcome: 'refused' });
      expect(await live(planId)).toEqual([1, cutouts(200)]);
      // The content is the draft again.
      expect((await builder.plan(market, planId))!.draft?.content.benefits).toEqual([PHOTOS(100)]);
    });
  });

  describe('a schedule', () => {
    const scheduled = async () => {
      const { planId } = await world('on', [gives(100)], gives(200));
      const result = await publish(planId, {
        startsAt: local(days(3)),
        endsAt: local(days(10)),
      });
      if (!result.ok) throw new Error(result.error.code);
      return { planId, schedule: result.value.schedule! };
    };

    it('goes live at its start and back at its end, once each, however often the job runs', async () => {
      const { planId } = await scheduled();
      expect(codes).toBe(999);
      expect(await run(days(3))).toEqual({ ok: true, value: { done: 1, failed: 0 } });
      expect(await run(days(3))).toEqual({ ok: true, value: { done: 0, failed: 0 } });
      expect(await live(planId)).toEqual([2, cutouts(200)]);
      expect(schedules.rows[0]).toMatchObject({ state: 'live', publishedNumber: 2 });
      // The worker was down for a day: late, and still once.
      await run(days(11));
      await run(days(11));
      expect(await live(planId)).toEqual([3, cutouts(100)]);
      expect(schedules.rows[0]).toMatchObject({ state: 'closed', outcome: 'returned' });
      expect(codes).toBe(999);
      expect(builder.versions.map((v) => [v.number, v.publishedBy, v.reason])).toEqual([
        [1, ADMIN, null],
        [2, ADMIN, 'Better photos'],
        [3, ADMIN, 'Better photos'],
      ]);
    });

    it('publishes nothing when the worker comes back after the return time', async () => {
      const { planId } = await scheduled();
      await run(days(10));
      expect(await live(planId)).toEqual([1, cutouts(100)]);
      expect(schedules.rows[0]).toMatchObject({ outcome: 'return-time-passed' });
      expect((await builder.plan(market, planId))!.draft).not.toBeNull();
    });

    it('keeps other publishes out until it is cancelled; the cancel gives the draft back', async () => {
      const { planId, schedule } = await scheduled();
      await putDraft(planId, gives(300), 1);
      expect(await publish(planId)).toEqual({
        ok: false,
        error: { code: 'memberships.schedule-open' },
      });
      const cancel = () =>
        new CancelPlanSchedule(gate, deps).execute(as(), { planId, scheduleId: schedule.id });
      expect(await cancel()).toEqual({ ok: true, value: null });
      expect(await cancel()).toEqual({ ok: false, error: { code: 'memberships.conflict' } });
      // The plan has a newer draft, so the frozen one is set aside.
      expect(builder.discarded).toHaveLength(1);
      await run(days(3));
      expect(await live(planId)).toEqual([1, cutouts(100)]);
      expect(await publish(planId)).toMatchObject({ ok: true, value: { publishedNumber: 2 } });
    });

    it('does not start over a version it was not compared with', async () => {
      const { planId } = await scheduled();
      const { offers, ...content } = gives(50);
      await builder.addPublishedVersion(market, {
        id: deps.ids.next<'MembershipPlanVersion'>(),
        planId,
        number: 2,
        content,
        offers,
        publishedAt: T0,
        publishedBy: null,
        reason: null,
        appliesToMembers: false,
      });
      await run(days(3));
      expect(schedules.rows[0]).toMatchObject({ outcome: 'superseded' });
      expect(await live(planId)).toEqual([2, cutouts(50)]);
    });

    it('leaves a version published while the return waited', async () => {
      const { planId } = await scheduled();
      await run(days(3));
      await putDraft(planId, gives(400), 2);
      expect(await publish(planId, { startsAt: local(days(5)) })).toEqual({
        ok: false,
        error: { code: 'memberships.schedule-open' },
      });
      expect(await publish(planId)).toMatchObject({ ok: true, value: { publishedNumber: 3 } });
      expect(schedules.rows[0]).toMatchObject({ outcome: 'return-skipped' });
      await run(days(10));
      expect(await live(planId)).toEqual([3, cutouts(400)]);
    });

    it('refuses a return with nothing before it, and a return with "apply to members"', async () => {
      const { planId } = await world('off', [], gives(100));
      expect(await publish(planId, { endsAt: local(days(3)) })).toEqual(
        refusedOn('endsAt', 'nothing-to-return-to'),
      );
      await publish(planId);
      await putDraft(planId, gives(200), 1);
      expect(await publish(planId, { endsAt: local(days(3)), applyNowToMembers: true })).toEqual(
        refusedOn('applyNowToMembers', 'not-with-return'),
      );
    });

    it('counts a schedule that throws as failed, keeps it open and goes on', async () => {
      const { planId } = await scheduled();
      const lock = builder.lockPlan.bind(builder);
      builder.lockPlan = () => Promise.reject(new Error('down'));
      expect(await run(days(3))).toEqual({ ok: true, value: { done: 0, failed: 1 } });
      builder.lockPlan = lock;
      await run(days(3));
      expect(await live(planId)).toEqual([2, cutouts(200)]);
    });
  });

  it('applies a better version to members only when no version they hold is better', async () => {
    const { planId, programId } = await world('on', [gives(300), gives(100)], gives(200));
    members.sources = [
      {
        id: id<'MembershipSource'>(5),
        marketId: market.marketId,
        memberId: id<'Seller'>(6),
        programId,
        planId,
        planVersionId: builder.versions[0]!.id,
        kind: 'orders',
        startsAt: T0,
        endsAt: null,
        reason: null,
        createdAt: T0,
        createdBy: null,
        ended: null,
      },
    ];
    expect(await publish(planId, { applyNowToMembers: true })).toEqual(
      refusedOn('applyNowToMembers', 'worse'),
    );
    members.sources = [{ ...members.sources[0]!, planVersionId: builder.versions[1]!.id }];
    expect(await publish(planId, { applyNowToMembers: true })).toMatchObject({ ok: true });
    expect((await builder.versionsForMembers(market, [planId])).get(planId)?.number).toBe(3);
  });

  it('shows before a publish what it changes, for whom and from when', async () => {
    const { planId } = await world('on', [gives(200), gives(150)], gives(100));
    builder.drafts[0] = { ...builder.drafts[0]!, basedOnNumber: 1 };
    const view = await new CheckPlanPublish(gate, deps).execute(as(), { planId });
    expect(view).toMatchObject({
      ok: true,
      value: {
        draftVersion: 1,
        baseNumber: 2,
        draftIsOld: true,
        conflicts: [],
        members: { count: 0, everyoneElse: true },
        noticeNeeded: true,
        reviewed: false,
        timeZone: zone,
        openSchedule: null,
      },
    });
    expect(view.ok && view.value.earliestStart?.equals(days(30))).toBe(true);
    expect(codes).toBe(1_000);
  });

  describe('seller plans', () => {
    it('writes the old table with the same values, so the seed finds nothing newer', async () => {
      const system = testCallContext(market, 'system');
      await new SeedSellerPlans(gate, deps).execute(system, {});
      const pro = builder.plans.find((plan) => plan.key === 'pro')!;
      clock.set(T0.add({ hours: 1 }));
      await putDraft(pro.id, gives(999), 1);
      expect(await publish(pro.id)).toMatchObject({ ok: true, value: { publishedNumber: 2 } });
      expect(memberships.plans).toMatchObject([
        // Not in the version: off, which is what the plan gives.
        { planCode: 'pro', entitlementKey: 'assistant.seller', value: { enabled: false } },
        { planCode: 'pro', entitlementKey: 'catalog.photo-studio', value: PHOTOS(999).value },
      ]);
      clock.set(T0.add({ hours: 2 }));
      expect(await new SeedSellerPlans(gate, deps).execute(system, {})).toEqual({
        ok: true,
        value: { seeded: 0, caughtUp: 0 },
      });
    });
  });

  describe('a rejected review', () => {
    const reject = (change: AppliedChange): RevertRequest => ({
      requestId: id<'SystemRequest'>(0x99),
      subjectRef: change.subjectRef,
      before: change.before,
      after: change.after,
    });

    it('puts the version before back up, unless another one went live since', async () => {
      const { planId } = await world('on', [gives(100)], gives(200));
      await publish(planId);
      const reverter = new PlanPublishReverter(deps);
      expect(await reverter.revert(as(), reject(reviews[0]!))).toBe('reverted');
      expect(await live(planId)).toEqual([3, cutouts(100)]);
      expect(audit.at(-1)).toMatchObject({
        after: { origin: 'review-rejected', requestId: id(0x99) },
      });
      expect(await reverter.revert(as(), reject(reviews[0]!))).toBe('changed-since');
      expect(await reverter.revert(as(other), reject(reviews[0]!))).toBe('gone');
      expect((await reverter.describe(as(), [planId, 'x'])).get(planId)).toBe('Basic');
    });

    it('cancels a schedule that has not started, and takes back one that has', async () => {
      const { planId } = await world('on', [gives(100)], gives(200));
      const times = { startsAt: local(days(3)), endsAt: local(days(10)) };
      await publish(planId, times);
      const reverter = new PlanPublishReverter(deps);
      expect(await reverter.revert(as(), reject(reviews[0]!))).toBe('reverted');
      expect(schedules.rows[0]).toMatchObject({ outcome: 'cancelled' });
      await publish(planId, times);
      await run(days(3));
      expect(await live(planId)).toEqual([2, cutouts(200)]);
      expect(await reverter.revert(as(), reject(reviews[1]!))).toBe('reverted');
      expect(await live(planId)).toEqual([3, cutouts(100)]);
      expect(schedules.rows[1]).toMatchObject({ outcome: 'return-skipped' });
    });

    it('cannot take back the first version of a plan', async () => {
      const { planId } = await world('on', [], gives(100));
      await publish(planId);
      expect(await new PlanPublishReverter(deps).revert(as(), reject(reviews[0]!))).toBe('gone');
    });

    it('turns the program off again', async () => {
      const { programId } = await world('off', [gives(100)], null);
      await new ChangeProgramStatus(gate, deps).execute(as(), {
        programId,
        status: 'on',
        version: 1,
        reason: 'Opening',
      });
      const reverter = new ProgramStatusReverter(deps);
      expect(await reverter.revert(as(), reject(reviews[0]!))).toBe('reverted');
      expect((await builder.program(market, programId))!).toMatchObject({
        status: 'off',
        version: 3,
      });
      expect(await reverter.revert(as(), reject(reviews[0]!))).toBe('changed-since');
    });
  });

  describe('turning a program on and off', () => {
    const change = (programId: unknown, status: unknown, version = 1) =>
      new ChangeProgramStatus(gate, deps).execute(as(), {
        programId,
        status,
        version,
        reason: 'Opening',
      });

    it('goes on when everything works, reviewed, and off at once, each with a code', async () => {
      const { programId } = await world('off', [gives(100)], null);
      expect(await change(programId, 'on')).toMatchObject({
        ok: true,
        value: { program: { status: 'on', version: 2 }, request: { number: 7 } },
      });
      expect(reviews).toMatchObject([
        { before: { status: 'off' }, after: { status: 'on', versions: ['basic 1'] } },
      ]);
      expect(await change(programId, 'on', 2)).toEqual(refusedOn('status', 'unchanged'));
      expect(await change(programId, 'off')).toEqual({
        ok: false,
        error: { code: 'memberships.conflict' },
      });
      expect(await change(programId, 'off', 2)).toMatchObject({
        ok: true,
        value: { program: { status: 'off', version: 3 }, request: null },
      });
      expect(codes).toBe(998);
      expect(audit.map((entry) => [entry.action, entry.after])).toEqual([
        ['memberships.program.status-changed', { status: 'on', version: 2, requestId: null }],
        ['memberships.program.status-changed', { status: 'off', version: 3, requestId: null }],
      ]);
    });

    it('does not go on with a benefit that is not built, which may be published while it is off', async () => {
      const planned: DraftContent = {
        ...plainContent('Basic', [{ key: 'commission.rate', value: { rateBps: 1_500 } }]),
        offers: [],
      };
      const { programId, planId } = await world('off', [], planned);
      expect(await change(programId, 'on')).toMatchObject({
        ok: false,
        error: {
          code: 'memberships.plan-conflicts',
          conflicts: [{ code: 'no-default-plan', blocking: true }],
        },
      });
      expect(await publish(planId)).toMatchObject({ ok: true, value: { publishedNumber: 1 } });
      expect(await change(programId, 'on')).toMatchObject({
        ok: false,
        error: {
          code: 'memberships.plan-conflicts',
          conflicts: [{ code: 'benefit-planned', blocking: true, planId }],
        },
      });
      expect(codes).toBe(999);
    });
  });

  it('lists the versions, compares two of one plan and makes an old one the draft', async () => {
    const { planId } = await world('on', [gives(100), gives(200)], gives(300));
    const list = await new ListPlanVersions(gate, deps).execute(as(), { planId });
    if (!list.ok) throw new Error(list.error.code);
    expect(list.value.versions.map((version) => version.number)).toEqual([2, 1]);
    const [second, first] = list.value.versions;
    const compare = (a: unknown, b: unknown) =>
      new ComparePlanVersions(gate, deps).execute(as(), { a, b });
    expect(await compare(first!.id, list.value.plan.draft!.id)).toMatchObject({
      ok: true,
      value: {
        a: { number: 1, state: 'published' },
        b: { number: null, state: 'draft' },
        changes: [{ part: 'benefits', key: 'catalog.photo-studio', better: true, worse: false }],
      },
    });
    expect(await compare(first!.id, id(0x77))).toEqual({
      ok: false,
      error: { code: 'memberships.not-found' },
    });
    const restore = (draftVersion: number) =>
      new RestorePlanVersion(gate, deps).execute(as(), { versionId: first!.id, draftVersion });
    expect(await restore(0)).toEqual({ ok: false, error: { code: 'memberships.conflict' } });
    expect(await restore(1)).toMatchObject({
      ok: true,
      value: { draft: { revision: 2, basedOnNumber: second!.number } },
    });
    expect((await builder.plan(market, planId))!.draft?.content.benefits).toEqual([PHOTOS(100)]);
    // Nothing went live and no code was asked.
    expect(await live(planId)).toEqual([2, cutouts(200)]);
    expect(codes).toBe(1_000);
  });

  it('estimates the draft and the live version with the numbers it is given', async () => {
    const { planId } = await world('on', [gives(100)], gives(200));
    const assumptions = {
      members: 10,
      ordersPerMonth: 100,
      averageOrderMinor: 5_000,
      deliveryCostMinor: 1_200,
      commissionBps: 1_500,
    };
    const result = await new EstimatePlan(gate, deps).execute(as(), { planId, assumptions });
    expect(result).toMatchObject({
      ok: true,
      value: {
        currency: markets.get(market.marketId).defaultCurrency,
        draft: { resultMinor: 75_000 },
        live: { resultMinor: 75_000 },
      },
    });
    expect(
      await new EstimatePlan(gate, deps).execute(as(), { planId, assumptions: {} }),
    ).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
  });
});
