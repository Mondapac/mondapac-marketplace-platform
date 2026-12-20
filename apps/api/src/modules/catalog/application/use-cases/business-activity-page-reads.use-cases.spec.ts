import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { BusinessActivityState } from '../../domain/business-activity';
import {
  activityChanges,
  type ActivityRevisionRecord,
} from '../../domain/business-activity-revision';
import type { StoredCategoryNode } from '../../domain/category-tree';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { ActivitySellerUsage } from '../ports/seller-activity.reader';
import { BusinessActivityCategoryTree } from './business-activity-category-tree.use-case';
import { BusinessActivityReach } from './business-activity-reach.use-case';
import { BusinessActivityRevisionList } from './business-activity-revision-list.use-case';

// The reads of the activity page (business activities v2, phase 2) in memory, on both Market
// fixtures: the reach preview and what removing branches takes, the branch tree with its counts,
// and the history with its changes, authors and paging. The SQL is in test/db.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
const gate = createUseCaseGate(markets, admitAll);
const T0 = Temporal.Instant.from('2026-12-19T00:00:00Z');

const cat = (n: number): Id<'Category'> =>
  `01990000-0000-7000-8000-${(0xc00 + n).toString(16).padStart(12, '0')}` as Id<'Category'>;
const ACTIVITY = '01990000-0000-7000-8000-00000000aa01' as Id<'BusinessActivity'>;
const ADMIN = '01990000-0000-7000-8000-0000000000a1' as Id<'Account'>;

describe('activity revision changes (pure)', () => {
  const base = {
    code: 'butcher',
    status: 'active' as const,
    description: 'Meat',
    names: [{ locale: 'en', name: 'Butcher' }],
    categoryIds: [cat(1), cat(2)],
    reviewChecklist: [],
  };

  it('lists settings, added and removed branches, then names, in display order', () => {
    const changes = activityChanges(base, {
      ...base,
      status: 'inactive',
      description: null,
      names: [
        { locale: 'ar', name: 'جزار' },
        { locale: 'en', name: 'Butchers' },
      ],
      categoryIds: [cat(2), cat(3)],
    });

    expect(changes).toEqual([
      { group: 'settings', field: 'status', before: 'active', after: 'inactive' },
      { group: 'settings', field: 'description', before: 'Meat', after: null },
      { group: 'added', field: 'category', categoryId: cat(3) },
      { group: 'removed', field: 'category', categoryId: cat(1) },
      { group: 'translations', field: 'name', locale: 'ar', before: null, after: 'جزار' },
      { group: 'translations', field: 'name', locale: 'en', before: 'Butcher', after: 'Butchers' },
    ]);
  });

  it('lists checklist items added, removed and reworded, in checklist order', () => {
    const item = (n: number) =>
      `01990000-0000-7000-8000-00000000c00${n}` as Id<'ActivityChecklistItem'>;
    const before = {
      ...base,
      reviewChecklist: [
        { id: item(1), text: 'Licence seen' },
        { id: item(2), text: 'Cold room' },
      ],
    };

    const changes = activityChanges(before, {
      ...base,
      reviewChecklist: [
        { id: item(3), text: 'Scales checked' },
        { id: item(2), text: 'Cold room checked' },
      ],
    });

    expect(changes).toEqual([
      {
        group: 'added',
        field: 'checklist-item',
        itemId: item(3),
        before: null,
        after: 'Scales checked',
      },
      {
        group: 'removed',
        field: 'checklist-item',
        itemId: item(1),
        before: 'Licence seen',
        after: null,
      },
      {
        group: 'changed',
        field: 'checklist-item',
        itemId: item(2),
        before: 'Cold room',
        after: 'Cold room checked',
      },
    ]);
  });

  it('shows a first revision as everything set from nothing, and no change as none', () => {
    expect(activityChanges(null, base).map((c) => c.group)).toEqual([
      'settings',
      'settings',
      'added',
      'added',
      'translations',
    ]);
    expect(activityChanges(base, { ...base })).toEqual([]);
  });
});

describe.each(['AU', 'ZZ'] as const)('activity page reads in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const locale = code === 'AU' ? 'en' : 'zz';
  const actor = (population: 'admin' | 'seller'): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: ADMIN,
        sessionId: '01990000-0000-7000-8000-0000000000a2' as Id<'Session'>,
        sellerId:
          population === 'seller' ? ('01990000-0000-7000-8000-0000000000b3' as Id<'Seller'>) : null,
      }),
    );
  const admin = actor('admin');
  const seller = actor('seller');

  // 1 and 2 are departments; 3 and 4 sit under 1, 5 under 2; 6 under 3 (level 3); 7 is archived
  // under 1; 8 was merged into 3.
  const node = (
    n: number,
    parent: number | null,
    status: StoredCategoryNode['status'] = 'active',
    mergedInto: number | null = null,
  ): StoredCategoryNode => ({
    id: cat(n),
    parentId: parent === null ? null : cat(parent),
    status,
    mergedIntoId: mergedInto === null ? null : cat(mergedInto),
    position: n,
    slug: `c${n}`,
    names: status === 'active' ? [{ locale, name: `Category ${n}` }] : [],
  });
  let nodes: StoredCategoryNode[] = [];
  const treeReader = { nodes: () => Promise.resolve(nodes) };
  const policy = {
    locales: () => ({ default: locale, supported: [locale] }),
  } as unknown as CatalogMarketPolicy;
  const unitOfWork = {
    run: <T, E>(_m: MarketContext, work: () => Promise<Result<T, E>>) => work(),
  } as unknown as UnitOfWork;

  let saved: BusinessActivityState | null = null;
  const activities = {
    findById: (_m: MarketContext, id: Id<'BusinessActivity'>) =>
      Promise.resolve(saved !== null && saved.id === id ? saved : null),
  };
  // A product per category id; products of 5 are platform products.
  const reachCalls: { ids: string[]; unless: string[] }[] = [];
  let history: ActivityRevisionRecord[] = [];
  const activityReader = {
    publishedProductReach: (
      _m: MarketContext,
      ids: readonly Id<'Category'>[],
      unless: readonly Id<'Category'>[] = [],
    ) => {
      reachCalls.push({ ids: [...ids].sort(), unless: [...unless].sort() });
      const counted = ids.filter((id) => !unless.includes(id));
      return Promise.resolve({
        all: counted.length,
        platform: counted.filter((id) => id === cat(5)).length,
      });
    },
    revisions: (
      _m: MarketContext,
      _id: Id<'BusinessActivity'>,
      beforeNo: number | null,
      limit: number,
    ) =>
      Promise.resolve(
        history.filter((row) => beforeNo === null || row.revisionNo < beforeNo).slice(0, limit),
      ),
  };
  let usage: Map<string, ActivitySellerUsage> | null = new Map();
  const sellerActivities = {
    usageOf: (_c: CallContext, ids: readonly Id<'BusinessActivity'>[]) =>
      Promise.resolve(
        usage === null
          ? ({ ok: false, error: { code: 'access.unavailable' } } as const)
          : ({
              ok: true,
              value: new Map(
                ids.map((id) => [id, usage?.get(id) ?? { sellerCount: 0, mainSellerCount: 0 }]),
              ),
            } as const),
      ),
  };
  let actorsDown = false;
  const actors = {
    labelsOf: (_c: CallContext, ids: readonly string[]) =>
      actorsDown
        ? Promise.reject(new Error('down'))
        : Promise.resolve(
            new Map(ids.map((id) => [id, { kind: 'member' as const, displayName: 'Sara A.' }])),
          ),
  };

  const reach = new BusinessActivityReach(gate, {
    unitOfWork,
    activities,
    activityReader,
    treeReader,
    policy,
    sellerActivities,
  });
  const tree = new BusinessActivityCategoryTree(gate, {
    unitOfWork,
    activityReader,
    treeReader,
    policy,
  });
  const revisions = new BusinessActivityRevisionList(gate, {
    unitOfWork,
    activities,
    activityReader,
    treeReader,
    policy,
    actors,
  });

  const record = (
    no: number,
    action: ActivityRevisionRecord['action'],
    categoryIds: Id<'Category'>[],
    extra: Partial<ActivityRevisionRecord> = {},
  ): ActivityRevisionRecord => ({
    id: `01990000-0000-7000-8000-0000000bb${no.toString().padStart(3, '0')}` as Id<'BusinessActivityRevision'>,
    activityId: ACTIVITY,
    revisionNo: no,
    action,
    code: 'butcher',
    status: 'active',
    description: null,
    names: [{ locale, name: 'Butcher' }],
    categoryIds,
    reviewChecklist: [],
    reason: null,
    authorAccountId: action === 'baseline' ? null : ADMIN,
    createdAt: T0.add({ minutes: no }),
    ...extra,
  });

  beforeEach(() => {
    nodes = [
      node(1, null),
      node(2, null),
      node(3, 1),
      node(4, 1),
      node(5, 2),
      node(6, 3),
      node(7, 1, 'archived'),
      node(8, 3, 'merged', 3),
    ];
    saved = {
      id: ACTIVITY,
      code: 'butcher',
      status: 'active',
      description: null,
      reviewChecklist: [],
      names: [{ locale, name: 'Butcher' }],
      categoryIds: [cat(1), cat(2)],
      createdBy: ADMIN,
      createdAt: T0,
      updatedAt: T0,
      version: 1,
    };
    reachCalls.length = 0;
    usage = new Map();
    actorsDown = false;
    history = [];
  });

  describe('reach', () => {
    it('counts departments, categories, product categories and products of a scope', async () => {
      const result = await reach.execute(admin, { categoryIds: `${cat(3)},${cat(2)}` });

      expect(result).toEqual({
        ok: true,
        value: {
          // 3 names its department 1; 2 is a department. 3 and 5 are level 2; 6 is level 3.
          reach: {
            departments: 2,
            categories: 2,
            productCategories: 1,
            publishedProducts: 5, // 2, 3, 5, 6 and 8 (merged into 3)
            platformProducts: 1,
          },
          removed: null,
        },
      });
    });

    it('counts what removing branches takes from the saved activity and who carries it', async () => {
      usage = new Map([[ACTIVITY, { sellerCount: 5, mainSellerCount: 3 }]]);

      const result = await reach.execute(admin, { categoryIds: [cat(1)], activityId: ACTIVITY });

      expect(result.ok && result.value.removed).toEqual({
        categories: 2, // 2 and 5
        publishedProducts: 2,
        sellerCount: 5,
        mainSellerCount: 3,
      });
      // Products still inside the new scope are not counted as leaving.
      expect(reachCalls.at(-1)?.unless).toContain(cat(1));
    });

    it('answers nothing removed when the change only adds, and null sellers when unread', async () => {
      expect(
        await reach
          .execute(admin, { categoryIds: [cat(1), cat(2), cat(4)], activityId: ACTIVITY })
          .then((r) => r.ok && r.value.removed),
      ).toBeNull();
      usage = null;
      const result = await reach.execute(admin, { categoryIds: [cat(1)], activityId: ACTIVITY });
      expect(result.ok && result.value.removed).toMatchObject({
        sellerCount: null,
        mainSellerCount: null,
      });
    });

    it('refuses a malformed id, too many ids, an unknown activity and a seller', async () => {
      expect(await reach.execute(admin, { categoryIds: 'nope' })).toMatchObject({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'categoryIds.0', code: 'format' }] },
      });
      const many = Array.from({ length: 101 }, (_, n) => cat(n + 100));
      expect(await reach.execute(admin, { categoryIds: many })).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
      expect(
        await reach.execute(admin, {
          categoryIds: [cat(1)],
          activityId: '01990000-0000-7000-8000-00000000ffff',
        }),
      ).toEqual({ ok: false, error: { code: 'business-activity.not-found' } });
      expect(await reach.execute(seller, { categoryIds: [cat(1)] })).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect(
        await reach.execute(admin, { categoryIds: [cat(1)], extra: 1 } as never),
      ).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
    });

    it('fails closed when the tree cannot be built', async () => {
      nodes = [node(3, 99)];
      expect(await reach.execute(admin, { categoryIds: [cat(3)] })).toEqual({
        ok: false,
        error: { code: 'access.unavailable' },
      });
    });
  });

  describe('category tree', () => {
    it('lists level 1 and 2 branches with the categories below and the products reached', async () => {
      const result = await tree.execute(admin, {});

      expect(result.ok && result.value.branches).toEqual([
        {
          id: cat(1),
          parentId: null,
          depth: 0,
          name: 'Category 1',
          categoryCount: 3,
          publishedProducts: 5,
        },
        {
          id: cat(3),
          parentId: cat(1),
          depth: 1,
          name: 'Category 3',
          categoryCount: 1,
          publishedProducts: 3,
        },
        {
          id: cat(4),
          parentId: cat(1),
          depth: 1,
          name: 'Category 4',
          categoryCount: 0,
          publishedProducts: 1,
        },
        {
          id: cat(2),
          parentId: null,
          depth: 0,
          name: 'Category 2',
          categoryCount: 1,
          publishedProducts: 2,
        },
        {
          id: cat(5),
          parentId: cat(2),
          depth: 1,
          name: 'Category 5',
          categoryCount: 0,
          publishedProducts: 1,
        },
      ]);
    });

    it("answers the Market's locales for the name rows", async () => {
      const result = await tree.execute(admin, {});
      expect(result.ok && result.value.locales).toEqual({ default: locale, supported: [locale] });
    });

    it('is admin-only and fails closed on a broken tree', async () => {
      expect(await tree.execute(seller, {})).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      nodes = [node(3, 99)];
      expect(await tree.execute(admin, {})).toEqual({
        ok: false,
        error: { code: 'access.unavailable' },
      });
    });
  });

  describe('revision list', () => {
    beforeEach(() => {
      // Newest first, as the reader answers.
      history = [
        record(4, 'deactivated', [cat(2)], { status: 'inactive', reason: 'Merged into Grocery' }),
        record(3, 'edited', [cat(2), cat(7)]),
        record(2, 'edited', [cat(1), cat(2)], { names: [{ locale, name: 'Butchers' }] }),
        record(1, 'baseline', [cat(1)]),
      ];
    });

    it('answers each revision with its changes against the one before, newest first', async () => {
      const result = await revisions.execute(admin, { activityId: ACTIVITY });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.next).toBeNull();
      const [fourth, third, second, first] = result.value.items;
      expect(fourth).toMatchObject({
        no: 4,
        action: 'deactivated',
        reason: 'Merged into Grocery',
        by: { kind: 'member', displayName: 'Sara A.' },
        changes: [
          { group: 'settings', field: 'status', before: 'active', after: 'inactive' },
          { group: 'removed', field: 'category', categoryId: cat(7), categoryName: null },
        ],
      });
      expect(third?.changes).toEqual([
        { group: 'added', field: 'category', categoryId: cat(7), categoryName: null },
        { group: 'removed', field: 'category', categoryId: cat(1), categoryName: 'Category 1' },
        { group: 'translations', field: 'name', locale, before: 'Butchers', after: 'Butcher' },
      ]);
      expect(second?.changes).toEqual([
        { group: 'added', field: 'category', categoryId: cat(2), categoryName: 'Category 2' },
        { group: 'translations', field: 'name', locale, before: 'Butcher', after: 'Butchers' },
      ]);
      // The baseline is where the history starts: no author, no changes.
      expect(first).toMatchObject({
        no: 1,
        action: 'baseline',
        by: { kind: 'system' },
        changes: [],
      });
    });

    it('pages by revision number and compares the last row of a page with the next one', async () => {
      const page = await revisions.execute(admin, { activityId: ACTIVITY, limit: '2' });
      expect(page.ok && page.value.items.map((i) => i.no)).toEqual([4, 3]);
      expect(page.ok && page.value.next).toBe(3);
      expect(page.ok && page.value.items[1]?.changes.length).toBe(3);

      const rest = await revisions.execute(admin, { activityId: ACTIVITY, after: '3', limit: '2' });
      expect(rest.ok && rest.value.items.map((i) => i.no)).toEqual([2, 1]);
      expect(rest.ok && rest.value.next).toBeNull();
    });

    it('refuses a bad page, an unknown activity, a seller, and fails when names are unreadable', async () => {
      expect(await revisions.execute(admin, { activityId: ACTIVITY, limit: '0' })).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
      expect(await revisions.execute(admin, { activityId: ACTIVITY, after: 'x' })).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
      saved = null;
      expect(await revisions.execute(admin, { activityId: ACTIVITY })).toEqual({
        ok: false,
        error: { code: 'business-activity.not-found' },
      });
      expect(await revisions.execute(seller, { activityId: ACTIVITY })).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
    });

    it('answers access.unavailable when identity cannot name the authors', async () => {
      actorsDown = true;
      expect(await revisions.execute(admin, { activityId: ACTIVITY })).toEqual({
        ok: false,
        error: { code: 'access.unavailable' },
      });
    });
  });
});
