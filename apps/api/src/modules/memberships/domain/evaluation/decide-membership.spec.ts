import { Temporal } from '@mondapac/shared-kernel';
import { PurchaseLedger } from '../../application/testing/purchase-ledger';
import type { ConditionTree, ConditionUse } from '../version-content';
import type { Purchases } from './conditions';
import {
  decideMembership,
  monthsEnd,
  periodEnd,
  progressOf,
  questionKey,
  questionsOf,
  type DecisionInput,
  type Source,
} from './decide-membership';
import type { PlanRules, VersionRules } from './plan-rules';

// The rules of membership plan v5.2 sections 5 and 6, one by one, in the zone of each Market fixture
// and in one with a clock change.

const at = (text: string) => Temporal.Instant.from(text);
const EVERYONE: ConditionTree = { mode: 'all', items: [] };
const spend = (amountMinor: number, days = 90): ConditionUse => ({
  key: 'orders.spend',
  value: { amount: { amountMinor, currency: 'AUD' }, days },
});
const orders = (count: number, minimum = 3_000): ConditionUse => ({
  key: 'orders.count',
  value: { count, days: 90, minOrder: { amountMinor: minimum, currency: 'AUD' } },
});
const accountAge: ConditionUse = { key: 'customers.account-age', value: { minDays: 10 } };
const tree = (mode: 'all' | 'any', ...items: ConditionTree['items'][number][]): ConditionTree => ({
  mode,
  items,
});

const version = (id: string, rules: Partial<VersionRules> = {}): VersionRules => ({
  id,
  audience: EVERYONE,
  entry: EVERYONE,
  stay: EVERYONE,
  lengthDays: 90,
  ...rules,
});
const plan = (id: string, rank: number, live: VersionRules | null, more: Partial<PlanRules> = {}) =>
  ({ id, rank, live, isDefault: false, retired: false, ...more }) satisfies PlanRules;

const BRONZE = plan('bronze', 1, version('b1', { lengthDays: null }), { isDefault: true });
const SILVER = plan('silver', 2, version('s1', { entry: tree('any', spend(25_000), orders(5)) }));
const GOLD = plan('gold', 3, version('g1', { entry: tree('any', spend(50_000), orders(10)) }));
const CLUB = [BRONZE, SILVER, GOLD];
const ZONE = 'Australia/Brisbane';
const NOW = at('2026-06-10T02:00:00Z');

const input = (more: Partial<DecisionInput> = {}): DecisionInput => ({
  now: NOW,
  zone: ZONE,
  open: true,
  paused: false,
  plans: CLUB,
  sources: [],
  ...more,
});
const from =
  (ledger: PurchaseLedger, zone = ZONE): Purchases =>
  (question) =>
    ledger.answer(zone, question);
const unknown: Purchases = () => null;
const source = (id: string, more: Partial<Source> = {}): Source => ({
  id,
  planId: 'silver',
  kind: 'orders',
  startsAt: at('2026-05-01T02:00:00Z'),
  endsAt: at('2026-07-30T14:00:00Z'),
  version: SILVER.live,
  ...more,
});
const none = () => new PurchaseLedger();

describe('reaching a plan by conditions', () => {
  it.each([
    ['nothing', none(), 'bronze', 'default'],
    ['just under both', none().buy(NOW.subtract({ hours: 1 }), 24_999), 'bronze', 'default'],
    ['the spend', none().buy(NOW.subtract({ hours: 1 }), 25_000), 'silver', 'orders'],
    ['a higher spend', none().buy(NOW.subtract({ hours: 1 }), 50_000), 'gold', 'orders'],
  ])('with %s gives %s', (_name, ledger, planId, kind) => {
    const { effective, uncertain } = decideMembership(input(), from(ledger));
    expect(effective).toMatchObject({ planId, kind });
    expect(uncertain).toBe(false);
  });

  it('counts orders from the smallest order the condition names', () => {
    const ledger = none();
    for (let n = 1; n <= 4; n += 1) ledger.buy(NOW.subtract({ hours: n }), 3_000);
    ledger.buy(NOW.subtract({ hours: 5 }), 2_999);
    expect(decideMembership(input(), from(ledger)).effective?.planId).toBe('bronze');
    ledger.buy(NOW.subtract({ hours: 6 }), 3_000);
    expect(decideMembership(input(), from(ledger)).effective?.planId).toBe('silver');
  });

  it('lasts 90 whole days after the day it was reached, to the end of the last one', () => {
    const ledger = none().buy(NOW.subtract({ hours: 1 }), 25_000);
    const { starts, reviewAt } = decideMembership(input(), from(ledger));
    // Reached on 10 June in Brisbane; 8 September is the 90th day after it.
    expect(starts[0]?.endsAt?.toString()).toBe('2026-09-08T14:00:00Z');
    expect(reviewAt?.toString()).toBe('2026-09-08T14:00:00Z');
  });

  it.each([
    ['Australia/Sydney', '2026-09-20T02:00:00Z', '2026-12-19T13:00:00Z'],
    ['Asia/Tehran', '2026-06-10T02:00:00Z', '2026-09-08T20:30:00Z'],
    // From midnight itself (a renewal) the days are exactly 90.
    [ZONE, '2026-06-09T14:00:00Z', '2026-09-07T14:00:00Z'],
  ])('ends at midnight of %s, across a clock change too', (zone, start, end) => {
    expect(periodEnd(at(start), 90, zone).toString()).toBe(end);
  });

  it('needs all of an "all" group and one of an "any" group, one level down', () => {
    const nested = tree('all', spend(10_000), tree('any', orders(2), spend(40_000)) as never);
    const plans = [BRONZE, plan('silver', 2, version('s1', { entry: nested }))];
    const planOf = (ledger: PurchaseLedger) =>
      decideMembership(input({ plans }), from(ledger)).effective?.planId;
    const day = NOW.subtract({ hours: 2 });
    expect(planOf(none().buy(day, 10_000))).toBe('bronze');
    expect(planOf(none().buy(day, 7_000).buy(day, 3_000))).toBe('silver');
    expect(planOf(none().buy(day, 40_000))).toBe('silver');
  });

  it('never lets anyone in by an empty tree, in either mode', () => {
    for (const mode of ['all', 'any'] as const) {
      const plans = [BRONZE, plan('gift', 5, version('x', { entry: tree(mode) }))];
      expect(decideMembership(input({ plans }), from(none())).effective?.planId).toBe('bronze');
    }
  });

  it('leaves out a plan that is retired or has no live version, and one not for the member', () => {
    const rich = from(none().buy(NOW.subtract({ hours: 1 }), 90_000));
    const planOf = (gold: PlanRules) =>
      decideMembership(input({ plans: [BRONZE, SILVER, gold] }), rich).effective?.planId;
    expect(planOf(GOLD)).toBe('gold');
    expect(planOf({ ...GOLD, retired: true })).toBe('silver');
    expect(planOf({ ...GOLD, live: null })).toBe('silver');
    const audience = tree('all', spend(100_000));
    expect(planOf({ ...GOLD, live: { ...GOLD.live!, audience } })).toBe('silver');
  });
});

describe('what is not known', () => {
  it('gives no new level and says so', () => {
    const decision = decideMembership(input(), unknown);
    expect(decision).toMatchObject({ starts: [], ends: [], uncertain: true });
    expect(decision.effective?.planId).toBe('bronze');
  });

  it('takes no level away, inside its period or at its end', () => {
    for (const now of [NOW, at('2026-08-15T00:00:00Z')]) {
      const decision = decideMembership(input({ now, sources: [source('a')] }), unknown);
      expect(decision).toMatchObject({ starts: [], ends: [] });
      expect(decision.effective).toMatchObject({ planId: 'silver', sourceId: 'a' });
    }
  });

  it('is the answer of a condition without data, unless the rest of the tree decides', () => {
    const rich = from(none().buy(NOW.subtract({ hours: 1 }), 30_000));
    const decide = (entry: ConditionTree | null) =>
      decideMembership(input({ plans: [BRONZE, plan('p', 2, version('p1', { entry }))] }), rich);
    expect(decide(tree('all', spend(25_000), accountAge))).toMatchObject({
      effective: { planId: 'bronze' },
      uncertain: true,
    });
    expect(decide(tree('any', spend(25_000), accountAge)).effective?.planId).toBe('p');
    expect(decide(tree('all', spend(90_000), accountAge)).uncertain).toBe(false);
    // A stored tree that the library no longer reads.
    expect(decide(null)).toMatchObject({ effective: { planId: 'bronze' }, uncertain: true });
  });
});

describe('the end of a level', () => {
  const END = at('2026-07-30T14:00:00Z');
  const held = (now: Temporal.Instant, more: Partial<DecisionInput> = {}) =>
    input({ now, sources: [source('a')], ...more });

  it('goes on for the next 90 days when the days of the period reach it again', () => {
    const ledger = none().buy('2026-07-01T00:00:00Z', 25_000);
    const decision = decideMembership(held(END), from(ledger));
    expect(decision.ends).toMatchObject([{ reason: 'renewed', at: END }]);
    expect(decision.starts).toMatchObject([{ planId: 'silver', startsAt: END }]);
    expect(decision.starts[0]?.endsAt?.toString()).toBe('2026-10-28T14:00:00Z');
  });

  it('falls to the plan those days reach, or to the default plan', () => {
    const gold = source('a', { planId: 'gold', version: GOLD.live });
    const ledger = none().buy('2026-07-01T00:00:00Z', 25_000);
    const down = decideMembership(held(END, { sources: [gold] }), from(ledger));
    expect(down.ends).toMatchObject([{ reason: 'not-met' }]);
    expect(down.effective).toMatchObject({ planId: 'silver', kind: 'orders' });
    const out = decideMembership(held(END, { sources: [gold] }), from(none()));
    expect(out.effective).toMatchObject({ planId: 'bronze', kind: 'default' });
  });

  it('does not use the purchases that reached the level a second time', () => {
    const ledger = none().buy('2026-05-01T01:00:00Z', 25_000);
    expect(decideMembership(held(END), from(ledger)).ends).toMatchObject([{ reason: 'not-met' }]);
  });

  it('gives the same answer when it is looked at late', () => {
    const ledger = none().buy('2026-07-01T00:00:00Z', 25_000).buy('2026-08-05T00:00:00Z', 1_000);
    const inTime = decideMembership(held(END), from(ledger));
    const late = decideMembership(held(END.add({ hours: 24 * 9 })), from(ledger));
    expect(late.ends).toEqual(inTime.ends);
    expect(late.starts).toEqual(inTime.starts);
    // Bought after the end: too late to keep the level that ended, but it counts from now on.
    const after = none().buy('2026-08-05T00:00:00Z', 25_000);
    const missed = decideMembership(held(END.add({ hours: 24 * 9 })), from(after));
    expect(missed.ends).toMatchObject([{ reason: 'not-met', at: END }]);
    expect(missed.starts).toMatchObject([{ startsAt: END.add({ hours: 24 * 9 }) }]);
  });

  it('starts from the present when a whole period went by', () => {
    const ledger = none().buy('2026-07-01T00:00:00Z', 25_000);
    const decision = decideMembership(held(at('2027-02-01T00:00:00Z')), from(ledger));
    expect(decision.ends).toMatchObject([{ reason: 'expired' }]);
    expect(decision.effective?.planId).toBe('bronze');
  });

  it('checks the staying conditions of the live version when it has some', () => {
    const stay = tree('all', spend(5_000));
    const plans = [BRONZE, { ...SILVER, live: { ...SILVER.live!, id: 's2', stay } }];
    const ledger = none().buy('2026-07-01T00:00:00Z', 5_000);
    const decision = decideMembership(held(END, { plans }), from(ledger));
    expect(decision.starts).toMatchObject([{ planId: 'silver', version: { id: 's2' } }]);
  });

  it('ends for good when the plan was retired', () => {
    const plans = [BRONZE, { ...SILVER, retired: true }, GOLD];
    const ledger = none().buy('2026-05-01T01:00:00Z', 25_000).buy('2026-07-01T00:00:00Z', 30_000);
    const before = decideMembership(held(NOW, { plans }), from(ledger));
    expect(before.effective?.planId).toBe('silver');
    const decision = decideMembership(held(END, { plans }), from(ledger));
    expect(decision.ends).toMatchObject([{ reason: 'expired' }]);
    expect(decision.effective?.planId).toBe('bronze');
  });
});

describe('inside a period', () => {
  const reached = () => none().buy('2026-05-01T01:00:00Z', 25_000);

  it('buying nothing more changes nothing', () => {
    const decision = decideMembership(input({ sources: [source('a')] }), from(reached()));
    expect(decision).toMatchObject({ ends: [], starts: [], effective: { planId: 'silver' } });
  });

  it('a refund ends the level that rested on it, and one for a fault does not', () => {
    const own = decideMembership(input({ sources: [source('a')] }), from(reached().refund(0, 1)));
    expect(own.ends).toMatchObject([{ reason: 'refunded', at: NOW }]);
    expect(own.effective?.planId).toBe('bronze');
    const fault = from(reached().refund(0, 25_000, true));
    expect(decideMembership(input({ sources: [source('a')] }), fault).ends).toEqual([]);
  });

  it('a refund does not end a level that later purchases carry', () => {
    const ledger = reached().refund(0, 25_000).buy('2026-06-01T00:00:00Z', 25_000);
    expect(decideMembership(input({ sources: [source('a')] }), from(ledger)).ends).toEqual([]);
  });

  it('a higher plan starts beside the level already held', () => {
    const ledger = reached().buy('2026-06-01T00:00:00Z', 25_000);
    const decision = decideMembership(input({ sources: [source('a')] }), from(ledger));
    expect(decision.ends).toEqual([]);
    expect(decision.effective?.planId).toBe('gold');
  });

  it('keeps the version it was reached with when a stricter one is published', () => {
    const strict = { ...SILVER, live: version('s2', { entry: tree('any', spend(80_000)) }) };
    const decision = decideMembership(
      input({ sources: [source('a')], plans: [BRONZE, strict] }),
      from(reached()),
    );
    expect(decision.effective).toMatchObject({ planId: 'silver', versionId: 's1' });
  });
});

describe('several ways in', () => {
  const pass = source('pass', {
    planId: 'gold',
    kind: 'pass',
    version: GOLD.live,
    endsAt: at('2026-07-01T00:00:00Z'),
  });

  it('gives the highest, and the level below it when the pass ends', () => {
    const ledger = none().buy('2026-05-01T01:00:00Z', 25_000);
    const sources = [source('a'), pass];
    const both = decideMembership(input({ sources }), from(ledger));
    expect(both.effective).toMatchObject({ planId: 'gold', kind: 'pass', until: pass.endsAt });
    expect(both.reviewAt).toEqual(pass.endsAt);
    const later = decideMembership(input({ sources, now: pass.endsAt! }), from(ledger));
    expect(later.ends).toMatchObject([{ source: { id: 'pass' }, reason: 'expired' }]);
    expect(later.effective).toMatchObject({ planId: 'silver', kind: 'orders', sourceId: 'a' });
  });

  it('lets a level be reached under a pass of a higher plan', () => {
    const ledger = none().buy(NOW.subtract({ hours: 1 }), 25_000);
    const decision = decideMembership(input({ sources: [pass] }), from(ledger));
    expect(decision.starts).toMatchObject([{ planId: 'silver' }]);
    expect(decision.effective?.kind).toBe('pass');
  });

  it('of two ways into one plan shows the one that lasts longer', () => {
    const forever = source('admin', { planId: 'gold', kind: 'admin', endsAt: null, version: null });
    const { effective } = decideMembership(input({ sources: [pass, forever] }), from(none()));
    expect(effective).toMatchObject({ kind: 'admin', until: null, versionId: null });
  });

  it('waits for a pass that starts later', () => {
    const next = { ...pass, startsAt: at('2026-06-20T00:00:00Z') };
    const decision = decideMembership(input({ sources: [next] }), from(none()));
    expect(decision.effective?.planId).toBe('bronze');
    expect(decision.reviewAt).toEqual(next.startsAt);
  });
});

describe('a program that is off', () => {
  it('starts and ends no level and shows none, but keeps what was bought or given', () => {
    const rich = from(none().buy(NOW.subtract({ hours: 1 }), 90_000));
    const off = decideMembership(input({ open: false, sources: [source('a')] }), rich);
    expect(off).toMatchObject({ starts: [], ends: [], effective: null, uncertain: false });
    const given = source('b', { kind: 'pass' });
    expect(
      decideMembership(input({ open: false, sources: [given] }), rich).effective,
    ).toMatchObject({ planId: 'silver', kind: 'pass' });
    expect(progressOf(input({ open: false }), null, rich)).toEqual({ next: null, keep: null });
  });
});

describe('progress', () => {
  it('says what is missing for the next plan and for keeping this one', () => {
    const ledger = none().buy('2026-05-01T01:00:00Z', 25_000).buy('2026-06-01T00:00:00Z', 4_000);
    const held = input({ sources: [source('a')] });
    const { effective } = decideMembership(held, from(ledger));
    const { next, keep } = progressOf(held, effective, from(ledger));
    expect(next).toMatchObject({
      planId: 'gold',
      conditions: {
        mode: 'any',
        items: [
          { have: 29_000n, need: 50_000n },
          { have: 2n, need: 10n },
        ],
      },
    });
    // Only what was bought since the level began counts for keeping it.
    expect(keep).toMatchObject({
      items: [
        { have: 4_000n, need: 25_000n },
        { have: 1n, need: 5n },
      ],
    });
  });

  it('has no numbers when the purchases are not known, and no next above the top plan', () => {
    const { next } = progressOf(input(), null, unknown);
    expect(next?.conditions.items[0]).toMatchObject({ have: null, verdict: 'unknown' });
    const top = { planId: 'gold', kind: 'pass', sourceId: 'p', versionId: null, until: null };
    expect(progressOf(input(), top as never, unknown).next).toBeNull();
  });
});

describe('properties over many random buyers', () => {
  /** mulberry32: the same numbers in every run. */
  const random = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const RANK: Record<string, number> = { bronze: 1, silver: 2, gold: 3 };

  it('buying more, or a refund less, never gives a lower plan; and every read was asked before', () => {
    const next = random(20261224);
    for (let run = 0; run < 400; run += 1) {
      const less = none();
      const more = none();
      for (let n = Math.floor(next() * 14); n > 0; n -= 1) {
        const day = NOW.subtract({ hours: Math.floor(next() * 24 * 130) + 1 });
        const goods = Math.floor(next() * 12_000);
        const refund = next() < 0.2 ? Math.floor(next() * goods) : 0;
        const index = less.bought.length;
        less.buy(day, goods).refund(index, refund);
        more.buy(day, goods + Math.floor(next() * 6_000)).refund(index, Math.floor(refund / 2));
      }
      const endsAt = NOW.add({ hours: Math.floor((next() - 0.4) * 24 * 90) });
      const sources =
        next() < 0.5
          ? []
          : [source('a', { endsAt, startsAt: endsAt.subtract({ hours: 24 * 90 }) })];
      const asked = input({ sources });
      const keys = new Set(questionsOf(asked).map(questionKey));
      const rankWith = (ledger: PurchaseLedger) => {
        const purchases: Purchases = (question) => {
          expect(keys.has(questionKey(question))).toBe(true);
          return ledger.answer(ZONE, question);
        };
        const { effective } = decideMembership(asked, purchases);
        progressOf(asked, effective, purchases);
        return RANK[effective!.planId]!;
      };
      expect(rankWith(more)).toBeGreaterThanOrEqual(rankWith(less));
    }
  });
});

describe('the end of whole months', () => {
  it.each([
    ['a day in a month', '2027-01-10T02:00:00Z', 1, 'Australia/Brisbane', '2027-02-10T14:00:00Z'],
    [
      'the last day of a long month',
      '2027-01-31T02:00:00Z',
      1,
      'Australia/Brisbane',
      '2027-02-28T14:00:00Z',
    ],
    ['a leap year', '2028-01-31T02:00:00Z', 1, 'Australia/Brisbane', '2028-02-29T14:00:00Z'],
    ['midnight itself', '2027-01-09T14:00:00Z', 1, 'Australia/Brisbane', '2027-02-09T14:00:00Z'],
    [
      'midnight of a day the month lacks',
      '2027-01-30T14:00:00Z',
      1,
      'Australia/Brisbane',
      '2027-02-28T14:00:00Z',
    ],
    ['a year', '2027-01-10T02:00:00Z', 12, 'Australia/Brisbane', '2028-01-10T14:00:00Z'],
    [
      'a clock change in between',
      '2027-03-20T02:00:00Z',
      1,
      'Australia/Sydney',
      '2027-04-20T14:00:00Z',
    ],
  ])('%s', (_name, start, months, zone, end) => {
    expect(monthsEnd(at(start), months, zone).toString()).toBe(end);
  });
});
