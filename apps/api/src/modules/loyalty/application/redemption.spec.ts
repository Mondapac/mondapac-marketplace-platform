import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { UuidV7IdGenerator } from '../../../platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { monthOf, type ActivityTerms } from '../domain/activities';
import type { RedemptionState } from '../domain/redemption';
import type { Reward } from '../domain/rewards';
import { ClosedShopPointsGate } from '../infrastructure/closed-shop-points-gate';
import { ConfigLoyaltyPolicy } from '../infrastructure/config-loyalty-policy';
import { LateBoundRewardMakers } from '../infrastructure/late-bound-reward-makers';
import type { BuyerObjection } from './ports/buyer-checks';
import type { MakeRefusal, RewardMaker } from './ports/reward-makers';
import { makeReward } from './make-reward';
import { forgetBuyer, type ForgetBuyerDependencies } from './points-ledger';
import type { MakeRewardDependencies, RedeemDependencies } from './redemption-dependencies';
import { InMemoryActivities } from './testing/in-memory-activities';
import { InMemoryCorrections } from './testing/in-memory-corrections';
import { InMemoryPoints } from './testing/in-memory-points';
import { InMemoryPrograms } from './testing/in-memory-programs';
import { InMemoryRedemptions } from './testing/in-memory-redemptions';
import { InMemoryShopPoints } from './testing/in-memory-shop-points';
import { FinishRedemptions } from './use-cases/finish-redemptions.use-case';
import { RedeemPoints } from './use-cases/redeem-points.use-case';
import { ViewMyEarning } from './use-cases/view-my-earning.use-case';
import { ViewMyPoints } from './use-cases/view-my-points.use-case';
import { ViewMyRedemption } from './use-cases/view-my-redemption.use-case';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';

// Turning points into a reward over fakes, in both Market fixtures (marketing PR 6.3): the points are
// taken once, and the buyer ends with the reward or the points, never both and never neither.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2027-03-01T09:00:00Z');
const uuid = <K extends string>(n: number) =>
  `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}` as Id<K>;
const [BUYER, STRANGER] = [uuid<'Account'>(0xa1), uuid<'Account'>(0xa2)];
const [GOLD, SECRET] = [uuid<'MembershipPlan'>(0x51), uuid<'MembershipPlan'>(0x52)];
const [CREDIT, COUPON, OFF] = [1, 2, 3].map((n) => uuid<'LoyaltyReward'>(n)) as [
  Reward['id'],
  Reward['id'],
  Reward['id'],
];

describe.each(['AU', 'ZZ'])('turning points into rewards in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const { defaultCurrency: currency } = markets.get(market.marketId);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const session = (accountId: Id<'Account'>, population: 'customer' | 'admin' = 'customer') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId,
        sessionId: uuid<'Session'>(0xb1),
        sellerId: null,
      }),
    );
  const buyer = session(BUYER);
  const system = testCallContext(market, 'system');

  let clock: FixedClock;
  let points: InMemoryPoints;
  let programs: InMemoryPrograms;
  let redemptions: InMemoryRedemptions;
  let missions: InMemoryActivities;
  let activities: ActivityTerms | null;
  let hasOrdered: boolean;
  let hasReturned: boolean;
  let asked: string[];
  let settings: { enabled: boolean; taxConfirmed: boolean | 'fault' };
  let objection: BuyerObjection | null | Error;
  /** What the owner of the credit answers next; null: it makes the credit. */
  let refusal: MakeRefusal | Error | null;
  let offered: boolean;
  /** The buyer's plan now, or that it cannot be read. */
  let planNow: Id<'MembershipPlan'> | null | 'unknown';
  /** The credits made, by redemption: the owner makes one per key. */
  let credits: Map<string, string>;
  let during: (() => Promise<unknown>) | null;
  let deps: RedeemDependencies & MakeRewardDependencies & ForgetBuyerDependencies;

  const reward = (id: Reward['id'], over: Partial<Reward> = {}): Reward => ({
    id,
    on: true,
    points: 600,
    perMonth: null,
    perYear: null,
    benefit: { kind: 'STORE_CREDIT', amountMinor: 500n },
    ...over,
  });
  const publish = (rewards: readonly Reward[]) =>
    programs.versions.push({
      version: programs.versions.length + 1,
      currency,
      effectiveFrom: clock.now(),
      rows: [],
      rewards,
      expiryMonths: 12,
      activities,
      worse: false,
      publishedAt: clock.now(),
      publishedBy: STRANGER,
      cancelledAt: null,
    });
  const give = (available: bigint, accountId = BUYER) =>
    points.accounts.set(accountId, {
      accountId,
      pending: 0n,
      available,
      lastSeq: 1n,
      closedAt: null,
      activeAt: T0,
      endsAt: null,
      ended: null,
    });

  beforeEach(() => {
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
    }
    clock = new FixedClock(T0);
    points = new InMemoryPoints();
    programs = new InMemoryPrograms();
    redemptions = new InMemoryRedemptions();
    missions = new InMemoryActivities();
    [activities, hasOrdered, hasReturned] = [null, false, false];
    asked = [];
    settings = { enabled: true, taxConfirmed: true };
    [objection, refusal, offered, during] = [null, null, true, null];
    planNow = null;
    credits = new Map();
    const makers = new LateBoundRewardMakers();
    const maker: RewardMaker<'STORE_CREDIT'> = {
      offered: (_context, benefits) => Promise.resolve(benefits.map(() => offered)),
      make: async (_context, { redemptionId }) => {
        await during?.();
        // The owner looks its key up first, whatever it would refuse now.
        const before = credits.get(redemptionId);
        if (before !== undefined) return ok({ madeId: before });
        if (refusal instanceof Error) throw refusal;
        if (refusal !== null) return err(refusal);
        credits.set(redemptionId, uuid(0xc000 + credits.size));
        return ok({ madeId: credits.get(redemptionId)! });
      },
    };
    makers.bind('STORE_CREDIT', maker);
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      points,
      programs,
      redemptions,
      activities: missions,
      corrections: new InMemoryCorrections(),
      past: {
        hasOrdered: () => Promise.resolve(hasOrdered),
        hasReturned: () => Promise.resolve(hasReturned),
      },
      makers,
      plans: {
        planNow: () => Promise.resolve(planNow),
        named: (_context, planIds) =>
          Promise.resolve(
            planIds
              .filter((id) => id !== SECRET)
              .map((id) => ({ id, names: { en: 'Gold' }, tone: 'gold' })),
          ),
      },
      outbox: {
        append: (_context, events) => {
          asked.push(...events.map(({ type }) => type));
          return Promise.resolve();
        },
      },
      ids: new UuidV7IdGenerator(clock),
      clock,
      policy: {
        program: (of) => {
          const own = new ConfigLoyaltyPolicy(markets, new FakeTaxTopics()).program(of);
          return own === null ? null : { ...own, enabled: settings.enabled };
        },
        settings: (of) => ({
          ...new ConfigLoyaltyPolicy(markets, new FakeTaxTopics()).settings(of),
          enabled: settings.enabled,
        }),
        shopPoints: (of) => new ConfigLoyaltyPolicy(markets, new FakeTaxTopics()).shopPoints(of),
        taxConfirmed: () =>
          settings.taxConfirmed === 'fault'
            ? Promise.reject(new Error('tax topics: tax.unavailable'))
            : Promise.resolve(settings.taxConfirmed),
      },
      shopPoints: new InMemoryShopPoints(),
      shopGate: new ClosedShopPointsGate(),
      checks: {
        objection: () =>
          objection instanceof Error ? Promise.reject(objection) : Promise.resolve(objection),
      },
    };
    publish([
      reward(CREDIT),
      reward(COUPON, {
        points: 500,
        benefit: { kind: 'COUPON', amountMinor: 500n, minSpendMinor: 4000n, days: 30 },
      }),
      reward(OFF, { on: false }),
    ]);
    give(1000n);
  });
  afterEach(() => jest.restoreAllMocks());

  let keys = 0xd000;
  const redeem = (over: object = {}, context: CallContext = buyer) =>
    new RedeemPoints(gate, deps).execute(context, {
      rewardId: CREDIT,
      programVersion: programs.versions.length,
      requestKey: uuid((keys += 1)),
      ...over,
    });
  const held = async () => {
    const result = await redeem();
    if (!result.ok) throw new Error(result.error.code);
    return result.value.id;
  };
  const balance = () => points.accounts.get(BUYER)?.available;
  const row = (id: string) => redemptions.rows.get(id)!;
  const make = (id: Id<'LoyaltyRedemption'>) => makeReward(deps, system, id);
  /** The buyer has the reward or the points, and the row says which. */
  const expectOne = (id: string, state: RedemptionState) => {
    expect(row(id).state).toBe(state);
    expect(credits.has(id)).toBe(state === 'DONE');
    expect(balance()).toBe(state === 'RETURNED' ? 1000n : 400n);
  };

  describe('the request', () => {
    it('takes the points once and asks for the reward', async () => {
      const requestKey = uuid(0xe1);
      const first = await redeem({ requestKey });
      expect(first).toMatchObject({ ok: true, value: { state: 'HELD', points: 600, currency } });
      expect(balance()).toBe(400n);
      expect(points.entries).toEqual([
        expect.objectContaining({
          kind: 'SPEND',
          availableDelta: -600n,
          sourceStep: 0n,
          redemptionId: first.ok && first.value.id,
        }),
      ]);
      // Again with the same key: the same one, also when all is off by now.
      settings = { enabled: false, taxConfirmed: false };
      expect(await redeem({ requestKey })).toEqual(first);
      expect(balance()).toBe(400n);
      expect(await redeem({ requestKey, rewardId: COUPON })).toEqual(
        err({ code: 'idempotency.key-reused' }),
      );
      expect(asked).toEqual(['loyalty.reward-requested.v1']);
    });

    it.each([
      ['the program is off', { enabled: false }, 'loyalty.disabled'],
      ['the tax answer is missing', { taxConfirmed: false }, 'loyalty.disabled'],
      ['the tax answer cannot be read', { taxConfirmed: 'fault' as const }, 'loyalty.disabled'],
    ])('takes nothing while %s', async (_name, over, refused) => {
      settings = { ...settings, ...over };
      expect(await redeem()).toEqual(err({ code: refused }));
      expect(await new ViewMyPoints(gate, deps).execute(buyer, {})).toEqual(err({ code: refused }));
      expect(balance()).toBe(1000n);
    });

    it('takes nothing after an admin stopped it, for another price, or for what nobody makes', async () => {
      expect(await redeem({ rewardId: COUPON })).toEqual(
        err({ code: 'loyalty.reward-not-available' }),
      );
      expect(await redeem({ rewardId: OFF })).toEqual(
        err({ code: 'loyalty.reward-not-available' }),
      );
      expect(await redeem({ rewardId: uuid(9) })).toEqual(
        err({ code: 'loyalty.reward-not-available' }),
      );
      offered = false;
      expect(await redeem()).toEqual(err({ code: 'loyalty.reward-not-available' }));
      offered = true;
      publish([reward(CREDIT, { points: 900 })]);
      expect(await redeem({ programVersion: 1 })).toEqual(err({ code: 'loyalty.program-changed' }));
      redemptions.switches.push({ version: 1, on: false });
      expect(await redeem()).toEqual(err({ code: 'loyalty.redemption-stopped' }));
      expect(balance()).toBe(1000n);
      expect(redemptions.rows.size).toBe(0);
      expect(asked).toEqual([]);
    });

    it('needs the points and keeps the limits; points that went back are not counted', async () => {
      give(599n);
      expect(await redeem()).toEqual(err({ code: 'loyalty.not-enough-points' }));
      points.accounts.delete(BUYER);
      expect(await redeem()).toEqual(err({ code: 'loyalty.not-enough-points' }));
      give(1000n);
      publish([reward(CREDIT, { points: 10, perMonth: 1, perYear: 2 })]);
      refusal = { retry: false, code: 'wallet.cap-exceeded' };
      expect(await make(await held())).toBe('returned');
      refusal = null;
      await held();
      expect(await redeem()).toEqual(err({ code: 'loyalty.limit-reached', limit: 'MONTH' }));
      clock.advance(Temporal.Duration.from({ hours: 31 * 24 }));
      await held();
      clock.advance(Temporal.Duration.from({ hours: 31 * 24 }));
      expect(await redeem()).toEqual(err({ code: 'loyalty.limit-reached', limit: 'YEAR' }));
    });

    it('shows the last day of points that end soon, not while the rewards are stopped', async () => {
      const seen = async () => {
        const view = await new ViewMyPoints(gate, deps).execute(buyer, {});
        if (!view.ok) throw new Error(view.error.code);
        return view.value.endsOn;
      };
      expect(await seen()).toBeNull();
      const { timezone } = markets.get(market.marketId);
      const endsAt = Temporal.PlainDate.from('2027-03-13').toZonedDateTime(timezone).toInstant();
      points.accounts.set(BUYER, {
        ...points.accounts.get(BUYER)!,
        activeAt: T0.subtract({ hours: 24 * 400 }),
        endsAt,
      });
      expect(await seen()).toBe('2027-03-12');
      // Over, but an order of that day may still come in.
      points.accounts.set(BUYER, { ...points.accounts.get(BUYER)!, endsAt: clock.now() });
      expect(await new ViewMyPoints(gate, deps).execute(buyer, {})).toMatchObject({
        value: { available: 1000n, endIsOver: true },
      });
      points.accounts.set(BUYER, { ...points.accounts.get(BUYER)!, endsAt });
      // Points that come back from a reward that failed get their 30 days again.
      refusal = { retry: false, code: 'wallet.cap-exceeded' };
      expect(await make(await held())).toBe('returned');
      expect(points.accounts.get(BUYER)).toMatchObject({ available: 1000n, endsAt: null });
      points.accounts.set(BUYER, { ...points.accounts.get(BUYER)!, endsAt });
      redemptions.switches.push({ version: 1, on: false });
      expect(await seen()).toBeNull();
    });

    it('shows what else brings points this month, and nothing while no way is on', async () => {
      const seen = async () => {
        const view = await new ViewMyPoints(gate, deps).execute(buyer, {});
        if (!view.ok) throw new Error(view.error.code);
        return view.value.activities;
      };
      expect(await seen()).toBeNull();
      const month = monthOf(clock.now(), markets.get(market.marketId).timezone);
      const first = { kind: 'FIRST_ORDER' as const, points: 100, perMonth: null, shops: null };
      activities = { ways: [{ ...first, on: false }], monthCap: 200, monthBudget: 1000 };
      publish([reward(CREDIT)]);
      expect(await seen()).toBeNull();
      activities = { ...activities, ways: [{ ...first, on: true }] };
      publish([reward(CREDIT)]);
      const open = { ...first, done: 0, standing: 'OPEN' };
      expect(await seen()).toEqual({ month, left: 200, ways: [open] });
      hasOrdered = true;
      expect(await seen()).toMatchObject({ ways: [{ standing: 'DONE' }] });
      [hasOrdered, hasReturned] = [false, true];
      expect(await seen()).toMatchObject({ ways: [{ standing: 'DONE' }] });
      hasReturned = false;
      await missions.takeBudget(market, month, 950, 1000);
      expect(await seen()).toMatchObject({ ways: [{ standing: 'PAUSED' }] });
    });

    it('stops after twenty in a day', async () => {
      publish([reward(CREDIT, { points: 1 })]);
      for (let n = 0; n < 20; n += 1) await held();
      expect(await redeem()).toEqual(err({ code: 'loyalty.too-many-redemptions' }));
    });

    it('is refused for a malformed one, for staff and for a job', async () => {
      const bad = await redeem({ rewardId: 'x', programVersion: 0, requestKey: null });
      expect(bad).toMatchObject({
        error: {
          code: 'validation.failed',
          fields: [{ path: 'rewardId' }, { path: 'programVersion' }, { path: 'requestKey' }],
        },
      });
      expect(await redeem({}, session(BUYER, 'admin'))).toEqual(err({ code: 'access.denied' }));
      expect((await redeem({}, system)).ok).toBe(false);
      expect(balance()).toBe(1000n);
    });
  });

  it("shows a buyer's points, the rewards that are on and what stops each", async () => {
    const view = async () => {
      const result = await new ViewMyPoints(gate, deps).execute(buyer, {});
      if (!result.ok) throw new Error(result.error.code);
      const { rewards, ...rest } = result.value;
      return { ...rest, rewards: rewards.map(({ reward: { id }, standing }) => [id, standing]) };
    };
    expect(await view()).toEqual({
      name: null,
      pending: 0n,
      available: 1000n,
      programVersion: 1,
      currency,
      rewards: [
        [COUPON, 'NOT_AVAILABLE'],
        [CREDIT, 'AVAILABLE'],
      ],
      expiryMonths: 12,
      endsOn: null,
      endIsOver: false,
      activities: null,
      redemptions: [],
      plans: [],
    });
    publish([reward(CREDIT, { perMonth: 1 }), reward(COUPON, { points: 700 })]);
    await held();
    expect((await view()).rewards[0]).toEqual([CREDIT, 'MONTH_LIMIT']);
    publish([reward(CREDIT)]);
    expect((await view()).rewards).toEqual([[CREDIT, 'NOT_ENOUGH_POINTS']]);
    redemptions.switches.push({ version: 1, on: false });
    expect((await view()).rewards).toEqual([[CREDIT, 'NOT_AVAILABLE']]);
  });

  it('shows the newest five redemptions of the buyer, and names the plans they speak of', async () => {
    const plan = (id: Reward['id'], planId: Id<'MembershipPlan'>) =>
      reward(id, {
        points: 1,
        benefit: { kind: 'PLAN', planId, months: 1, freeDeliveriesPerMonth: null },
      });
    publish([reward(CREDIT, { points: 1 }), plan(COUPON, GOLD), plan(OFF, SECRET)]);
    const made: string[] = [];
    for (let n = 0; n < 6; n += 1) {
      clock.advance(Temporal.Duration.from({ minutes: 1 }));
      made.unshift(await held());
    }
    give(10n, STRANGER);
    await redeem({}, session(STRANGER));
    const seen = await new ViewMyPoints(gate, deps).execute(buyer, {});
    expect(seen).toMatchObject({
      ok: true,
      value: {
        redemptions: made.slice(0, 5).map((id) => ({ id, accountId: BUYER })),
        plans: [{ id: GOLD, names: { en: 'Gold' }, tone: 'gold' }],
      },
    });
    // The terms of a plan nobody may tell this buyer about are not in the answer either.
    expect(seen.ok && seen.value.rewards.map(({ reward: { id } }) => id)).toEqual([CREDIT, COUPON]);
  });

  it('says what a purchase gives at the level of the buyer, and never guesses the level', async () => {
    const see = (context = buyer) => new ViewMyEarning(gate, deps).execute(context, {});
    // Before the first name there is nothing to call them.
    expect(await see()).toEqual(err({ code: 'loyalty.disabled' }));
    programs.names.push({ version: 1, name: 'Mondapoint', setAt: T0, setBy: STRANGER });
    const rows = [
      { fromMinor: 0n, on: true, base: 100, plans: new Map([[GOLD, 150]]) },
      { fromMinor: 4000n, on: false, base: 900, plans: new Map() },
      { fromMinor: 9000n, on: true, base: 200, plans: new Map() },
    ];
    const last = programs.versions.at(-1)!;
    programs.versions.push({ ...last, version: last.version + 1, rows });
    const rates = async () => {
      const result = await see();
      return result.ok ? result.value.rates.map(({ rate }) => rate) : result.error.code;
    };
    expect(await see()).toEqual(
      ok({
        name: 'Mondapoint',
        currency,
        // A rate is hundredths of a point for one dollar or one yen.
        divisor: currency === 'JPY' ? 100n : 10_000n,
        rates: [
          { fromMinor: 0n, rate: 100 },
          { fromMinor: 9000n, rate: 200 },
        ],
        shops: [],
      }),
    );
    planNow = GOLD;
    expect(await rates()).toEqual([150, 200]);
    planNow = 'unknown';
    expect(await rates()).toBe('loyalty.unavailable');
    settings = { enabled: false, taxConfirmed: true };
    expect(await rates()).toBe('loyalty.disabled');
    expect(await see(session(BUYER, 'admin'))).toEqual(err({ code: 'access.denied' }));
  });

  it('says which of the shops asked about give extra points now', async () => {
    programs.names.push({ version: 1, name: 'Mondapoint', setAt: T0, setBy: STRANGER });
    const [gives, stopped, quiet] = [uuid<'Seller'>(0x51), uuid<'Seller'>(0x52), uuid(0x53)];
    const shopPoints = new InMemoryShopPoints();
    for (const [sellerId, perMajor] of [
      [gives, 99],
      [stopped, 2],
      [stopped, 0],
    ] as const) {
      const version = shopPoints.allTerms.length + 1;
      const agreed = { productIds: null, pricePer100: 100n, currency, setAt: T0, setBy: STRANGER };
      await shopPoints.addTerms(market, { ...agreed, sellerId, version, perMajor });
    }
    const limits = { enabled: true, maxPerMajor: 5, startPricePer100: 100n, currency };
    const see = async (shops: unknown, open = true) => {
      const result = await new ViewMyEarning(gate, {
        ...deps,
        policy: { ...deps.policy, shopPoints: () => limits },
        shopPoints,
        shopGate: { open: () => Promise.resolve(open ? { taxRateBps: 1000 } : null) },
      }).execute(buyer, { shops });
      return result.ok ? result.value.shops : result.error.code;
    };
    const all = [gives, stopped, quiet].join(',');
    // Never more than the Market allows now.
    expect(await see(all)).toEqual([{ sellerId: gives, perMajor: 5, productIds: null }]);
    expect(await see(all, false)).toEqual([]);
    for (const wrong of ['', 'x', [gives], Array.from({ length: 51 }, () => gives).join(',')]) {
      expect(await see(wrong)).toBe('validation.failed');
    }
  });

  it('shows a redemption to its buyer only', async () => {
    const id = await held();
    const see = (context: CallContext, redemptionId: unknown) =>
      new ViewMyRedemption(gate, deps).execute(context, { redemptionId });
    expect(await see(buyer, id)).toEqual(ok(row(id)));
    const unknown = err({ code: 'loyalty.redemption-not-found' });
    expect(await see(session(STRANGER), id)).toEqual(unknown);
    expect(await see(buyer, uuid(0xff))).toEqual(unknown);
    expect(await see(buyer, 'x')).toEqual(unknown);
  });

  describe('making the reward', () => {
    it('makes it once, however often it is asked', async () => {
      const id = await held();
      expect(await make(id)).toBe('done');
      expect(await make(id)).toBe('nothing-to-do');
      expectOne(id, 'DONE');
      expect(row(id).madeId).toBe(credits.get(id));
      expect(await make(uuid(0xff))).toBe('nothing-to-do');
    });

    it.each<[string, BuyerObjection, string]>([
      ['an open dispute', { refusal: 'ACCOUNT_CHECK', code: 'dispute-open' }, 'ACCOUNT_CHECK'],
      [
        'an unverified address',
        { refusal: 'EMAIL_NOT_VERIFIED', code: 'email-not-verified' },
        'EMAIL_NOT_VERIFIED',
      ],
    ])('gives the points back for %s', async (_name, found, shown) => {
      objection = found;
      const id = await held();
      expect(await make(id)).toBe('returned');
      expect(row(id).refusal).toBe(shown);
      expectOne(id, 'RETURNED');
      expect(await make(id)).toBe('nothing-to-do');
      expectOne(id, 'RETURNED');
    });

    it('waits while the checks cannot be read, and makes it then', async () => {
      objection = new Error('down');
      const id = await held();
      expect(await make(id)).toBe('waiting');
      expect(row(id).sentAt).toBeNull();
      expect(await make(id)).toBe('nothing-to-do');
      objection = null;
      clock.advance(Temporal.Duration.from({ minutes: 2 }));
      expect(await make(id)).toBe('done');
      expectOne(id, 'DONE');
    });

    it('gives the points back when the owner refuses for good', async () => {
      refusal = { retry: false, code: 'wallet.cap-exceeded' };
      const id = await held();
      expect(await make(id)).toBe('returned');
      expect(row(id).refusal).toBe('NOT_AVAILABLE');
      expectOne(id, 'RETURNED');
    });

    it('never gives points back after an unclear answer, whatever is found against the buyer since', async () => {
      const id = await held();
      // The credit is made, but its answer is lost.
      during = () => {
        during = null;
        credits.set(id, uuid(0xc0));
        return Promise.reject(new Error('timeout'));
      };
      expect(await make(id)).toBe('waiting');
      objection = { refusal: 'ACCOUNT_CHECK', code: 'dispute-open' };
      refusal = { retry: false, code: 'wallet.disabled' };
      clock.advance(Temporal.Duration.from({ minutes: 2 }));
      expect(await make(id)).toBe('done');
      expectOne(id, 'DONE');
    });

    it('asks nobody while it is stopped: points not sent go back, the others wait', async () => {
      const fresh = await held();
      redemptions.switches.push({ version: 1, on: false });
      expect(await make(fresh)).toBe('returned');
      expect(row(fresh).refusal).toBe('STOPPED');
      expectOne(fresh, 'RETURNED');

      redemptions.switches.push({ version: 2, on: true });
      refusal = { retry: true, code: 'wallet.paused' };
      const waiting = await held();
      expect(await make(waiting)).toBe('waiting');
      refusal = null;
      settings = { ...settings, taxConfirmed: false };
      clock.advance(Temporal.Duration.from({ hours: 1 }));
      expect(await make(waiting)).toBe('waiting');
      expectOne(waiting, 'HELD');
      settings = { ...settings, taxConfirmed: 'fault' };
      clock.advance(Temporal.Duration.from({ hours: 1 }));
      // The delivery or the next run asks again.
      await expect(make(waiting)).rejects.toThrow('tax.unavailable');
      expectOne(waiting, 'HELD');
      settings = { ...settings, taxConfirmed: true };
      clock.advance(Temporal.Duration.from({ hours: 1 }));
      expect(await make(waiting)).toBe('done');
      expectOne(waiting, 'DONE');
    });

    it('lets a slow refusal of an overtaken try give nothing back', async () => {
      const id = await held();
      refusal = { retry: false, code: 'wallet.disabled' };
      // While the first try waits for its refusal, a second one starts and gets the credit.
      during = async () => {
        during = null;
        clock.advance(Temporal.Duration.from({ minutes: 3 }));
        const slow = refusal;
        refusal = null;
        expect(await make(id)).toBe('done');
        credits.delete(id);
        refusal = slow;
      };
      expect(await make(id)).toBe('nothing-to-do');
      expect(row(id).state).toBe('DONE');
      expect(balance()).toBe(400n);
    });

    it('asks no owner once its time is over: a later try may have given the points back', async () => {
      const id = await held();
      const slow = jest.spyOn(deps.checks, 'objection').mockImplementation(() => {
        clock.advance(Temporal.Duration.from({ minutes: 3 }));
        return Promise.resolve(null);
      });
      expect(await make(id)).toBe('waiting');
      expect(credits.size).toBe(0);
      slow.mockRestore();
      expect(await make(id)).toBe('done');
      expectOne(id, 'DONE');
    });

    it('gives an erased buyer neither', async () => {
      const id = await held();
      await forgetBuyer(deps, market, BUYER);
      expect(row(id)).toMatchObject({ state: 'ENDED', checkAt: null });
      expect(await make(id)).toBe('nothing-to-do');
      // Erased by a version of the code that knew no redemptions.
      await redemptions.save(market, { ...row(id), state: 'HELD', checkAt: T0 });
      expect(await make(id)).toBe('ended');
      expect(credits.size).toBe(0);
    });
  });

  it('looks at each redemption once a run, so those that fail stop no other', async () => {
    publish([reward(CREDIT, { points: 1 })]);
    const broken = new Set<string>();
    for (let n = 0; n < 60; n += 1) {
      if (n % 20 === 0) clock.advance(Temporal.Duration.from({ hours: 25 }));
      const id = await held();
      if (n < 55) broken.add(id);
    }
    const find = redemptions.find.bind(redemptions);
    jest
      .spyOn(redemptions, 'find')
      .mockImplementation((of, id) =>
        broken.has(id) ? Promise.reject(new Error('unreadable')) : find(of, id),
      );
    expect(await new FinishRedemptions(gate, deps).execute(system, {})).toEqual(
      ok({ done: 5, failed: 55, finished: true }),
    );
  });

  it('takes only the rewards of an owner that fails off the list', async () => {
    deps.makers.of('STORE_CREDIT')!.offered = () => Promise.reject(new Error('down'));
    const seen = await new ViewMyPoints(gate, deps).execute(buyer, {});
    expect(seen).toMatchObject({ ok: true, value: { available: 1000n } });
    expect(await redeem()).toEqual(err({ code: 'loyalty.reward-not-available' }));
  });

  it('finishes what stopped half-way, and fails the run for a buyer who waits for a day', async () => {
    publish([reward(CREDIT, { points: 10 })]);
    const all = [await held(), await held(), await held()];
    const finish = () => new FinishRedemptions(gate, deps).execute(system, {});
    refusal = { retry: true, code: 'wallet.paused' };
    expect(await finish()).toEqual(ok({ done: 3, failed: 0, finished: true }));
    expect(await finish()).toEqual(ok({ done: 0, failed: 0, finished: true }));
    clock.advance(Temporal.Duration.from({ hours: 25 }));
    expect(await finish()).toEqual(ok({ done: 0, failed: 3, finished: true }));
    // Stopped on purpose: no alert.
    redemptions.switches.push({ version: 1, on: false });
    clock.advance(Temporal.Duration.from({ hours: 7 }));
    expect(await finish()).toEqual(ok({ done: 3, failed: 0, finished: true }));
    redemptions.switches.push({ version: 2, on: true });
    refusal = null;
    clock.advance(Temporal.Duration.from({ hours: 7 }));
    expect(await finish()).toEqual(ok({ done: 3, failed: 0, finished: true }));
    expect(all.map((id) => row(id).state)).toEqual(['DONE', 'DONE', 'DONE']);
    expect(balance()).toBe(970n);
    expect((await new FinishRedemptions(gate, deps).execute(buyer, {})).ok).toBe(false);
  });
});
