import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  activitiesJson,
  activityLossesOf,
  awardsOf,
  monthOf,
  myWays,
  parseActivities,
  readActivities,
  standingOf,
  type ActivityAward,
  type ActivityFacts,
  type ActivityTerms,
  type ActivityWay,
  type BoughtPart,
  type LiveAward,
} from './activities';
import type { FieldIssue } from './rewards';

const MONTH = '2027-03-01';
const way = (over: Partial<ActivityWay> & Pick<ActivityWay, 'kind'>): ActivityWay => ({
  on: true,
  points: 30,
  perMonth: over.kind === 'NEW_SHOP' || over.kind === 'NEW_CATEGORY' ? 2 : null,
  shops: over.kind === 'SHOPS_IN_MONTH' ? 3 : null,
  ...over,
});
const terms = (ways: readonly ActivityWay[], over: Partial<ActivityTerms> = {}): ActivityTerms => ({
  ways,
  monthCap: 200,
  monthBudget: 10_000,
  ...over,
});
const part = (n: number, over: Partial<BoughtPart> = {}): BoughtPart => ({
  sellerOrderId: `part-${n}` as Id<'SellerOrder'>,
  orderId: 'order' as Id<'Order'>,
  shop: { sellerId: `shop-${n}` as Id<'Seller'>, month: MONTH },
  given: 10n,
  reversed: 0n,
  state: 'WAITING',
  ...over,
});
const live = (over: Partial<LiveAward>): LiveAward => ({
  kind: 'NEW_SHOP',
  subject: 'shop-0',
  month: MONTH,
  points: 30,
  ...over,
});

describe('the terms of the missions', () => {
  const read = (over: object) => {
    const issues: FieldIssue[] = [];
    readActivities({ ...activitiesJson(terms([way({ kind: 'NEW_SHOP' })])), ...over }, issues);
    return issues;
  };
  const one = (over: object) => ({ ways: [{ ...way({ kind: 'NEW_SHOP' }), ...over }] });

  it.each([
    [{}, []],
    [{ ways: 'x' }, [['activities', 'type']]],
    [{ extra: 1 }, [['activities', 'unknown-field']]],
    [
      { monthCap: 0 },
      [
        ['activities.monthCap', 'value'],
        ['activities.ways.0.points', 'above-cap'],
      ],
    ],
    [
      { monthCap: 10_001 },
      [
        ['activities.monthCap', 'too-much'],
        ['activities.ways.0.points', 'above-cap'],
      ],
    ],
    [{ monthBudget: 199 }, [['activities.monthBudget', 'below-cap']]],
    [{ monthBudget: '9' }, [['activities.monthBudget', 'value']]],
    [one({ points: 201 }), [['activities.ways.0.points', 'above-cap']]],
    [one({ points: 1.5 }), [['activities.ways.0.points', 'value']]],
    [one({ on: 1 }), [['activities.ways.0.on', 'type']]],
    [one({ perMonth: 21 }), [['activities.ways.0.perMonth', 'too-much']]],
    [one({ perMonth: null }), [['activities.ways.0.perMonth', 'value']]],
    [one({ shops: 3 }), [['activities.ways.0.shops', 'value']]],
    [one({ note: 'x' }), [['activities.ways.0', 'unknown-field']]],
    [one({ kind: 'REVIEW' }), [['activities.ways.0', 'type']]],
    [{ ways: [way({ kind: 'SHOPS_IN_MONTH', shops: 1 })] }, [['activities.ways.0.shops', 'value']]],
    [
      { ways: [way({ kind: 'NEW_SHOP' }), way({ kind: 'NEW_SHOP' })] },
      [['activities.ways.1', 'type']],
    ],
  ])('reads %j', (over, wrong) => {
    expect(read(over)).toEqual(wrong.map(([path, code]) => ({ path, code })));
  });

  it('reads back what it stores, and nothing it does not understand', () => {
    const all = terms([way({ kind: 'NEW_CATEGORY' }), way({ kind: 'SHOPS_IN_MONTH' })]);
    const stored = activitiesJson(all);
    expect(stored.ways.map(({ kind }) => kind)).toEqual(['SHOPS_IN_MONTH', 'NEW_CATEGORY']);
    expect(activitiesJson(parseActivities(stored)!)).toEqual(stored);
    expect(parseActivities(null)).toBeNull();
    expect(parseActivities({ ...stored, monthCap: 0 })).toBeUndefined();
    expect(parseActivities('x')).toBeUndefined();
  });

  it('knows what a change takes away', () => {
    const [shop, shops] = [way({ kind: 'NEW_SHOP' }), way({ kind: 'SHOPS_IN_MONTH' })];
    const before = terms([shop, shops]);
    const lost = (after: ActivityTerms | null) =>
      activityLossesOf(before, after).map(({ kind, change }) => `${kind ?? 'cap'} ${change}`);
    expect(lost(before)).toEqual([]);
    expect(
      lost(
        terms([
          { ...shop, points: 40, perMonth: 3 },
          { ...shops, shops: 2 },
        ]),
      ),
    ).toEqual([]);
    expect(lost(terms([shop, shops], { monthBudget: 200 }))).toEqual([]);
    expect(lost(null)).toEqual(['NEW_SHOP REMOVED', 'SHOPS_IN_MONTH REMOVED']);
    expect(lost(terms([{ ...shop, on: false }, shops]))).toEqual(['NEW_SHOP REMOVED']);
    expect(
      lost(
        terms([
          { ...shop, points: 29, perMonth: 1 },
          { ...shops, shops: 4 },
        ]),
      ),
    ).toEqual(['NEW_SHOP LESS', 'NEW_SHOP HARDER', 'SHOPS_IN_MONTH HARDER']);
    expect(lost(terms([shop, shops], { monthCap: 100 }))).toEqual(['cap LESS']);
    expect(activityLossesOf(null, before)).toEqual([]);
  });
});

describe('the month of an instant', () => {
  it('is the one of the zone', () => {
    const at = Temporal.Instant.from('2027-03-31T14:30:00Z');
    expect(monthOf(at, 'Australia/Brisbane')).toBe('2027-04-01');
    expect(monthOf(at, 'UTC')).toBe('2027-03-01');
  });
});

describe('what an order brings', () => {
  const NONE: ActivityFacts = {
    firstOrder: false,
    accountComplete: false,
    newShops: [],
    newCategories: [],
  };
  const brings = (
    ways: readonly ActivityWay[],
    facts: Partial<ActivityFacts>,
    {
      parts = [part(1)],
      others = [],
      had = [],
      cap = 200,
    }: {
      parts?: readonly BoughtPart[];
      others?: readonly BoughtPart[];
      had?: readonly LiveAward[];
      cap?: number;
    } = {},
  ) =>
    awardsOf(
      { month: MONTH, parts },
      terms(ways, { monthCap: cap }),
      { ...NONE, ...facts },
      [...parts, ...others],
      had,
    ).map(({ kind, subject, points }) => `${kind} ${subject} ${points}`);
  const first = way({ kind: 'FIRST_ORDER', points: 100 });
  const shops = way({ kind: 'SHOPS_IN_MONTH', points: 100 });
  const shop = way({ kind: 'NEW_SHOP' });
  const newShops = [1, 2, 3].map((n) => part(n).sellerOrderId);

  it('gives what is once only once, and only while it is on', () => {
    const facts = { firstOrder: true, accountComplete: true };
    const account = way({ kind: 'ACCOUNT_COMPLETE', points: 50 });
    expect(brings([account, first], facts)).toEqual([
      'FIRST_ORDER once 100',
      'ACCOUNT_COMPLETE once 50',
    ]);
    expect(brings([{ ...account, on: false }, first], facts)).toEqual(['FIRST_ORDER once 100']);
    const earlier = live({ kind: 'FIRST_ORDER', subject: 'once', month: '2027-02-01' });
    expect(brings([account, first], facts, { had: [earlier] })).toEqual([
      'ACCOUNT_COMPLETE once 50',
    ]);
  });

  it('counts the shops of the month the buyer keeps something from', () => {
    const others = [part(2), part(3)];
    expect(brings([shops], {}, { others })).toEqual([`SHOPS_IN_MONTH ${MONTH} 100`]);
    expect(brings([shops], {}, { others: [part(2)] })).toEqual([]);
    // Twice from one shop, an earlier month, and one that was given back.
    const same = part(4, { shop: part(2).shop });
    const earlier = part(5, { shop: { sellerId: part(5).shop!.sellerId, month: '2027-02-01' } });
    const back = part(6, { reversed: 10n, state: 'ENDED' });
    expect(brings([shops], {}, { others: [part(2), same, earlier, back] })).toEqual([]);
    const had = [live({ kind: 'SHOPS_IN_MONTH', subject: MONTH, points: 100 })];
    expect(brings([shops], {}, { others, had })).toEqual([]);
  });

  it('stops at the times of a month, for shops and for categories', () => {
    const parts = [part(1), part(2), part(3)];
    expect(brings([shop], { newShops }, { parts })).toEqual([
      'NEW_SHOP shop-1 30',
      'NEW_SHOP shop-2 30',
    ]);
    expect(brings([shop], { newShops }, { parts, had: [live({})] })).toEqual([
      'NEW_SHOP shop-1 30',
    ]);
    // One of last month does not count for this one, but its shop is not new again.
    const had = [live({ subject: 'shop-1', month: '2027-02-01' })];
    expect(brings([shop], { newShops }, { parts, had })).toEqual([
      'NEW_SHOP shop-2 30',
      'NEW_SHOP shop-3 30',
    ]);
    const newCategories = ['a', 'a', 'b', 'c'].map((name) => ({
      categoryId: name as Id<'Category'>,
      sellerOrderId: part(1).sellerOrderId,
    }));
    expect(brings([way({ kind: 'NEW_CATEGORY', points: 20 })], { newCategories })).toEqual([
      'NEW_CATEGORY a 20',
      'NEW_CATEGORY b 20',
    ]);
  });

  it('gives the last points before the most of a month in part, then none', () => {
    const parts = [part(1), part(2)];
    expect(brings([first, shop], { firstOrder: true, newShops }, { parts, cap: 110 })).toEqual([
      'FIRST_ORDER once 100',
      'NEW_SHOP shop-1 10',
    ]);
    const had = [live({ points: 110 })];
    expect(brings([first], { firstOrder: true }, { cap: 110, had })).toEqual([]);
  });

  it('brings nothing with a part that earned nothing', () => {
    // The part of the buyer's own shop is not among them.
    expect(brings([shop], { newShops: [part(9).sellerOrderId] })).toEqual([]);
    const parts = [part(1, { given: 10n, reversed: 10n, state: 'ENDED' })];
    expect(brings([first], { firstOrder: true }, { parts })).toEqual([]);
  });
});

describe('where an award stands', () => {
  const award = (over: Partial<ActivityAward> = {}) => ({
    orderId: 'order' as Id<'Order'>,
    sellerOrderId: null,
    shops: null,
    month: MONTH,
    state: 'WAITING' as const,
    ...over,
  });
  const [waiting, final, ended] = [
    part(1),
    part(2, { state: 'FINAL' }),
    part(3, { state: 'ENDED', reversed: 10n }),
  ];

  it('follows its own part, or any part of its order', () => {
    expect(standingOf(award(), [waiting, ended])).toBe('WAITING');
    expect(standingOf(award(), [waiting, final])).toBe('FINAL');
    expect(standingOf(award(), [ended])).toBe('ENDED');
    expect(standingOf(award(), [part(4, { orderId: 'other' as Id<'Order'> })])).toBe('ENDED');
    const own = award({ sellerOrderId: ended.sellerOrderId });
    expect(standingOf(own, [final, ended])).toBe('ENDED');
    expect(standingOf(award({ sellerOrderId: waiting.sellerOrderId }), [waiting, final])).toBe(
      'WAITING',
    );
    // A part that is given back later takes it back; one that waits does not undo it.
    expect(standingOf(award({ state: 'FINAL' }), [waiting])).toBe('FINAL');
    expect(standingOf(award({ state: 'FINAL' }), [ended])).toBe('ENDED');
    expect(standingOf(award({ state: 'ENDED' }), [final])).toBe('ENDED');
  });

  it('needs as many shops of its month as the mission asked for', () => {
    const mission = award({ shops: 2 });
    const other = part(4, { state: 'FINAL', orderId: 'other' as Id<'Order'> });
    expect(standingOf(mission, [waiting, final])).toBe('WAITING');
    expect(standingOf(mission, [other, final])).toBe('FINAL');
    expect(standingOf(mission, [final, ended])).toBe('ENDED');
    const again = part(5, { shop: final.shop, state: 'FINAL' });
    expect(standingOf(mission, [final, again])).toBe('ENDED');
  });
});

describe('the ways to earn as a buyer sees them', () => {
  const ways = [
    way({ kind: 'NEW_SHOP' }),
    way({ kind: 'FIRST_ORDER', points: 100 }),
    way({ kind: 'SHOPS_IN_MONTH', points: 100 }),
    way({ kind: 'NEW_CATEGORY', on: false }),
  ];
  const seen = (
    had: readonly LiveAward[],
    {
      givenInMonth = 0,
      hasOrdered = false,
      hasReturned = false,
      bought = [] as readonly BoughtPart[],
    } = {},
  ) =>
    myWays(terms(ways, { monthBudget: 1000 }), MONTH, bought, had, {
      givenInMonth,
      hasOrdered,
      hasReturned,
    }).map(({ kind, points, done, standing }) => `${kind} ${points} ${done} ${standing}`);

  it('shows how far each is', () => {
    expect(seen([], { bought: [part(1), part(2)] })).toEqual([
      'FIRST_ORDER 100 0 OPEN',
      'SHOPS_IN_MONTH 100 2 OPEN',
      'NEW_SHOP 30 0 OPEN',
    ]);
    expect(seen([live({})], { hasOrdered: true })).toEqual([
      'FIRST_ORDER 100 0 DONE',
      'SHOPS_IN_MONTH 100 0 OPEN',
      'NEW_SHOP 30 1 OPEN',
    ]);
  });

  it('says when the month is full, for the buyer or for the Market', () => {
    const had = [
      live({}),
      live({ subject: 'shop-1' }),
      live({ kind: 'FIRST_ORDER', subject: 'once', points: 100 }),
    ];
    // 160 of 200 are used: the mission can still bring 40.
    expect(seen(had)).toEqual([
      'FIRST_ORDER 40 1 DONE',
      'SHOPS_IN_MONTH 40 0 OPEN',
      'NEW_SHOP 30 2 DONE',
    ]);
    expect(seen([live({ kind: 'FIRST_ORDER', subject: 'once', points: 200 })])).toEqual([
      'FIRST_ORDER 100 1 DONE',
      'SHOPS_IN_MONTH 100 0 LIMIT',
      'NEW_SHOP 30 0 LIMIT',
    ]);
    expect(seen([], { givenInMonth: 950 })).toEqual([
      'FIRST_ORDER 100 0 PAUSED',
      'SHOPS_IN_MONTH 100 0 PAUSED',
      'NEW_SHOP 30 0 OPEN',
    ]);
  });
});
