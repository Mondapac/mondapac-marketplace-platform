import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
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
import { facadeOf } from '../../../../test/support/memberships-facade';
import type { PlanMonthsOrder } from '../contracts/memberships-rewards.facade';
import { BUYER_CLUB_KEY, buyerClubPlans } from '../domain/buyer-club';
import { benefitPiece } from '../domain/library/benefits';
import { ConfigMarketFacts } from '../infrastructure/config-market-facts';
import { MembershipsRewardsFacadeImplementation } from '../presentation/memberships-rewards.facade';
import type { CountingDependencies } from './counting/counting-dependencies';
import type { MembershipsDependencies } from './memberships-dependencies';
import { evaluateMember } from './member-evaluation';
import { InMemoryCountedOrders } from './testing/in-memory-counted-orders';
import { InMemoryMembers } from './testing/in-memory-members';
import { InMemoryMemberships } from './testing/in-memory-memberships';
import { InMemoryPlanBuilder } from './testing/in-memory-plan-builder';
import { PurchaseLedger } from './testing/purchase-ledger';
import { EvaluateBuyer } from './use-cases/evaluate-buyer.use-case';
import { GivePlanMonths } from './use-cases/give-plan-months.use-case';
import { ReadOwnPlanNames } from './use-cases/read-own-plan-names.use-case';
import { ReadOwnPlanMonths } from './use-cases/read-own-plan-months.use-case';
import { SeedBuyerClub } from './use-cases/seed-buyer-club.use-case';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';

// Months of a level taken with points (marketing PR 6.3, rule R18): who is offered them, what one
// redemption gives and only once, what is refused for good and what is asked again, the earned level
// beside them, and an account that is erased meanwhile.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
const T0 = Temporal.Instant.from('2027-01-31T03:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const BUYER = id<'Account'>(0xb1);
const REDEMPTION = id<'LoyaltyRedemption'>(0xc1);

describe.each([['AU'], ['ZZ']] as const)('months of a plan with points in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const system = testCallContext(market, 'system', 'months-sys-abcd');
  const buyer = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'customer',
      accountId: BUYER,
      sellerId: null,
      sessionId: id<'Session'>(0x61),
    }),
    'months-abcd',
  );
  const { defaultCurrency: currency } = markets.get(market.marketId);
  const unit = buyerClubPlans(currency)[2]!.draft.offers[0]!.price!.amountMinor / 99;

  let clock: FixedClock;
  let builder: InMemoryPlanBuilder;
  let members: InMemoryMembers;
  let ledger: PurchaseLedger;
  let taxConfirmed: boolean | 'fault';
  /** What identity answers, in order; the last one goes on. */
  let accounts: ('there' | 'gone' | 'unavailable')[];
  let deps: CountingDependencies & MembershipsDependencies;

  beforeEach(async () => {
    clock = new FixedClock(T0);
    builder = new InMemoryPlanBuilder();
    members = new InMemoryMembers();
    ledger = new PurchaseLedger();
    taxConfirmed = true;
    accounts = ['there'];
    const facts = new ConfigMarketFacts(markets, new FakeTaxTopics());
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      memberships: new InMemoryMemberships(),
      planBuilder: builder,
      members,
      purchases: ledger,
      marketFacts: {
        of: (on) => facts.of(on),
        taxConfirmed: () =>
          taxConfirmed === 'fault'
            ? Promise.reject(new Error('tax topics: tax.unavailable'))
            : Promise.resolve(taxConfirmed),
      },
      sellers: { storeNames: () => Promise.resolve(new Map()) },
      audit: { record: () => Promise.resolve() },
      liveAdmin: { holds: () => Promise.resolve(false) },
      stepUp: {
        consume: () => Promise.resolve(ok({ sessionId: id<'Session'>(0x61), verifiedAt: T0 })),
      },
      ids: new SequenceIdGenerator(clock),
      clock,
      counted: new InMemoryCountedOrders(),
      peers: {
        purchases: {
          one: () => Promise.resolve('unavailable'),
          page: () => Promise.resolve('unavailable'),
        },
        accounts: {
          existing: (_context, accountIds) => {
            const answer = accounts.length > 1 ? accounts.shift()! : accounts[0]!;
            if (answer === 'unavailable') return Promise.resolve(answer);
            return Promise.resolve(new Set(answer === 'there' ? accountIds : []));
          },
        },
      },
    };
    await new SeedBuyerClub(gate, deps).execute(system, {});
    setProgram('on');
    for (const draft of builder.drafts.splice(0)) await publish(draft.planId, 1, draft.content);
  });

  type Program = (typeof builder.programs)[number];
  const programIndex = () => builder.programs.findIndex((p) => p.key === BUYER_CLUB_KEY);
  function setProgram(status: Program['status']) {
    builder.programs[programIndex()] = { ...builder.programs[programIndex()]!, status };
  }
  const publish = (
    planId: Id<'MembershipPlan'>,
    number: number,
    content: (typeof builder.versions)[number]['content'],
  ) =>
    builder.addPublishedVersion(market, {
      id: deps.ids.next<'MembershipPlanVersion'>(),
      planId,
      number,
      content,
      publishedAt: clock.now(),
      publishedBy: null,
      offers: [],
      reason: null,
      appliesToMembers: false,
    });
  const planId = (key: string) => builder.plans.find((plan) => plan.key === key)!.id;
  const key = () => ({ programId: builder.programs[programIndex()]!.id, memberId: BUYER });

  const facade = () =>
    new MembershipsRewardsFacadeImplementation(
      new ReadOwnPlanMonths(gate, deps),
      new GivePlanMonths(gate, deps),
      new ReadOwnPlanNames(gate, deps),
    );
  const offered = (...keys: string[]) => facade().ownPlanMonthsOffered(buyer, keys.map(planId));
  const give = (
    more: Partial<PlanMonthsOrder> = {},
  ): ReturnType<MembershipsRewardsFacadeImplementation['givePlanMonths']> =>
    facade().givePlanMonths(system, {
      redemptionId: REDEMPTION,
      accountId: BUYER,
      planId: planId('gold'),
      months: 1,
      freeDeliveriesPerMonth: 1,
      requestedAt: T0,
      ...more,
    });
  const level = () => facadeOf(gate, deps).buyerLevel(buyer, BUYER);
  const evaluate = () => new EvaluateBuyer(gate, deps).execute(system, { accountId: BUYER });
  const refused = (reason: string) => err({ retry: false, code: `memberships.${reason}` });
  const again = (reason: string) => err({ retry: true, code: `memberships.${reason}` });
  /** The end of the last day of February, in the program's zone. */
  const endOfMonth = () => {
    const zone = builder.programs[programIndex()]!.timeZone;
    return Temporal.PlainDate.from('2027-03-01').toZonedDateTime(zone).toInstant();
  };

  it('gives the months once, with their own free deliveries, however often they are asked', async () => {
    const first = await give();
    expect(members.sources).toMatchObject([
      {
        kind: 'points',
        planId: planId('gold'),
        startsAt: T0,
        endsAt: endOfMonth(),
        points: { redemptionId: REDEMPTION, freeDeliveriesPerMonth: 1 },
        createdBy: null,
      },
    ]);
    expect(first).toEqual(ok({ sourceId: members.sources[0]!.id }));
    expect(await level()).toMatchObject({
      planRef: { key: 'gold' },
      source: 'points',
      until: endOfMonth(),
    });
    // A repeat, also after the months and with every door closed since.
    clock.advance(Temporal.Duration.from({ hours: 24 * 40 }));
    await evaluate();
    setProgram('off');
    taxConfirmed = false;
    expect(await give()).toEqual(first);
    expect(members.sources).toHaveLength(1);
  });

  it('keeps the earned level beside the months, and brings it back at their end', async () => {
    ledger.buy(T0.subtract({ hours: 1 }), 250 * unit);
    await evaluate();
    expect((await give()).ok).toBe(true);
    expect(members.sources.map(({ kind, ended }) => [kind, ended])).toEqual([
      ['orders', null],
      ['points', null],
    ]);
    expect(await level()).toMatchObject({ planRef: { key: 'gold' } });
    clock.advance(Temporal.Duration.from({ hours: 24 * 30 }));
    expect(await level()).toMatchObject({ planRef: { key: 'silver' }, source: 'orders' });
    await evaluate();
    expect(members.sources).toMatchObject([
      { kind: 'orders', ended: null },
      { kind: 'points', ended: { reason: 'expired', at: endOfMonth() } },
    ]);
  });

  it('offers only what is higher than the buyer has, and refuses the rest for good', async () => {
    expect(await offered('bronze', 'silver', 'gold')).toEqual([false, true, true]);
    // Reached with the orders of a moment ago; nothing has written it yet.
    ledger.buy(T0.subtract({ hours: 1 }), 250 * unit);
    expect(await offered('bronze', 'silver', 'gold')).toEqual([false, false, true]);
    expect(await give({ planId: planId('silver') })).toEqual(refused('has-as-much'));
    await give();
    expect(await offered('silver', 'gold')).toEqual([false, false]);
    expect(await give({ redemptionId: id(0xc2) })).toEqual(refused('has-as-much'));
    expect(members.sources.filter(({ kind }) => kind === 'points')).toHaveLength(1);
  });

  it.each<[string, () => void, string]>([
    ['the program is off', () => setProgram('off'), 'plan-closed'],
    [
      'the plan is retired',
      () => {
        const index = builder.plans.findIndex((plan) => plan.key === 'gold');
        builder.plans[index] = { ...builder.plans[index]!, retiredAt: T0 };
      },
      'plan-closed',
    ],
    ['the tax answer is not there', () => void (taxConfirmed = false), 'tax-not-confirmed'],
  ])('offers nothing and gives the points back while %s', async (_name, close, reason) => {
    close();
    expect(await offered('gold')).toEqual([false]);
    expect(await give()).toEqual(refused(reason));
    expect(members.sources).toEqual([]);
  });

  it('waits, and never refuses for good, while the tax answer cannot be read', async () => {
    taxConfirmed = 'fault';
    expect(await offered('gold')).toEqual([false]);
    expect(await give()).toEqual(err({ retry: true, code: 'memberships.unavailable' }));
    taxConfirmed = true;
    expect((await give()).ok).toBe(true);
  });

  it('refuses an unknown plan, the plan everyone has, and what is asked too late', async () => {
    expect(await give({ planId: id(0x99) })).toEqual(refused('plan-closed'));
    expect(await give({ planId: planId('bronze') })).toEqual(refused('plan-closed'));
    expect(await give({ requestedAt: T0.subtract({ hours: 49 }) })).toEqual(refused('months-late'));
    expect(await give({ months: 0 })).toEqual(err({ retry: false, code: 'validation.failed' }));
    expect(await give({ freeDeliveriesPerMonth: 101 })).toMatchObject({ ok: false });
    expect(members.sources).toEqual([]);
  });

  it('refuses a plan that is not for this buyer', async () => {
    const index = builder.versions.findIndex((version) => version.planId === planId('gold'));
    const version = builder.versions[index]!;
    builder.versions[index] = {
      ...version,
      content: {
        ...version.content,
        audience: {
          mode: 'all',
          items: [
            {
              key: 'orders.count',
              value: { count: 1, days: 90, minOrder: { amountMinor: 1, currency } },
            },
          ],
        },
      },
    };
    expect(await offered('gold')).toEqual([false]);
    expect(await give()).toEqual(refused('not-for-buyer'));
  });

  it('names no plan of a club that is off, though it was public', async () => {
    setProgram('off');
    expect(await facade().ownPlanNames(buyer, [planId('gold'), planId('silver')])).toEqual([]);
  });

  it('names a plan by invitation only to the buyer who may have it or is on it', async () => {
    const named = async (context = buyer) =>
      (await facade().ownPlanNames(context, [planId('gold'), planId('silver'), id(0xee)])).map(
        (plan) => plan.id,
      );
    const [silver, gold] = [planId('silver'), planId('gold')];
    expect((await named()).sort()).toEqual([silver, gold].sort());
    expect(await facade().ownPlanNames(buyer, [gold])).toEqual([
      { id: gold, names: expect.objectContaining({ en: 'Gold' }) as unknown, tone: 'gold' },
    ]);
    expect(await facade().ownPlanNames(buyer, [])).toEqual([]);

    const index = builder.versions.findIndex((version) => version.planId === gold);
    const version = builder.versions[index]!;
    const { content } = version;
    const hidden = {
      ...content,
      presentation: { ...content.presentation, visibility: 'invite' as const },
    };
    const items = [
      {
        key: 'orders.count',
        value: { count: 1, days: 90, minOrder: { amountMinor: 1, currency } },
      },
    ];
    builder.versions[index] = { ...version, content: hidden };
    // Its months are open to the buyer, so its name is too.
    expect(await named()).toContain(gold);
    builder.versions[index] = {
      ...version,
      content: { ...hidden, audience: { mode: 'all', items } },
    };
    expect(await named()).toEqual([silver]);
    builder.versions[index] = { ...version, content: hidden };
    expect((await give()).ok).toBe(true);
    expect(await named()).toContain(gold);
    // A job is no buyer.
    expect(await named(system)).toEqual([]);
  });

  it('asks again while a level that ran out waits for the purchases of its last days', async () => {
    ledger.buy(T0.subtract({ hours: 1 }), 250 * unit);
    await evaluate();
    clock.advance(Temporal.Duration.from({ hours: 24 * 200 }));
    ledger.failure = 'unavailable';
    expect(await offered('silver', 'gold')).toEqual([false, false]);
    for (const key of ['silver', 'gold']) {
      const order = { planId: planId(key), requestedAt: clock.now() };
      expect(await give(order)).toEqual(again('unavailable'));
    }
    expect(members.sources.filter(({ kind }) => kind === 'points')).toEqual([]);
  });

  it('writes nothing once the call took too long: a later one may have refused since', async () => {
    const existing = deps.peers.accounts.existing.bind(deps.peers.accounts);
    jest.spyOn(deps.peers.accounts, 'existing').mockImplementationOnce((...args) => {
      clock.advance(Temporal.Duration.from({ seconds: 21 }));
      setProgram('off');
      return existing(...args);
    });
    expect(await give()).toEqual(again('conflict'));
    expect(members.sources).toEqual([]);
    expect(await give()).toEqual(refused('plan-closed'));
  });

  it('answers nothing about the months of another buyer', async () => {
    await give();
    expect(await give({ accountId: id(0xb2) })).toEqual(again('wrong-buyer'));
    expect(members.sources).toHaveLength(1);
  });

  it('refuses a paused buyer', async () => {
    await evaluate();
    members.members[0] = {
      ...members.members[0]!,
      pause: { at: T0, by: id<'Account'>(0xad), reason: 'Abuse' },
    };
    expect(await offered('gold')).toEqual([false]);
    expect(await give()).toEqual(refused('paused'));
  });

  it('counts the months from the request, and starts them when they are given', async () => {
    clock.advance(Temporal.Duration.from({ hours: 47 }));
    await give({ freeDeliveriesPerMonth: null });
    expect(members.sources).toMatchObject([
      { startsAt: clock.now(), endsAt: endOfMonth(), points: { freeDeliveriesPerMonth: null } },
    ]);
  });

  it('asks again while the purchases or the account are not known', async () => {
    ledger.failure = 'unavailable';
    expect(await offered('gold')).toEqual([false]);
    expect(await give()).toEqual(again('unavailable'));
    ledger.failure = null;
    accounts = ['unavailable'];
    expect(await give()).toEqual(again('unavailable'));
    expect(members.sources).toEqual([]);
    // Written, then identity is silent: the repeat finds the months.
    accounts = ['there', 'unavailable', 'there'];
    expect(await give()).toEqual(again('unavailable'));
    expect(members.sources).toHaveLength(1);
    expect(await give()).toEqual(ok({ sourceId: members.sources[0]!.id }));
    expect(members.sources).toHaveLength(1);
  });

  it('leaves nothing of an account that is erased before or meanwhile', async () => {
    accounts = ['gone'];
    expect(await give()).toEqual(refused('buyer-gone'));
    expect(members.members).toEqual([]);
    accounts = ['there', 'gone'];
    expect(await give()).toEqual(refused('buyer-gone'));
    expect([members.members, members.sources, members.changes]).toEqual([[], [], []]);
  });

  it('answers what an earlier try gave between its look-up and the read of the member', async () => {
    const states = members.states.bind(members);
    let earlier: unknown;
    jest.spyOn(members, 'states').mockImplementationOnce(async (...args) => {
      earlier = await give();
      return states(...args);
    });
    const later = await give();
    expect(later).toMatchObject({ ok: true });
    expect(later).toEqual(earlier);
    expect(members.sources).toHaveLength(1);
  });

  it('reads again when an evaluation wrote the member first', async () => {
    members.beforeSave = async () => {
      await evaluateMember(deps, market, key());
    };
    expect((await give()).ok).toBe(true);
    expect(members.sources).toHaveLength(1);
    expect(members.members).toMatchObject([{ plan: { kind: 'points' }, version: 2 }]);
  });

  it('keeps the version the points were paid for', async () => {
    await give();
    const paidFor = builder.versions.find((version) => version.planId === planId('gold'))!;
    await publish(planId('gold'), 2, paidFor.content);
    expect(members.sources[0]).toMatchObject({ planVersionId: paidFor.id });
  });

  it('answers only the buyer itself, and gives only for the system', async () => {
    expect(await facade().ownPlanMonthsOffered(system, [planId('gold')])).toEqual([false]);
    const order = { redemptionId: REDEMPTION, accountId: BUYER, planId: planId('gold') };
    const more = { months: 1, freeDeliveriesPerMonth: 1, requestedAt: T0 };
    expect(await facade().givePlanMonths(buyer, { ...order, ...more })).toMatchObject({
      ok: false,
      error: { retry: true },
    });
    expect(members.sources).toEqual([]);
  });

  // R18: whoever makes this benefit work must read `points.freeDeliveriesPerMonth` of the way in
  // first (FE-20261225-points-plan-free-deliveries), then change this test.
  it('has no free deliveries of a plan in force yet', () => {
    expect(benefitPiece('delivery.free')?.state).toBe('planned');
  });
});
