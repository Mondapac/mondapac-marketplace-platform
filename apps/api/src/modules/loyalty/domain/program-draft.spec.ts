import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { costOf } from './program-cost';
import {
  earliestStart,
  earliestWorseStart,
  readProgramDraft,
  readProgramName,
  readStart,
  type DraftFacts,
} from './program-draft';
import { lossesOf } from './program-losses';
import {
  parseRateRows,
  rateRowsJson,
  type ProgramPromise,
  type ProgramVersion,
} from './program-terms';
import { parseRewards, rewardJson, type Reward } from './rewards';

const uuid = (n: number) => `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const [GOLD, SILVER, RETIRED] = [1, 2, 3].map((n) => uuid(n) as Id<'MembershipPlan'>) as [
  Id<'MembershipPlan'>,
  Id<'MembershipPlan'>,
  Id<'MembershipPlan'>,
];
const rewardId = (n: number) => uuid(100 + n) as Id<'LoyaltyReward'>;
const AT = Temporal.Instant.from('2027-03-01T09:00:00Z');

const shared = { on: true, perMonth: null, perYear: null };
const COUPON: Reward = {
  ...shared,
  id: rewardId(1),
  points: 500,
  benefit: { kind: 'COUPON', amountMinor: 500n, minSpendMinor: 4000n, days: 30 },
};
const DELIVERY: Reward = {
  ...shared,
  id: rewardId(2),
  points: 1200,
  benefit: { kind: 'FREE_DELIVERY', minSpendMinor: 0n, days: 30 },
};
const CREDIT: Reward = {
  ...shared,
  id: rewardId(3),
  points: 600,
  benefit: { kind: 'STORE_CREDIT', amountMinor: 500n },
};
const GOLD_MONTH: Reward = {
  ...shared,
  id: rewardId(4),
  points: 1000,
  perYear: 2,
  benefit: { kind: 'PLAN', planId: GOLD, months: 1, freeDeliveriesPerMonth: 1 },
};
const REWARDS = [COUPON, DELIVERY, CREDIT, GOLD_MONTH];
const row = (fromMinor: bigint, base: number, gold: number, on = true) => ({
  fromMinor,
  on,
  base,
  plans: new Map([[GOLD, gold]]),
});
const PROMISE: ProgramPromise = {
  rows: [row(0n, 100, 200), row(15000n, 125, 225)],
  rewards: REWARDS,
  expiryMonths: 12,
  activities: null,
};
const inForce = (promise: ProgramPromise): ProgramVersion => ({
  ...promise,
  version: 1,
  currency: 'AUD',
  effectiveFrom: AT,
  worse: false,
  publishedAt: AT,
  publishedBy: uuid(9) as Id<'Account'>,
  cancelledAt: null,
});
const FACTS: DraftFacts = {
  plans: [
    { id: GOLD, name: 'Gold', programName: 'Club', published: true },
    { id: SILVER, name: 'Silver', programName: 'Club', published: false },
  ],
  current: inForce(PROMISE),
  maxRewardMinor: 2000n,
  minDeliveryPoints: 1200,
  minPlanMonthPoints: 1000,
};
const sent = (promise: ProgramPromise = PROMISE) => ({
  rates: promise.rows.map(({ fromMinor, on, base, plans }) => ({
    fromMinor: String(fromMinor),
    on,
    base,
    plans: Object.fromEntries(plans),
  })),
  rewards: promise.rewards.map(rewardJson) as unknown[],
  expiryMonths: promise.expiryMonths as unknown,
});
const issuesOf = (input: object, facts = FACTS) =>
  readProgramDraft(input, facts).issues.map(({ path, code }) => `${path}:${code}`);

describe('a draft of the points program', () => {
  it('reads what was stored back, unchanged', () => {
    expect(readProgramDraft(sent(), FACTS)).toEqual({ draft: PROMISE, issues: [] });
    const stored: unknown[] = JSON.parse(
      JSON.stringify([rateRowsJson(PROMISE.rows), REWARDS.map(rewardJson)]),
    ) as unknown[];
    expect([parseRateRows(stored[0]), parseRewards(stored[1])]).toEqual([PROMISE.rows, REWARDS]);
    expect(parseRewards([{ ...rewardJson(COUPON), id: null }])).toBeNull();
    expect(parseRewards([{ ...rewardJson(COUPON), kind: 'CASH' }])).toBeNull();
  });

  it('names every wrong field of the rates', () => {
    const rates = (...rows: unknown[]) => issuesOf({ ...sent(), rates: rows });
    const good = sent().rates[0]!;
    expect(issuesOf({})).toEqual(['rates:type', 'rewards:type', 'expiryMonths:value']);
    expect(rates()).toEqual(['rates:type']);
    expect(rates(...Array.from({ length: 21 }, () => good))).toEqual(['rates:too-many']);
    expect(rates({ ...good, fromMinor: '1' })).toEqual(['rates.0.fromMinor:order']);
    expect(rates({ ...good, fromMinor: 0 })).toEqual(['rates.0.fromMinor:value']);
    expect(rates({ ...good, on: false })).toEqual(['rates.0.on:value']);
    expect(rates(good, good)).toEqual(['rates.1.fromMinor:order']);
    expect(rates({ ...good, base: 1.5 })).toEqual(['rates.0.base:value']);
    expect(rates({ ...good, base: 1001, plans: { [GOLD]: -1 } })).toEqual([
      `rates.0.plans.${GOLD}:value`,
      'rates.0.base:too-much',
    ]);
    expect(rates({ ...good, plans: { [RETIRED]: 100 } })).toEqual(['rates.0.plans:unknown-plan']);
    expect(rates({ ...good, note: 1 })).toEqual(['rates.0:unknown-field']);
    expect(rates('row')).toEqual(['rates.0:type']);
    expect(issuesOf({ ...sent(), expiryMonths: 61 })).toEqual(['expiryMonths:too-much']);
  });

  it('keeps the rate of a plan that was retired after it was published', () => {
    const rows = [{ ...row(0n, 100, 200), plans: new Map([[RETIRED, 150]]) }];
    const old = { ...PROMISE, rows };
    expect(issuesOf(sent(old), { ...FACTS, current: inForce(old) })).toEqual([]);
  });

  it('names every wrong field of the rewards', () => {
    const one = (reward: Reward, over: object, facts = FACTS) =>
      issuesOf({ ...sent(), rewards: [{ ...rewardJson(reward), ...over }] }, facts);
    expect(one(COUPON, { id: null })).toEqual([]);
    expect(one(COUPON, { id: rewardId(9) })).toEqual(['rewards.0.id:unknown']);
    expect(one(COUPON, { kind: 'CASH' })).toEqual(['rewards.0.kind:value']);
    expect(one(COUPON, { points: 0 })).toEqual(['rewards.0.points:value']);
    expect(one(COUPON, { perYaer: 1 })).toEqual(['rewards.0:unknown-field']);
    expect(one(COUPON, { amountMinor: '2001' })).toEqual(['rewards.0.amountMinor:too-much']);
    expect(one(COUPON, { minSpendMinor: '499' })).toEqual(['rewards.0.minSpendMinor:below-amount']);
    expect(one(CREDIT, { id: COUPON.id })).toEqual(['rewards.0.kind:changed']);
    expect(one(GOLD_MONTH, { planId: SILVER, on: false })).toEqual(['rewards.0.planId:changed']);
    expect(one(GOLD_MONTH, { planId: SILVER, id: null })).toEqual(['rewards.0.planId:unavailable']);
    expect(one(GOLD_MONTH, { planId: SILVER, id: null, on: false })).toEqual([]);
    // Nothing prices these two, so a mistyped number has to be stopped here.
    expect(one(DELIVERY, { points: 1199 })).toEqual(['rewards.0.points:too-few']);
    expect(one(GOLD_MONTH, { months: 2, points: 1999 })).toEqual(['rewards.0.points:too-few']);
    expect(one(GOLD_MONTH, { points: 1, on: false })).toEqual([]);
    // What buyers have now may stay after its plan was retired; a new one of it may not come.
    const retired = { ...FACTS, plans: [] };
    const plain = { rates: [{ ...sent().rates[0]!, plans: {} }] };
    const month = rewardJson(GOLD_MONTH);
    expect(issuesOf({ ...sent(), ...plain, rewards: [month] }, retired)).toEqual([]);
    expect(issuesOf({ ...sent(), ...plain, rewards: [{ ...month, id: null }] }, retired)).toEqual([
      'rewards.0.planId:unavailable',
    ]);
    expect(issuesOf({ ...sent(), rewards: [rewardJson(CREDIT), rewardJson(CREDIT)] })).toEqual([
      'rewards.1.id:duplicate',
    ]);
  });

  it.each([
    ['Mondapoint', 'Mondapoint'],
    ['  Monda   points ', 'Monda points'],
    ["Noor's & Co. 2", "Noor's & Co. 2"],
    ['نقاط', 'نقاط'],
    ['', null],
    ['x'.repeat(31), null],
    ['<b>x</b>', null],
    ['two\nlines', null],
    [7, null],
  ])('reads the name %j as %j', (raw, name) => {
    expect(readProgramName(raw)).toBe(name);
  });
});

describe('the start of a change', () => {
  const zone = 'Australia/Sydney';
  it('leaves 60 whole days and one for sending when it takes something away', () => {
    // 61 times 24 hours after 20:00 in Sydney, over the end of daylight saving: the next midnight.
    const day = earliestWorseStart(AT, zone, 60);
    expect(day.toString()).toBe('2027-05-02');
    const start = day.toZonedDateTime(zone).toInstant();
    expect(start.since(AT).total('hours')).toBeGreaterThanOrEqual(61 * 24);
    expect(readStart(day.toString(), { worse: true, missions: false }, AT, zone, 60)).toEqual({
      at: start,
    });
    const refused = (raw: unknown, worse: boolean) =>
      readStart(raw, { worse, missions: false }, AT, zone, 60);
    const issue = (code: string) => ({ issue: { path: 'startsOn', code } });
    expect(refused('2027-05-01', true)).toEqual(issue('notice'));
    expect(refused(null, true)).toEqual(issue('notice'));
    expect(refused(null, false)).toEqual({ at: AT });
    expect(refused('2027-03-01', false)).toEqual(issue('too-soon'));
    expect(refused('2027-03-02', false)).toEqual({
      at: Temporal.Instant.from('2027-03-01T13:00:00Z'),
    });
    expect(refused('2028-05-01', false)).toEqual(issue('too-far'));
    expect(refused('2027-02-30', false)).toEqual(issue('format'));
    expect(refused('1/5/2027', false)).toEqual(issue('format'));
  });
});

describe('the start of a change of the missions', () => {
  const zone = 'Australia/Sydney';
  const missions = { worse: false, missions: true };
  const issue = (code: string) => ({ issue: { path: 'startsOn', code } });

  it('begins a month, and leaves the notice time when buyers lose something else too', () => {
    expect(earliestStart({ worse: false, missions: false }, AT, zone, 60)).toBeNull();
    expect(earliestStart(missions, AT, zone, 60)?.toString()).toBe('2027-04-01');
    expect(earliestStart({ worse: true, missions: true }, AT, zone, 60)?.toString()).toBe(
      '2027-06-01',
    );
    // On the last day of a month, the next day begins one.
    const last = Temporal.Instant.from('2027-03-31T09:00:00Z');
    expect(earliestStart(missions, last, zone, 60)?.toString()).toBe('2027-04-01');
    expect(readStart(null, missions, AT, zone, 60)).toEqual(issue('month-start'));
    expect(readStart('2027-04-02', missions, AT, zone, 60)).toEqual(issue('month-start'));
    expect(readStart('2027-05-02', { worse: true, missions: true }, AT, zone, 60)).toEqual(
      issue('month-start'),
    );
    expect(readStart('2027-04-01', missions, AT, zone, 60)).toEqual({
      at: Temporal.PlainDate.from('2027-04-01').toZonedDateTime(zone).toInstant(),
    });
  });
});

describe('the missions of a draft', () => {
  const activities = {
    ways: [{ kind: 'NEW_SHOP' as const, on: true, points: 30, perMonth: 3, shops: null }],
    monthCap: 200,
    monthBudget: 5000,
  };

  it('stay as they are when a request says nothing about them, and end with null', () => {
    const facts = { ...FACTS, current: inForce({ ...PROMISE, activities }) };
    const read = (over: object) => readProgramDraft({ ...sent(), ...over }, facts);
    expect(read({})).toMatchObject({ draft: { activities }, issues: [] });
    expect(read({ activities: null })).toMatchObject({ draft: { activities: null }, issues: [] });
    expect(readProgramDraft(sent(), { ...FACTS, current: null }).draft.activities).toBeNull();
    expect(issuesOf({ ...sent(), activities: { ...activities, monthBudget: 100 } })).toEqual([
      'activities.monthBudget:below-cap',
    ]);
  });

  it('cost at most the budget of a month', () => {
    // 100 points give A$1.00 back at most.
    expect(costOf({ ...PROMISE, activities }, 2)).toMatchObject({ activitiesMinor: 5000n });
    const off = { ...activities, ways: [{ ...activities.ways[0]!, on: false }] };
    expect(costOf({ ...PROMISE, activities: off }, 2)).toMatchObject({ activitiesMinor: null });
  });
});

describe('what a version takes away', () => {
  const swap = (from: Reward, to: Partial<Reward>) =>
    REWARDS.map((one) => (one === from ? { ...one, ...to } : one));
  const kinds = (over: Partial<ProgramPromise>) =>
    lossesOf(PROMISE, { ...PROMISE, ...over }).map((loss) =>
      loss.kind === 'REWARD'
        ? `${loss.rewardId === COUPON.id ? 'coupon' : 'other'} ${loss.change}`
        : loss.kind,
    );

  it('finds none in more points, cheaper rewards and a longer life', () => {
    expect(
      kinds({
        rows: [row(0n, 150, 200), row(10000n, 150, 250)],
        rewards: [...swap(COUPON, { points: 400 }), { ...CREDIT, id: rewardId(8) }],
        expiryMonths: 24,
      }),
    ).toEqual([]);
  });

  it('finds a lower rate at every order amount, also a range that moved or went off', () => {
    const lost = (rows: ProgramPromise['rows']) => lossesOf(PROMISE, { ...PROMISE, rows });
    expect(lost([row(0n, 100, 175), row(15000n, 125, 225)])).toEqual([
      { kind: 'RATE', planId: GOLD, fromMinor: 0n, before: 200, after: 175 },
    ]);
    const off = [
      { kind: 'RATE', planId: null, fromMinor: 15000n, before: 125, after: 100 },
      { kind: 'RATE', planId: GOLD, fromMinor: 15000n, before: 225, after: 200 },
    ];
    expect(lost([row(0n, 100, 200), row(15000n, 125, 225, false)])).toEqual(off);
    expect(lost([row(0n, 100, 200), row(20000n, 125, 225)])).toEqual(off);
    // A plan that lost its own rate falls back to the base rate.
    expect(lost([{ ...row(0n, 100, 0), plans: new Map() }, row(15000n, 125, 225)])).toEqual([
      { kind: 'RATE', planId: GOLD, fromMinor: 0n, before: 200, after: 100 },
    ]);
  });

  it('finds a dearer, worse or missing reward and a shorter life', () => {
    expect(kinds({ rewards: swap(COUPON, { points: 501 }) })).toEqual(['coupon DEARER']);
    expect(kinds({ rewards: swap(COUPON, { on: false }) })).toEqual(['coupon REMOVED']);
    expect(kinds({ rewards: REWARDS.slice(1) })).toEqual(['coupon REMOVED']);
    expect(kinds({ rewards: swap(COUPON, { perMonth: 1 }) })).toEqual(['coupon WORSE']);
    const benefit = (over: object) =>
      ({ benefit: { ...COUPON.benefit, ...over } }) as Partial<Reward>;
    for (const over of [{ amountMinor: 499n }, { minSpendMinor: 4001n }, { days: 29 }]) {
      expect(kinds({ rewards: swap(COUPON, benefit(over)) })).toEqual(['coupon WORSE']);
    }
    for (const over of [
      { months: 0 },
      { freeDeliveriesPerMonth: null },
      { freeDeliveriesPerMonth: 0 },
    ]) {
      const worse = { benefit: { ...GOLD_MONTH.benefit, ...over } } as Partial<Reward>;
      expect(kinds({ rewards: swap(GOLD_MONTH, worse) })).toEqual(['other WORSE']);
    }
    expect(kinds({ expiryMonths: 9 })).toEqual(['LIFE']);
    // A reward that was off was never promised.
    const off = { ...PROMISE, rewards: swap(COUPON, { on: false }) };
    expect(lossesOf(off, { ...PROMISE, rewards: REWARDS.slice(1) })).toEqual([]);
  });
});

describe('the cost of the points', () => {
  it('counts the reward that gives the most money for its points, rounded up', () => {
    // 100 points for A$1.00: 1 point each is 1%, 2.25 are 2.25%.
    expect(costOf(PROMISE, 2)).toEqual({
      rows: [
        { fromMinor: 0n, baseMinor: 100n, plans: new Map([[GOLD, 200n]]) },
        { fromMinor: 15000n, baseMinor: 125n, plans: new Map([[GOLD, 225n]]) },
      ],
      lowBps: 100,
      highBps: 225,
      activitiesMinor: null,
    });
    expect(costOf({ ...PROMISE, rewards: [CREDIT] }, 2)).toMatchObject({
      lowBps: 84,
      highBps: 188,
    });
    // In a currency without minor units, ¥500 for 500 points give all of a point back.
    expect(costOf(PROMISE, 0)).toMatchObject({ lowBps: 10_000 });
    expect(costOf({ ...PROMISE, rewards: [DELIVERY, GOLD_MONTH] }, 2)).toBeNull();
  });
});
