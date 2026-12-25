import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { BusinessActivityState } from '../../domain/business-activity';
import { MAX_TREE_NODES, type StoredCategoryNode } from '../../domain/category-tree';
import type { CategoryStatus } from '../../domain/platform-category';
import type { SellerActivityReader } from '../ports/seller-activity.reader';
import { categoryIdsAtOrBelow, SellerCategoryScope } from './allowed-category-ids';

// The seller category scope (owner decision 2026-10-31) in memory, on both Market fixtures: the
// categories at or below the level 1-2 categories linked to the seller's ACTIVE activities, the
// children inheriting, plus the admin's per-seller category exceptions that have not ended (phase 4);
// no activity and no exception is the empty set; and every fault fails closed with
// `access.unavailable`, never "every category". Each Market has its own tree and activities.

const T0 = Temporal.Instant.from('2026-11-23T00:00:00Z');
const FIXTURES = [
  { code: 'AU', locale: 'en' },
  { code: 'ZZ', locale: 'zz' },
] as const;

const cat = (id: string) => id as Id<'Category'>;

describe.each(FIXTURES)('allowedCategoryIdsForSeller in market $code', ({ code, locale }) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const gen = new SequenceIdGenerator(new FixedClock(T0));
  const SELLER = gen.next<'Seller'>();
  const FOOD = gen.next<'BusinessActivity'>();
  const TOOLS = gen.next<'BusinessActivity'>();
  const OLD = gen.next<'BusinessActivity'>();

  const node = (
    id: string,
    parent: string | null,
    status: CategoryStatus = 'active',
    mergedInto: string | null = null,
  ): StoredCategoryNode => ({
    id: cat(`${code}-${id}`),
    parentId: parent === null ? null : cat(`${code}-${parent}`),
    status,
    mergedIntoId: mergedInto === null ? null : cat(`${code}-${mergedInto}`),
    slug: id,
    position: 0,
    names: status === 'active' ? [{ locale, name: id }] : [],
  });
  const c = (id: string) => cat(`${code}-${id}`);
  // food > pantry > oils > olive; pantry > secret (hidden) > truffle; food > drinks (archived) > tea;
  // tools > hand > saws; old > legacy (merged into pantry) > rice
  const tree = [
    node('food', null),
    node('pantry', 'food'),
    node('oils', 'pantry'),
    node('olive', 'oils'),
    node('secret', 'pantry', 'hidden'),
    node('truffle', 'secret'),
    node('drinks', 'food', 'archived'),
    node('tea', 'drinks'),
    node('tools', null),
    node('hand', 'tools'),
    node('saws', 'hand'),
    node('old', null),
    node('legacy', 'old', 'merged', 'pantry'),
    node('rice', 'legacy'),
  ];

  const activity = (
    id: Id<'BusinessActivity'>,
    status: BusinessActivityState['status'],
    categoryIds: readonly Id<'Category'>[],
  ): BusinessActivityState => ({
    id,
    code: id,
    status,
    description: null,
    reviewChecklist: [],
    names: [{ locale, name: id }],
    categoryIds,
    createdBy: gen.next<'Account'>(),
    createdAt: T0,
    updatedAt: T0,
    version: 1,
  });

  let assigned: Result<readonly Id<'BusinessActivity'>[], { code: 'access.unavailable' }>;
  /** What the seller asked for at sign-up (ADR-0071). */
  let requested: typeof assigned;
  let rows: Map<string, BusinessActivityState>;
  let nodes: readonly StoredCategoryNode[];
  let treeFault: boolean;
  let treeReads: number;
  let units: number;
  /** The seller's category exceptions: the category and its end (null = until removed). */
  let exceptions: { categoryId: Id<'Category'>; endsAt: Temporal.Instant | null }[];
  let exceptionFault: boolean;
  const NOW = T0.add({ hours: 1 });
  const sellerActivities: SellerActivityReader = {
    requestedActivityIds: () => Promise.resolve(requested),
    activityIdsOf: () => Promise.resolve(assigned),
    usageOf: () => Promise.resolve({ ok: false, error: { code: 'access.unavailable' } }),
    moveOff: () => Promise.resolve({ ok: false, error: { code: 'access.unavailable' } }),
  };
  const unitOfWork = {
    run: <T, E>(m: MarketContext, work: () => Promise<Result<T, E>>, options?: unknown) => {
      expect(m.marketId).toBe(market.marketId);
      expect(options).toEqual({ readOnly: true });
      units += 1;
      return work();
    },
  } as unknown as UnitOfWork;
  const scope = new SellerCategoryScope({
    unitOfWork,
    sellerActivities,
    activities: {
      findById: (m, id) => {
        expect(m.marketId).toBe(market.marketId);
        return Promise.resolve(rows.get(id) ?? null);
      },
    },
    treeReader: {
      nodes: (_m, limit) => {
        treeReads += 1;
        if (treeFault) return Promise.reject(new Error('down'));
        expect(limit).toBe(MAX_TREE_NODES + 1);
        return Promise.resolve(nodes);
      },
    },
    categoryExceptions: {
      liveCategoryIds: (m, sellerId, now) => {
        expect(m.marketId).toBe(market.marketId);
        expect(sellerId).toBe(SELLER);
        if (exceptionFault) return Promise.reject(new Error('down'));
        return Promise.resolve(
          exceptions
            .filter((row) => row.endsAt === null || Temporal.Instant.compare(row.endsAt, now) > 0)
            .map((row) => row.categoryId),
        );
      },
    },
    clock: new FixedClock(NOW),
  });
  const context: CallContext = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'seller',
      accountId: gen.next<'Account'>(),
      sessionId: gen.next<'Session'>(),
      sellerId: SELLER,
    }),
  );
  const allowed = async () => {
    const answer = await scope.allowedCategoryIdsForSeller(context, SELLER);
    return answer.ok ? [...answer.value].sort() : answer.error.code;
  };

  beforeEach(() => {
    assigned = ok([FOOD]);
    requested = ok([]);
    rows = new Map([
      [FOOD, activity(FOOD, 'active', [c('pantry')])],
      [TOOLS, activity(TOOLS, 'active', [c('tools')])],
      [OLD, activity(OLD, 'inactive', [c('hand')])],
    ]);
    nodes = tree;
    treeFault = false;
    treeReads = 0;
    units = 0;
    exceptions = [];
    exceptionFault = false;
  });

  it('allows the linked category and everything below it (children inherit)', async () => {
    // rice sits under a category merged into pantry; truffle under a hidden one. legacy itself
    // (merged into pantry) is in the scope: products a merge left on it stay offerable.
    expect(await allowed()).toEqual(
      [
        c('pantry'),
        c('oils'),
        c('olive'),
        c('secret'),
        c('truffle'),
        c('rice'),
        c('legacy'),
      ].sort(),
    );
  });

  it('reads the requested activities only for drafting, and never mixes the two (ADR-0071)', async () => {
    const forDrafting = async () => {
      const answer = await scope.requestedCategoryIdsForSeller(context, SELLER);
      return answer.ok ? [...answer.value].sort() : answer.error.code;
    };
    expect(await forDrafting()).toEqual([]);
    requested = ok([TOOLS, OLD]);
    expect(await forDrafting()).toEqual([c('tools'), c('hand'), c('saws')].sort());
    assigned = ok([]);
    expect(await allowed()).toEqual([]);
    requested = err({ code: 'access.unavailable' });
    expect(await forDrafting()).toBe('access.unavailable');
  });

  it('follows a chain of merges to the live target, and not into another scope', () => {
    const chain = [
      ...tree,
      node('older', null, 'merged', 'legacy'),
      node('elsewhere', null, 'merged', 'hand'),
    ];
    const scope = categoryIdsAtOrBelow(chain, [c('pantry')]);
    expect(scope.has(c('older'))).toBe(true);
    expect(scope.has(c('elsewhere'))).toBe(false);
    expect(categoryIdsAtOrBelow(chain, [c('hand')]).has(c('elsewhere'))).toBe(true);
  });

  it('leaves out a merge cycle, a merge into an unknown id and one into an archived category', () => {
    const odd = [
      ...tree,
      node('loop-a', null, 'merged', 'loop-b'),
      node('loop-b', null, 'merged', 'loop-a'),
      node('lost', null, 'merged', 'nowhere'),
      node('into-archived', null, 'merged', 'drinks'),
    ];
    const scope = categoryIdsAtOrBelow(odd, [c('food')]);
    for (const id of ['loop-a', 'loop-b', 'lost', 'into-archived']) {
      expect(scope.has(c(id))).toBe(false);
    }
  });

  it('joins the scopes of every active activity, main and extra', async () => {
    assigned = ok([FOOD, TOOLS]);
    expect(await allowed()).toEqual(
      [
        c('pantry'),
        c('oils'),
        c('olive'),
        c('secret'),
        c('truffle'),
        c('rice'),
        c('legacy'),
        c('tools'),
        c('hand'),
        c('saws'),
      ].sort(),
    );
  });

  it('ignores an inactive activity and an unknown one', async () => {
    assigned = ok([OLD, gen.next<'BusinessActivity'>()]);
    expect(await allowed()).toEqual([]);
    assigned = ok([OLD, FOOD]);
    expect(await allowed()).not.toContain(c('hand'));
  });

  it('gives a seller with no activity and no exception the empty set, without reading the tree', async () => {
    assigned = ok([]);
    expect(await allowed()).toEqual([]);
    expect(treeReads).toBe(0);
    expect(units).toBe(1);
  });

  it("adds an admin's category exception and everything below it (phase 4)", async () => {
    exceptions = [{ categoryId: c('hand'), endsAt: null }];
    expect(await allowed()).toContain(c('hand'));
    expect(await allowed()).toContain(c('saws'));
    expect(await allowed()).toContain(c('pantry'));
    expect(await allowed()).not.toContain(c('tools'));
  });

  it('gives a seller with no activity the scope of their exceptions only', async () => {
    assigned = ok([]);
    exceptions = [{ categoryId: c('tools'), endsAt: NOW.add({ hours: 24 }) }];
    expect(await allowed()).toEqual([c('tools'), c('hand'), c('saws')].sort());
  });

  it('leaves out an exception whose end has passed (the end is exclusive)', async () => {
    exceptions = [
      { categoryId: c('hand'), endsAt: NOW },
      { categoryId: c('tools'), endsAt: NOW.subtract({ hours: 1 }) },
    ];
    expect(await allowed()).not.toContain(c('hand'));
    expect(await allowed()).not.toContain(c('saws'));
  });

  it('adds nothing for an exception on a category that is no longer live', async () => {
    assigned = ok([]);
    exceptions = [{ categoryId: c('drinks'), endsAt: null }];
    expect(await allowed()).toEqual([]);
  });

  it('fails closed when the exceptions cannot be read', async () => {
    exceptionFault = true;
    expect(await allowed()).toBe('access.unavailable');
  });

  it('adds nothing for a linked category that is no longer live', async () => {
    rows.set(FOOD, activity(FOOD, 'active', [c('drinks')]));
    expect(await allowed()).toEqual([]);
  });

  it('fails closed: no assignment, a fault or a broken tree is access.unavailable', async () => {
    assigned = err({ code: 'access.unavailable' });
    expect(await allowed()).toBe('access.unavailable');
    assigned = ok([FOOD]);
    treeFault = true;
    expect(await allowed()).toBe('access.unavailable');
    treeFault = false;
    nodes = [...tree, node('orphan', 'missing')];
    expect(await allowed()).toBe('access.unavailable');
    nodes = Array.from({ length: MAX_TREE_NODES + 1 }, (_, i) => node(`n${i}`, null));
    expect(await allowed()).toBe('access.unavailable');
  });

  it('is pure over the stored tree (categoryIdsAtOrBelow)', () => {
    expect([...categoryIdsAtOrBelow(tree, [c('hand'), c('drinks')])].sort()).toEqual(
      [c('hand'), c('saws')].sort(),
    );
  });
});
