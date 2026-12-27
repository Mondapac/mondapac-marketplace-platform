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
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { BUYER_CLUB_KEY, buyerClubPlans } from '../domain/buyer-club';
import { SELLER_PROGRAM_KEY } from '../domain/programs';
import { ConfigMarketFacts } from '../infrastructure/config-market-facts';
import { facadeOf } from '../../../../test/support/memberships-facade';
import { buyerPlanAt } from './buyer-plan-at';
import type { MembershipsDependencies } from './memberships-dependencies';
import { evaluateMember } from './member-evaluation';
import { InMemoryMembers } from './testing/in-memory-members';
import { InMemoryMemberships } from './testing/in-memory-memberships';
import { InMemoryPlanBuilder } from './testing/in-memory-plan-builder';
import { PurchaseLedger } from './testing/purchase-ledger';
import { ChangeSellerPlan } from './use-cases/change-seller-plan.use-case';
import { EvaluateBuyer } from './use-cases/evaluate-buyer.use-case';
import { MoveSellerPlans } from './use-cases/move-seller-plans.use-case';
import { ReviewMembers } from './use-cases/review-members.use-case';
import { SeedBuyerClub } from './use-cases/seed-buyer-club.use-case';
import { SeedSellerPlans } from './use-cases/seed-seller-plans.use-case';
import { ViewOwnClub } from './use-cases/view-own-club.use-case';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';

// The evaluator over its ports (build PR 0.2): what one evaluation writes, two at once, ports that
// fail, the hourly review, the buyer's own answer, the seed of the buyer club and the copy of the
// sellers' plans, the plan at a past moment. The rules themselves are in domain/evaluation.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
const T0 = Temporal.Instant.from('2026-12-24T09:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const BUYER = id<'Account'>(0xb1);
const ADMIN = id<'Account'>(0xad);
const SELLER = id<'Seller'>(0x51);

describe.each([['AU'], ['ZZ']] as const)('members of plans in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  const system = (on = market) => testCallContext(on, 'system', 'members-sys-abcd');
  const as = (
    population: 'customer' | 'seller' | 'admin',
    accountId: Id<'Account'>,
    sellerId: Id<'Seller'> | null = null,
  ) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId,
        sellerId,
        sessionId: id<'Session'>(0x61),
      }),
      'members-abcd',
    );
  const { defaultCurrency: currency } = markets.get(market.marketId);
  /** Whole units of the Market's currency, as the club's drafts scale them. */
  const unit = buyerClubPlans(currency)[2]!.draft.offers[0]!.price!.amountMinor / 99;

  let clock: FixedClock;
  let builder: InMemoryPlanBuilder;
  let store: InMemoryMemberships;
  let members: InMemoryMembers;
  let ledger: PurchaseLedger;
  let audit: AuditEntry[];
  let deps: MembershipsDependencies;

  beforeEach(() => {
    clock = new FixedClock(T0);
    builder = new InMemoryPlanBuilder();
    store = new InMemoryMemberships();
    members = new InMemoryMembers();
    members.isOn = (programId) => builder.programs.find((p) => p.id === programId)?.status === 'on';
    ledger = new PurchaseLedger();
    audit = [];
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      memberships: store,
      planBuilder: builder,
      members,
      purchases: ledger,
      marketFacts: new ConfigMarketFacts(markets, new FakeTaxTopics()),
      sellers: { storeNames: (_c, ids) => Promise.resolve(new Map(ids.map((s) => [s, s]))) },
      audit: {
        record: (_context: CallContext, entry: AuditEntry) => {
          audit.push(entry);
          return Promise.resolve();
        },
      },
      liveAdmin: { holds: () => Promise.resolve(false) },
      stepUp: {
        consume: () => Promise.resolve(ok({ sessionId: id<'Session'>(0x61), verifiedAt: T0 })),
      },
      ids: new SequenceIdGenerator(clock),
      clock,
    };
  });

  /** Seeds the club, publishes its drafts and turns it on: what build PR 0.4 will let an admin do. */
  async function openClub() {
    await new SeedBuyerClub(gate, deps).execute(system(), {});
    const index = builder.programs.findIndex((p) => p.key === BUYER_CLUB_KEY);
    const program = { ...builder.programs[index]!, status: 'on' as const };
    builder.programs[index] = program;
    for (const draft of builder.drafts.splice(0)) {
      await builder.addPublishedVersion(market, {
        id: deps.ids.next<'MembershipPlanVersion'>(),
        planId: draft.planId,
        number: 1,
        content: draft.content,
        publishedAt: T0,
        publishedBy: null,
        offers: [],
        reason: null,
        appliesToMembers: false,
      });
    }
    return program;
  }
  const planId = (key: string) => builder.plans.find((plan) => plan.key === key)!.id;
  const evaluate = () => new EvaluateBuyer(gate, deps).execute(system(), { accountId: BUYER });
  const review = () => new ReviewMembers(gate, deps).execute(system(), {});
  const level = (context = as('customer', BUYER)) =>
    facadeOf(gate, deps).buyerLevel(context, BUYER);
  const hourAgo = () => clock.now().subtract({ hours: 1 });

  describe('one evaluation', () => {
    it('writes the level, the plan and one change; a second one writes no more of them', async () => {
      await openClub();
      ledger.buy(hourAgo(), 250 * unit);
      expect(await evaluate()).toEqual(ok({ programs: 1 }));
      expect(members.sources).toMatchObject([
        { kind: 'orders', planId: planId('silver'), startsAt: T0, ended: null },
      ]);
      expect(members.members).toMatchObject([
        { plan: { id: planId('silver'), kind: 'orders', since: T0 }, version: 1 },
      ]);
      expect(members.changes).toMatchObject([{ from: null, to: planId('silver'), by: null }]);
      clock.advance(Temporal.Duration.from({ hours: 1 }));
      await evaluate();
      expect(members.sources).toHaveLength(1);
      expect(members.changes).toHaveLength(1);
      expect(members.members).toMatchObject([
        { version: 2, evaluatedAt: clock.now(), plan: { since: T0 } },
      ]);
    });

    it('keeps an earned level under a pass, and shows it when the pass ends', async () => {
      const program = await openClub();
      ledger.buy(hourAgo(), 250 * unit);
      await members.addSource(market, {
        id: id<'MembershipSource'>(0x91),
        memberId: BUYER,
        programId: program.id,
        planId: planId('gold'),
        planVersionId: builder.versions.find((v) => v.planId === planId('gold'))!.id,
        kind: 'pass',
        startsAt: T0,
        endsAt: T0.add({ hours: 24 * 30 }),
        reason: null,
        createdAt: T0,
        createdBy: null,
      });
      await evaluate();
      expect(await level()).toMatchObject({
        state: 'known',
        planRef: { key: 'gold' },
        source: 'pass',
        until: T0.add({ hours: 24 * 30 }),
      });
      clock.advance(Temporal.Duration.from({ hours: 24 * 30 }));
      // Right away for the buyer; the hourly review writes it.
      expect(await level()).toMatchObject({ planRef: { key: 'silver' }, source: 'orders' });
      expect(await review()).toEqual(ok({ evaluated: 1, failed: 0, finished: true }));
      expect(members.changes.map(({ from, to }) => [from, to])).toEqual([
        [null, planId('gold')],
        [planId('gold'), planId('silver')],
      ]);
    });

    it('writes nothing for a buyer who has nothing in a program that is off', async () => {
      await new SeedBuyerClub(gate, deps).execute(system(), {});
      ledger.buy(hourAgo(), 900 * unit);
      expect(await evaluate()).toEqual(ok({ programs: 1 }));
      expect([members.members, members.sources, members.changes]).toEqual([[], [], []]);
      expect(await level()).toEqual({ state: 'none' });
    });

    it('stays within its Market', async () => {
      await openClub();
      ledger.buy(hourAgo(), 250 * unit);
      await evaluate();
      const elsewhere = await facadeOf(gate, deps).buyerLevel(system(other), BUYER);
      expect(elsewhere).toEqual({ state: 'none' });
      const key = { programId: members.members[0]!.programId, memberId: BUYER };
      expect(await evaluateMember(deps, other, key)).toEqual(
        err({ code: 'memberships.not-found' }),
      );
    });
  });

  describe('two at once', () => {
    it('reads again when another evaluation wrote first, and writes nothing that is there', async () => {
      await openClub();
      ledger.buy(hourAgo(), 250 * unit);
      members.beforeSave = async () => void (await evaluate());
      expect((await evaluate()).ok).toBe(true);
      expect(members.sources).toHaveLength(1);
      expect(members.changes).toHaveLength(1);
      expect(members.members[0]!.version).toBe(1);
    });

    it('writes what it finds when the other one had read less', async () => {
      await openClub();
      ledger.buy(hourAgo(), 250 * unit);
      members.beforeSave = async () => {
        await evaluate();
        ledger.buy(hourAgo(), 900 * unit);
      };
      expect((await evaluate()).ok).toBe(true);
      expect(members.members[0]).toMatchObject({ plan: { id: planId('gold') }, version: 2 });
    });

    it('gives up as a conflict when it never gets a turn', async () => {
      await openClub();
      ledger.buy(hourAgo(), 250 * unit);
      await evaluate();
      const bump = () => {
        const [member] = members.members;
        members.members[0] = { ...member!, reviewAt: null, version: member!.version + 1 };
        members.beforeSave = bump;
      };
      members.beforeSave = bump;
      expect(await evaluate()).toEqual(err({ code: 'memberships.conflict' }));
      expect(members.sources).toHaveLength(1);
    });
  });

  describe('when the purchases cannot be read', () => {
    it.each(['unavailable', 'throws'] as const)(
      '(%s) takes nothing and gives nothing',
      async (how) => {
        await openClub();
        ledger.buy(hourAgo(), 250 * unit);
        await evaluate();
        ledger.failure = how;
        ledger.buy(hourAgo(), 900 * unit);
        clock.advance(Temporal.Duration.from({ hours: 24 * 100 }));
        expect((await evaluate()).ok).toBe(true);
        expect(members.sources).toMatchObject([{ planId: planId('silver'), ended: null }]);
        expect(await level()).toMatchObject({
          state: 'known',
          planRef: { key: 'silver' },
          progress: { next: { conditions: { items: [{ have: null }, { have: null }] } } },
        });
      },
    );

    it('is unknown for a buyer nobody evaluated yet, never "none"', async () => {
      await openClub();
      ledger.failure = 'throws';
      expect(await level()).toEqual({ state: 'unknown' });
    });
  });

  describe('the plan at a past moment', () => {
    const hours = (n: number) => Temporal.Duration.from({ hours: n });
    const at = (instant: Temporal.Instant) => buyerPlanAt(deps, market, BUYER, instant);
    const plan = (key: string) => ({ state: 'known', plan: { id: planId(key), key } });
    const nothing = { state: 'known', plan: null };
    const give = async (key: string, days: number | null) =>
      members.addSource(market, {
        id: deps.ids.next<'MembershipSource'>(),
        memberId: BUYER,
        programId: builder.programs.find((program) => program.key === BUYER_CLUB_KEY)!.id,
        planId: planId(key),
        planVersionId: null,
        kind: 'admin',
        startsAt: clock.now(),
        endsAt: days === null ? null : clock.now().add({ hours: 24 * days }),
        reason: null,
        createdAt: clock.now(),
        createdBy: null,
      });

    it('is the default plan of a buyer without another, and none while the program is off', async () => {
      await new SeedBuyerClub(gate, deps).execute(system(), {});
      expect(await at(T0)).toEqual(nothing);
      builder.drafts.splice(0);
      builder.programs.splice(0);
      builder.plans.splice(0);
      await openClub();
      expect(await at(T0)).toEqual(plan('bronze'));
      expect(await buyerPlanAt(deps, other, BUYER, T0)).toEqual(nothing);
    });

    it('agrees with what the buyer was shown, before and after it was written', async () => {
      await openClub();
      await evaluate();
      ledger.buy(T0.add({ hours: 1 }), 250 * unit);
      clock.advance(hours(2));
      const placed = clock.now();
      expect(await level()).toMatchObject({ planRef: { key: 'silver' } });
      expect(await at(placed)).toEqual(plan('silver'));
      expect(await at(T0.add({ minutes: 30 }))).toEqual(plan('bronze'));
      // Written later than the order was placed, and gone further since.
      clock.advance(hours(5));
      await evaluate();
      ledger.buy(clock.now(), 900 * unit);
      clock.advance(hours(5));
      await evaluate();
      expect(await level()).toMatchObject({ planRef: { key: 'gold' } });
      expect(await at(placed)).toEqual(plan('silver'));
    });

    it('is the highest plan of the day, from its first instant and not at its last', async () => {
      await openClub();
      clock.advance(hours(24));
      await give('gold', 10);
      expect(await at(clock.now().subtract({ seconds: 1 }))).toEqual(plan('bronze'));
      expect(await at(clock.now())).toEqual(plan('gold'));
      expect(await at(clock.now().add({ hours: 240 }))).toEqual(plan('bronze'));
    });

    it('keeps a level that a refund took away only after that moment', async () => {
      await openClub();
      ledger.buy(hourAgo(), 250 * unit);
      await evaluate();
      const placed = clock.now().add({ hours: 1 });
      clock.advance(hours(2));
      ledger.refund(0, 250 * unit);
      await evaluate();
      expect(members.sources[0]!.ended).toMatchObject({ reason: 'refunded' });
      expect(await at(placed)).toEqual(plan('silver'));
      expect(await at(clock.now())).toEqual(plan('bronze'));
    });

    it('finds the renewal of a level nobody reviewed yet, and is unknown while it cannot', async () => {
      await openClub();
      ledger.buy(hourAgo(), 250 * unit);
      await evaluate();
      const { endsAt } = members.sources[0]!;
      const placed = endsAt!.add({ hours: 1 });
      clock.advance(clock.now().until(placed));
      ledger.failure = 'throws';
      expect(await at(placed)).toEqual({ state: 'unknown' });
      ledger.failure = null;
      expect(await at(placed)).toEqual(plan('bronze'));
      ledger.buy(endsAt!.subtract({ hours: 48 }), 250 * unit);
      expect(await at(placed)).toEqual(plan('silver'));
      expect(await review()).toEqual(ok({ evaluated: 1, failed: 0, finished: true }));
      expect(await at(placed)).toEqual(plan('silver'));
    });

    it('is unknown while the purchases cannot be read, for a buyer evaluated before too', async () => {
      await openClub();
      ledger.failure = 'unavailable';
      expect(await at(T0)).toEqual({ state: 'unknown' });
      ledger.failure = null;
      await evaluate();
      ledger.buy(T0.add({ hours: 1 }), 250 * unit);
      clock.advance(hours(2));
      ledger.failure = 'throws';
      expect(await at(clock.now())).toEqual({ state: 'unknown' });
      ledger.failure = null;
      expect(await at(clock.now())).toEqual(plan('silver'));
    });

    it('keeps a level that newer orders hold open after a refund of the order that gave it', async () => {
      await openClub();
      ledger.buy(hourAgo(), 250 * unit);
      await evaluate();
      const placed = clock.now().add({ hours: 1 });
      clock.advance(hours(2));
      ledger.buy(clock.now(), 250 * unit);
      clock.advance(hours(2));
      ledger.refund(0, 250 * unit);
      await evaluate();
      expect(members.sources).toMatchObject([{ planId: planId('silver'), ended: null }]);
      expect(await at(placed)).toEqual(plan('silver'));
    });

    it('is no plan from the moment an admin paused the buyer', async () => {
      await openClub();
      await give('gold', null);
      await evaluate();
      const [member] = members.members;
      const paused = T0.add({ hours: 8 });
      members.members[0] = { ...member!, pause: { at: paused, by: ADMIN, reason: 'test' } };
      expect(await at(T0.add({ hours: 7 }))).toEqual(plan('gold'));
      expect(await at(paused)).toEqual(nothing);
    });
  });

  describe('the review', () => {
    it('looks at everyone in a program that is on once a day, and goes on after a failure', async () => {
      const program = await openClub();
      await evaluate();
      const second = id<'Account'>(0xb2);
      await new EvaluateBuyer(gate, deps).execute(system(), { accountId: second });
      expect(await review()).toEqual(ok({ evaluated: 0, failed: 0, finished: true }));
      clock.advance(Temporal.Duration.from({ hours: 25 }));
      members.beforeSave = () => {
        throw new Error('store down');
      };
      expect(await review()).toEqual(ok({ evaluated: 1, failed: 1, finished: true }));
      expect(await review()).toEqual(ok({ evaluated: 1, failed: 0, finished: true }));
      expect(members.members.every((row) => row.programId === program.id)).toBe(true);
    });

    it('does not bring back a buyer whose account was erased meanwhile', async () => {
      await openClub();
      await evaluate();
      clock.advance(Temporal.Duration.from({ hours: 25 }));
      members.beforeSave = async () => void (await members.removeAllOf(market, BUYER));
      expect(await review()).toEqual(ok({ evaluated: 1, failed: 0, finished: true }));
      expect([members.members, members.sources, members.changes]).toEqual([[], [], []]);
    });

    it('is for the system actor only', async () => {
      for (const useCase of [ReviewMembers, SeedBuyerClub, MoveSellerPlans]) {
        const refused = await new useCase(gate, deps).execute(as('admin', ADMIN), {});
        expect(refused.ok).toBe(false);
      }
    });
  });

  describe('who may ask', () => {
    it('answers the buyer itself and the system actor, and nobody else', async () => {
      await openClub();
      expect(await level()).toMatchObject({
        state: 'known',
        planRef: { key: 'bronze' },
        until: null,
      });
      expect(await level(system())).toMatchObject({ state: 'known' });
      const strangers = [
        as('customer', id<'Account'>(0xb9)),
        as('seller', BUYER, SELLER),
        as('admin', BUYER),
      ];
      for (const context of strangers) {
        expect(await level(context)).toEqual({ state: 'unknown' });
        const benefits = await facadeOf(gate, deps).memberBenefits(context, {
          kind: 'buyer',
          accountId: BUYER,
        });
        expect(benefits).toEqual({ state: 'unknown' });
      }
    });

    it('answers unknown when the store cannot be read', async () => {
      await openClub();
      members.broken = true;
      expect(await level()).toEqual({ state: 'unknown' });
      const facade = facadeOf(gate, deps);
      expect(await facade.memberBenefits(system(), { kind: 'buyer', accountId: BUYER })).toEqual({
        state: 'unknown',
      });
    });
  });

  describe("the buyer's own card of the club", () => {
    const card = (context = as('customer', BUYER)) =>
      new ViewOwnClub(gate, deps).execute(context, {});
    const known = async () => {
      const read = await card();
      if (!read.ok || read.value.state !== 'known') throw new Error('no card');
      return read.value.club;
    };
    const grant = (key: string, days: number) => {
      const plan = builder.plans.find((entry) => entry.key === key)!;
      return members.addSource(market, {
        id: id<'MembershipSource'>(0x92),
        memberId: BUYER,
        programId: plan.programId,
        planId: plan.id,
        planVersionId: null,
        kind: 'admin',
        startsAt: clock.now(),
        endsAt: clock.now().add({ hours: 24 * days }),
        reason: 'Sorry',
        createdAt: clock.now(),
        createdBy: ADMIN,
      });
    };

    it('says nothing while the club is off, whatever was bought', async () => {
      expect(await card()).toEqual(err({ code: 'memberships.club-closed' }));
      await new SeedBuyerClub(gate, deps).execute(system(), {});
      ledger.buy(hourAgo(), 900 * unit);
      expect(await card()).toEqual(err({ code: 'memberships.club-closed' }));
    });

    it('starts a new buyer on the default plan with the way to the next one', async () => {
      await openClub();
      const none = { verdict: 'not-met', have: 0n, days: 90 };
      expect(await known()).toEqual({
        currency,
        plan: { key: 'bronze', names: { en: 'Bronze', fa: 'برنزی', ar: 'برونزي' }, tone: 'bronze' },
        source: 'default',
        lastDay: null,
        endsSoon: false,
        movedDownFrom: null,
        next: {
          plan: {
            key: 'silver',
            names: { en: 'Silver', fa: 'نقره‌ای', ar: 'فضي' },
            tone: 'silver',
          },
          conditions: {
            mode: 'any',
            verdict: 'not-met',
            items: [
              { ...none, kind: 'spend', need: BigInt(250 * unit), minOrderMinor: null },
              { ...none, kind: 'orders', need: 5n, minOrderMinor: 30 * unit },
            ],
          },
        },
        keep: null,
        planSpendMinor: null,
        benefits: [],
      });
    });

    it('says a level ends soon from the first reminder of its plan on', async () => {
      await openClub();
      ledger.buy(hourAgo(), 260 * unit);
      await evaluate();
      const { lastDay, ...reached } = await known();
      expect(reached).toMatchObject({
        plan: { key: 'silver' },
        source: 'orders',
        endsSoon: false,
        next: { plan: { key: 'gold' } },
        planSpendMinor: 250 * unit,
      });
      const { timezone } = markets.get(market.marketId);
      // Ninety whole days after the day it was reached; the reminder is due 14 days before the end.
      expect(lastDay).toEqual(T0.toZonedDateTimeISO(timezone).toPlainDate().add({ days: 90 }));
      const reminder = lastDay!.subtract({ days: 13 }).toZonedDateTime(timezone).toInstant();
      clock.set(reminder.subtract({ seconds: 1 }));
      expect((await known()).endsSoon).toBe(false);
      clock.set(reminder);
      expect(await known()).toMatchObject({
        endsSoon: true,
        keep: { verdict: 'not-met', items: [{ need: BigInt(250 * unit) }, { need: 5n }] },
      });
    });

    it('has nothing above the highest level, and what keeps it', async () => {
      await openClub();
      ledger.buy(hourAgo(), 600 * unit);
      await evaluate();
      expect(await known()).toMatchObject({
        plan: { key: 'gold' },
        next: null,
        keep: { mode: 'any' },
      });
    });

    it('tells of a level that went down: before it is written, and for 30 days after', async () => {
      await openClub();
      await grant('gold', 5);
      await evaluate();
      expect(await known()).toMatchObject({ plan: { key: 'gold' }, movedDownFrom: null });
      clock.advance(Temporal.Duration.from({ hours: 24 * 5 }));
      const down = { plan: { key: 'bronze' }, movedDownFrom: { key: 'gold' } };
      expect(await known()).toMatchObject(down);
      await review();
      expect(members.changes).toHaveLength(2);
      expect(await known()).toMatchObject(down);
      clock.advance(Temporal.Duration.from({ hours: 24 * 30 }));
      expect(await known()).toMatchObject({ plan: { key: 'bronze' }, movedDownFrom: null });
    });

    it('does not speak of a next plan that is by invitation', async () => {
      await openClub();
      const index = builder.versions.findIndex((v) => v.planId === planId('silver'));
      const version = builder.versions[index]!;
      const { content } = version;
      builder.versions[index] = {
        ...version,
        content: { ...content, presentation: { ...content.presentation, visibility: 'invite' } },
      };
      expect((await known()).next).toBeNull();
    });

    it('says nothing of a club that an admin paused for this buyer', async () => {
      const program = await openClub();
      const pause = { at: clock.now(), by: ADMIN, reason: 'Misuse' };
      const record = {
        memberId: BUYER,
        programId: program.id,
        plan: null,
        pause,
        activity: null,
        reviewAt: null,
        evaluatedAt: clock.now(),
        version: 1,
      };
      await members.save(market, record, null);
      expect(await card()).toEqual(err({ code: 'memberships.club-closed' }));
    });

    it('is unknown, never the default plan, when the purchases cannot be read', async () => {
      await openClub();
      ledger.failure = 'throws';
      expect(await card()).toEqual(ok({ state: 'unknown' }));
    });

    it('is unavailable when the store cannot be read: that says nothing of the club', async () => {
      await openClub();
      members.broken = true;
      expect(await card()).toEqual(err({ code: 'memberships.unavailable' }));
    });

    it('answers a signed-in buyer and nobody else', async () => {
      await openClub();
      for (const context of [as('seller', BUYER, SELLER), as('admin', BUYER), system()]) {
        expect(await card(context)).toMatchObject({ ok: false, error: { code: 'access.denied' } });
      }
      ledger.buy(hourAgo(), 600 * unit);
      expect((await known()).plan.key).toBe('gold');
    });
  });

  describe('the benefits of a member', () => {
    const ofSeller = (context = system()) =>
      facadeOf(gate, deps).memberBenefits(context, { kind: 'seller', sellerId: SELLER });

    it('gives a buyer nothing while the pieces of its plan do not work yet', async () => {
      await openClub();
      const facade = facadeOf(gate, deps);
      expect(await facade.memberBenefits(system(), { kind: 'buyer', accountId: BUYER })).toEqual({
        state: 'known',
        benefits: [],
      });
    });

    it('gives a seller what its plan gives, an override first, as the entitlement answer', async () => {
      expect(await ofSeller()).toEqual({ state: 'unknown' });
      await new SeedSellerPlans(gate, deps).execute(system(), {});
      const plan = await ofSeller(as('seller', ADMIN, SELLER));
      const { photoStudio } = await facadeOf(gate, deps).sellerEntitlements(system(), SELLER);
      expect(plan).toMatchObject({
        state: 'known',
        benefits: [
          {
            key: 'catalog.photo-studio',
            value: photoStudio!.value,
            source: { kind: 'plan', plan: { key: 'starter' } },
          },
        ],
      });
      const value = { cutoutMode: 'automatic', cutoutsPerMonth: 9, whenLimitReached: 'no-cutout' };
      const override = {
        id: id<'MembershipOverride'>(0x71),
        sellerId: SELLER,
        entitlementKey: 'catalog.photo-studio',
        value: value as unknown,
        reason: 'Pilot',
        grantedAt: T0,
        grantedBy: ADMIN,
        endsAt: T0.add({ hours: 5 }),
        endedAt: null,
        endedBy: null,
        version: 1,
      };
      await store.addOverride(market, override);
      expect(await ofSeller()).toEqual({
        state: 'known',
        benefits: [
          {
            key: 'catalog.photo-studio',
            value,
            source: { kind: 'override', endsAt: override.endsAt },
          },
        ],
      });
      store.overrides[0] = { ...store.overrides[0]!, value: 'broken' };
      expect(await ofSeller()).toEqual({ state: 'known', benefits: [] });
    });
  });

  describe('the seed of the buyer club', () => {
    it('makes it once, off, with three drafts and nothing published', async () => {
      const seed = () => new SeedBuyerClub(gate, deps).execute(system(), {});
      expect(await seed()).toEqual(ok({ seeded: 3 }));
      expect(builder.programs).toMatchObject([
        {
          key: 'buyer-club',
          audience: 'buyer',
          status: 'off',
          timeZone: markets.get(market.marketId).timezone,
        },
      ]);
      expect(builder.plans.map(({ key, rank, isDefault }) => [key, rank, isDefault])).toEqual([
        ['bronze', 1, true],
        ['silver', 2, false],
        ['gold', 3, false],
      ]);
      expect(builder.drafts).toHaveLength(3);
      expect(builder.versions).toEqual([]);
      const saved = structuredClone(builder.drafts.map(({ content }) => content));
      expect(await seed()).toEqual(ok({ seeded: 0 }));
      expect(builder.drafts.map(({ content }) => content)).toEqual(saved);
      expect(audit.map(({ action }) => action)).toEqual(['memberships.buyer-club.seeded']);
    });

    it('leaves a program of that key that an admin made', async () => {
      await builder.addProgram(market, {
        id: id<'MembershipProgram'>(0x31),
        key: BUYER_CLUB_KEY,
        name: 'Mine',
        audience: 'buyer',
        timeZone: 'UTC',
        status: 'off',
        version: 1,
        createdAt: T0,
        createdBy: ADMIN,
      });
      expect(await new SeedBuyerClub(gate, deps).execute(system(), {})).toEqual(ok({ seeded: 0 }));
      expect(builder.plans).toEqual([]);
    });
  });

  describe("the copy of the sellers' plans", () => {
    const move = () => new MoveSellerPlans(gate, deps).execute(system(), {});
    const row = (planCode: string, version = 1, changedAt = T0.subtract({ hours: 48 })) => ({
      id: id<'SellerPlan'>(0x72),
      sellerId: SELLER,
      planCode,
      version,
      reason: 'Pilot',
      changedAt,
      changedBy: ADMIN,
    });
    const grants = () =>
      members.sources.map(({ planId: plan, kind, ended }) => [
        builder.plans.find((entry) => entry.id === plan)?.key,
        kind,
        ended?.reason ?? null,
      ]);

    it('waits for the seed, copies once, and catches up with an older release', async () => {
      await store.addSellerPlan(market, row('pro'));
      expect(await move()).toEqual(ok({ moved: 0 }));
      await new SeedSellerPlans(gate, deps).execute(system(), {});
      expect(await move()).toEqual(ok({ moved: 1 }));
      expect(await move()).toEqual(ok({ moved: 0 }));
      expect(members.members).toMatchObject([
        { memberId: SELLER, plan: { id: planId('pro'), kind: 'admin', until: null } },
      ]);
      expect(members.sources).toMatchObject([
        { startsAt: T0.subtract({ hours: 48 }), createdBy: ADMIN, reason: 'Pilot' },
      ]);
      await store.changeSellerPlan(market, row('business', 2, T0), 1);
      expect(await move()).toEqual(ok({ moved: 1 }));
      expect(grants()).toEqual([
        ['pro', 'admin', 'replaced'],
        ['business', 'admin', null],
      ]);
      expect(audit.filter(({ action }) => action.endsWith('.moved'))).toHaveLength(2);
    });

    it('never puts an old plan over one an admin chooses meanwhile', async () => {
      await new SeedSellerPlans(gate, deps).execute(system(), {});
      await store.addSellerPlan(market, row('pro'));
      members.beforeSave = async () => {
        const changed = await new ChangeSellerPlan(gate, deps).execute(as('admin', ADMIN), {
          sellerId: SELLER,
          plan: 'business',
          expectedVersion: 1,
          reason: 'Upgrade',
        });
        expect(changed.ok).toBe(true);
      };
      expect(await move()).toEqual(ok({ moved: 0 }));
      expect(grants()).toEqual([['business', 'admin', null]]);
      expect(await move()).toEqual(ok({ moved: 0 }));
    });

    it("writes both tables when an admin changes a seller's plan, once the plans are seeded", async () => {
      const change = (plan: string, expectedVersion: number) =>
        new ChangeSellerPlan(gate, deps).execute(as('admin', ADMIN), {
          sellerId: SELLER,
          plan,
          expectedVersion,
          reason: 'Pilot',
        });
      expect((await change('pro', 0)).ok).toBe(true);
      expect(members.sources).toEqual([]);
      await new SeedSellerPlans(gate, deps).execute(system(), {});
      expect((await change('business', 1)).ok).toBe(true);
      expect(grants()).toEqual([['business', 'admin', null]]);
      expect((await change('starter', 2)).ok).toBe(true);
      expect(grants()).toEqual([
        ['business', 'admin', 'replaced'],
        ['starter', 'admin', null],
      ]);
      expect(members.changes).toMatchObject([
        { from: null, to: planId('business'), by: ADMIN },
        { from: planId('business'), to: planId('starter'), by: ADMIN },
      ]);
      expect(builder.programs.map(({ key }) => key)).toEqual([SELLER_PROGRAM_KEY]);
    });
  });
});
