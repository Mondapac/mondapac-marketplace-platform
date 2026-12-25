import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import { cleanClaimTextMatcher } from '../../../../../test/support/clean-claim-text-matcher.fake';
import { unavailableClaimTextMatcher } from '../../../../../test/support/unavailable-claim-text-matcher.fake';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { ContentFilter } from '../../../../platform/content-filter/content-filter';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { BusinessActivityState } from '../../domain/business-activity';
import type { ActivityRevisionMeta } from '../../domain/business-activity-revision';
import type { StoredCategoryNode } from '../../domain/category-tree';
import type {
  BusinessActivityReader,
  BusinessActivityListQuery,
} from '../ports/business-activity.reader';
import type { BusinessActivityRepository } from '../ports/business-activity.repository';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { CategoryTreeReader } from '../ports/category-tree.reader';
import type { ClaimTextMatcher } from '../ports/claim-text-matcher';
import { BusinessActivityCreate } from './business-activity-create.use-case';
import { BusinessActivityEdit } from './business-activity-edit.use-case';
import { BusinessActivityGet } from './business-activity-get.use-case';
import { BusinessActivityList } from './business-activity-list.use-case';

// The business-activity use cases in memory, on both Market fixtures: the required default-locale
// name, claim-word refusal (and a matcher that is down fails closed), the level 1-2 category rule,
// code derivation and uniqueness, the version check, and the admin-only rule. The database
// behaviour is in test/db.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
const gate = createUseCaseGate(markets, admitAll);
const T0 = Temporal.Instant.from('2026-10-31T00:00:00Z');

const FIXTURES = [
  { code: 'AU', locales: { default: 'en', supported: ['en', 'ar'] } },
  { code: 'ZZ', locales: { default: 'zz', supported: ['zz', 'en'] } },
] as const;

describe.each(FIXTURES)('business-activity use cases in market $code', ({ code, locales }) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const clock = new FixedClock(T0);
  const ids = new SequenceIdGenerator(clock);
  const main = locales.default;
  const second = locales.supported.find((l) => l !== main)!;

  const rows = new Map<string, BusinessActivityState>();
  const written: (ActivityRevisionMeta & { activityId: string })[] = [];
  let taken: 'business-activity.name-taken' | null = null;
  const activities: BusinessActivityRepository = {
    add: (_m, state, revision) => {
      if ([...rows.values()].some((row) => row.code === state.code)) {
        return Promise.resolve('business-activity.code-taken');
      }
      rows.set(state.id, state);
      written.push({ activityId: state.id, ...revision });
      return Promise.resolve(null);
    },
    findById: (_m, id) => Promise.resolve(rows.get(id) ?? null),
    codeTaken: (_m, wanted) => Promise.resolve([...rows.values()].some((r) => r.code === wanted)),
    save: (_m, state, expectedVersion, revision) => {
      if (rows.get(state.id)?.version !== expectedVersion) {
        throw new StaleAggregateError('business-activity', state.id);
      }
      if (taken !== null) return Promise.resolve(taken);
      rows.set(state.id, state);
      written.push({ activityId: state.id, ...revision });
      return Promise.resolve(null);
    },
    remove: (_m, id) => Promise.resolve(rows.delete(id)),
  };
  let editKey = true;
  const usageCalls: number[] = [];
  let usage: Map<string, { sellerCount: number; mainSellerCount: number }> | null = null;
  const matching = (filter: {
    status: string | null;
    search: string | null;
    createdFrom?: Temporal.Instant | null;
    createdTo?: Temporal.Instant | null;
    categoryId?: Id<'Category'> | null;
    onlyWithoutCategories?: boolean;
  }) =>
    [...rows.values()]
      .filter((r) => filter.status === null || r.status === filter.status)
      .filter((r) => filter.categoryId == null || r.categoryIds.includes(filter.categoryId))
      .filter((r) => filter.onlyWithoutCategories !== true || r.categoryIds.length === 0)
      .filter(
        (r) =>
          (filter.createdFrom == null ||
            Temporal.Instant.compare(r.createdAt, filter.createdFrom) >= 0) &&
          (filter.createdTo == null || Temporal.Instant.compare(r.createdAt, filter.createdTo) < 0),
      )
      .filter(
        (r) =>
          filter.search === null ||
          r.code.includes(filter.search.toLowerCase()) ||
          r.names.some((n) => n.name.toLowerCase().includes(filter.search!.toLowerCase())),
      );
  const activityReader: BusinessActivityReader = {
    publishedProductCount: () => Promise.resolve(0),
    publishedProductReach: () => Promise.resolve({ all: 0, platform: 0 }),
    revisions: () => Promise.resolve([]),
    page: (_m, query) => {
      const sign = query.direction === 'asc' ? 1 : -1;
      const keyOf = (r: BusinessActivityState): string =>
        query.sort === 'code'
          ? r.code
          : query.sort === 'status'
            ? r.status
            : query.sort === 'created'
              ? r.createdAt.toString()
              : r.updatedAt.toString();
      const sorted = matching(query).sort(
        (a, b) => sign * (keyOf(a).localeCompare(keyOf(b)) || a.id.localeCompare(b.id)),
      );
      return Promise.resolve(sorted.slice(query.offset, query.offset + query.limit));
    },
    count: (_m, filter) => Promise.resolve(matching(filter).length),
    listActive: () => Promise.resolve([...rows.values()].filter((r) => r.status === 'active')),
    activeIds: (_m, ids) =>
      Promise.resolve(new Set(ids.filter((id) => rows.get(id)?.status === 'active'))),
    byIds: (_m, ids) => Promise.resolve(ids.flatMap((id) => (rows.has(id) ? [rows.get(id)!] : []))),
    list: (_m, query: BusinessActivityListQuery) =>
      Promise.resolve({
        items: matching(query),
        nextAfterId: null,
      }),
  };
  const unitOfWork = {
    run: <T, E>(_m: MarketContext, work: () => Promise<Result<T, E>>) => work(),
  } as unknown as UnitOfWork;
  const policy = {
    locales: () => ({ default: main, supported: [...locales.supported] }),
  } as unknown as CatalogMarketPolicy;

  const node = (
    n: number,
    parent: Id<'Category'> | null,
    status: StoredCategoryNode['status'] = 'active',
  ): StoredCategoryNode => ({
    id: cat(n),
    parentId: parent,
    status,
    position: 0,
    mergedIntoId: null,
    slug: `c${n}`,
    names: status === 'active' ? [{ locale: main, name: `Category ${n}` }] : [],
  });
  const cat = (n: number): Id<'Category'> =>
    `01990000-0000-7000-8000-${(0xc00 + n).toString(16).padStart(12, '0')}` as Id<'Category'>;
  // 1 and 2 are top-level, 3 is under 1 (level 2), 4 is under 3 (level 3), 5 is archived.
  const treeReader: CategoryTreeReader = {
    nodes: () =>
      Promise.resolve([
        node(1, null),
        node(2, null),
        node(3, cat(1)),
        node(4, cat(3)),
        node(5, null, 'archived'),
      ]),
  };

  const build = (matcher: ClaimTextMatcher = cleanClaimTextMatcher) => ({
    create: new BusinessActivityCreate(gate, {
      unitOfWork,
      activities,
      treeReader,
      policy,
      matcher,
      clock,
      ids,
      contentFilter: new ContentFilter(markets),
    }),
    edit: new BusinessActivityEdit(gate, {
      unitOfWork,
      activities,
      treeReader,
      policy,
      matcher,
      clock,
      ids,
      contentFilter: new ContentFilter(markets),
      sellerActivities: {
        usageOf: (_c, wanted) =>
          usage === null
            ? Promise.resolve({ ok: false, error: { code: 'access.unavailable' } })
            : Promise.resolve({
                ok: true,
                value: new Map(
                  wanted.map((id) => [
                    id,
                    usage?.get(id) ?? { sellerCount: 0, mainSellerCount: 0 },
                  ]),
                ),
              }),
      },
    }),
    get: new BusinessActivityGet(gate, { unitOfWork, activities }),
    list: new BusinessActivityList(gate, {
      unitOfWork,
      activityReader,
      policy,
      treeReader,
      sellerActivities: {
        requestedActivityIds: () => Promise.resolve({ ok: true as const, value: [] }),
        activityIdsOf: () => Promise.resolve({ ok: true, value: [] }),
        moveOff: () => Promise.resolve({ ok: false, error: { code: 'access.unavailable' } }),
        usageOf: (_c, ids) => {
          usageCalls.push(ids.length);
          return usage === null
            ? Promise.resolve({ ok: false, error: { code: 'access.unavailable' } })
            : Promise.resolve({
                ok: true,
                value: new Map(
                  ids.map((id) => [id, usage?.get(id) ?? { sellerCount: 0, mainSellerCount: 0 }]),
                ),
              });
        },
      },
      activityEditProbe: { execute: () => Promise.resolve({ ok: editKey }) },
    }),
  });

  const contextOf = (population: 'admin' | 'seller'): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: population === 'seller' ? ids.next<'Seller'>() : null,
      }),
    );
  const admin = contextOf('admin');

  beforeEach(() => {
    rows.clear();
    written.length = 0;
    taken = null;
    usage = null;
  });

  it('declares permission rules under their own names', () => {
    expect(BusinessActivityCreate.access).toEqual({
      name: 'catalog.business-activity-create',
      rule: { kind: 'permissions', allOf: ['catalog.business-activity.edit'] },
    });
    expect(BusinessActivityEdit.access.rule).toEqual({
      kind: 'permissions',
      allOf: ['catalog.business-activity.edit'],
    });
    expect(BusinessActivityGet.access.rule).toEqual({
      kind: 'permissions',
      allOf: ['catalog.business-activity.read'],
    });
    expect(BusinessActivityList.access.rule).toEqual({
      kind: 'permissions',
      allOf: ['catalog.business-activity.read'],
    });
  });

  it('creates an active activity with a code derived from the default-locale name', async () => {
    const { create } = build();

    const result = await create.execute(admin, {
      names: { [main]: 'Fresh Butcher', [second]: 'جزار' },
      description: 'Meat counter',
      categoryIds: [cat(1), cat(3)],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.activity).toMatchObject({
      code: 'fresh-butcher',
      status: 'active',
      names: { [main]: 'Fresh Butcher', [second]: 'جزار' },
      description: 'Meat counter',
      categoryIds: [cat(1), cat(3)],
      version: 1,
    });
  });

  it('suffixes a derived code that is taken and refuses a given code that is taken', async () => {
    const { create } = build();
    await create.execute(admin, { names: { [main]: 'Grocery' } });

    const again = await create.execute(admin, { names: { [main]: 'Grocery' } });
    const given = await create.execute(admin, {
      code: 'grocery',
      names: { [main]: 'Other grocery' },
    });

    expect(again.ok && again.value.activity.code).toBe('grocery-2');
    expect(given).toEqual({ ok: false, error: { code: 'business-activity.code-taken' } });
  });

  it('refuses a missing default-locale name, an unknown key and a bad code', async () => {
    const { create } = build();

    expect(await create.execute(admin, { names: { [second]: 'جزار' } })).toEqual({
      ok: false,
      error: {
        code: 'validation.failed',
        fields: [{ path: `names.${main}`, code: 'required' }],
      },
    });
    expect(await create.execute(admin, { names: { [main]: 'A' }, extra: 1 } as never)).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'extra', code: 'unknown' }] },
    });
    expect(await create.execute(admin, { names: { [main]: 'A' }, code: 'Bad Code' })).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'code', code: 'format' }] },
    });
  });

  it('refuses a name that asserts a certification and fails closed when the matcher is down', async () => {
    const hit = { typeCode: 'halal', span: { fromToken: 0, toToken: 0 } };
    const matcher: ClaimTextMatcher = {
      match: (_c, texts) =>
        Promise.resolve(ok(texts.map((t) => (t.text.includes('Halal') ? [hit] : [])))),
    };

    const refused = await build(matcher).create.execute(admin, {
      names: { [main]: 'Halal Butcher' },
      description: 'Plain text',
    });
    const down = await build(unavailableClaimTextMatcher).create.execute(admin, {
      names: { [main]: 'Butcher' },
    });

    expect(refused).toEqual({
      ok: false,
      error: {
        code: 'business-activity.claim-word',
        fields: [{ path: `names.${main}`, code: 'claim-word' }],
      },
    });
    expect(down).toEqual({ ok: false, error: { code: 'access.unavailable' } });
    expect(rows.size).toBe(0);
  });

  it("refuses a name or description with a term of the Market's content filter", async () => {
    const bad = code === 'AU' ? 'shit' : 'zzbad';

    const result = await build().create.execute(admin, {
      names: { [main]: `${bad} shop` },
      description: `so ${bad}`,
    });

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'validation.failed',
        fields: [
          { path: `names.${main}`, code: 'blocked-term' },
          { path: 'description', code: 'blocked-term' },
        ],
      },
    });
    expect(rows.size).toBe(0);
  });

  it('links only live categories on level 1 or 2', async () => {
    const { create } = build();

    const result = await create.execute(admin, {
      names: { [main]: 'Grocery' },
      categoryIds: [cat(2), cat(4), cat(5), cat(9)],
    });

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'validation.failed',
        fields: [
          { path: 'categoryIds.1', code: 'too-deep' },
          { path: 'categoryIds.2', code: 'unknown' },
          { path: 'categoryIds.3', code: 'unknown' },
        ],
      },
    });
  });

  it('refuses everyone who is not an admin', async () => {
    const { create, edit, get, list } = build();
    const seller = contextOf('seller');

    for (const result of [
      await create.execute(seller, { names: { [main]: 'A' } }),
      await edit.execute(seller, { activityId: 'x', version: 1, names: { [main]: 'A' } }),
      await get.execute(seller, { activityId: 'x' }),
      await list.execute(seller, {}),
    ]) {
      expect(result).toEqual({ ok: false, error: { code: 'access.denied' } });
    }
  });

  describe('edit', () => {
    async function created() {
      const result = await build().create.execute(admin, {
        names: { [main]: 'Grocery' },
        categoryIds: [cat(1)],
      });
      if (!result.ok) throw new Error('setup');
      return result.value.activity;
    }

    it('replaces the content, keeps the code and raises the version', async () => {
      const activity = await created();
      usage = new Map();

      const result = await build().edit.execute(admin, {
        activityId: activity.id,
        version: 1,
        status: 'inactive',
        names: { [main]: 'Groceries', [second]: 'بقالة' },
        categoryIds: [cat(2)],
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.activity).toMatchObject({
        code: 'grocery',
        status: 'inactive',
        names: { [main]: 'Groceries', [second]: 'بقالة' },
        description: null,
        categoryIds: [cat(2)],
        version: 2,
      });
    });

    it('refuses to turn off an activity sellers carry, and fails closed when unread', async () => {
      const activity = await created();
      usage = new Map([[activity.id, { sellerCount: 3, mainSellerCount: 1 }]]);
      const off = {
        activityId: activity.id,
        version: 1,
        status: 'inactive',
        names: { [main]: 'Grocery' },
        categoryIds: [cat(1)],
      };

      expect(await build().edit.execute(admin, off)).toEqual({
        ok: false,
        error: { code: 'business-activity.in-use' },
      });
      usage = null;
      expect(await build().edit.execute(admin, off)).toEqual({
        ok: false,
        error: { code: 'access.unavailable' },
      });
      expect(rows.get(activity.id)).toMatchObject({ status: 'active', version: 1 });
      // Keeping it on needs no seller read at all.
      expect((await build().edit.execute(admin, { ...off, status: 'active' })).ok).toBe(true);
    });

    it('appends a created and an edited revision by the admin', async () => {
      const activity = await created();
      await build().edit.execute(admin, {
        activityId: activity.id,
        version: 1,
        names: { [main]: 'Groceries' },
      });

      expect(written.map((entry) => [entry.activityId, entry.action])).toEqual([
        [activity.id, 'created'],
        [activity.id, 'edited'],
      ]);
      const author = (admin.actor as { readonly accountId: string }).accountId;
      expect(written.every((entry) => entry.authorAccountId === author)).toBe(true);
    });

    it('saves a review checklist, keeps it when left out and keeps item ids across edits', async () => {
      const activity = await created();
      expect(activity.reviewChecklist).toEqual([]);

      const first = await build().edit.execute(admin, {
        activityId: activity.id,
        version: 1,
        names: { [main]: 'Grocery' },
        categoryIds: [cat(1)],
        reviewChecklist: [{ text: 'Food business registration seen' }, { text: 'Cold room' }],
      });
      if (!first.ok) throw new Error('first edit');
      const [registration, cold] = first.value.activity.reviewChecklist;
      expect(first.value.activity.reviewChecklist.map((item) => item.text)).toEqual([
        'Food business registration seen',
        'Cold room',
      ]);

      const kept = await build().edit.execute(admin, {
        activityId: activity.id,
        version: 2,
        names: { [main]: 'Grocery' },
        categoryIds: [cat(1)],
      });
      expect(kept.ok && kept.value.activity.reviewChecklist).toEqual([registration, cold]);

      const reordered = await build().edit.execute(admin, {
        activityId: activity.id,
        version: 3,
        names: { [main]: 'Grocery' },
        categoryIds: [cat(1)],
        reviewChecklist: [{ id: cold!.id, text: 'Cold room checked' }],
      });
      expect(reordered.ok && reordered.value.activity.reviewChecklist).toEqual([
        { id: cold!.id, text: 'Cold room checked' },
      ]);
      expect(reordered.ok && reordered.value.activity.version).toBe(4);
      expect(written.filter((entry) => entry.action === 'edited')).toHaveLength(3);

      const cleared = await build().edit.execute(admin, {
        activityId: activity.id,
        version: 4,
        names: { [main]: 'Grocery' },
        categoryIds: [cat(1)],
        reviewChecklist: [],
      });
      expect(cleared.ok && cleared.value.activity.reviewChecklist).toEqual([]);
    });

    it('refuses a checklist item that asserts a certification', async () => {
      const activity = await created();
      const hit = { typeCode: 'halal', span: { fromToken: 0, toToken: 0 } };
      const matcher: ClaimTextMatcher = {
        match: (_c, texts) =>
          Promise.resolve(ok(texts.map((t) => (t.text.includes('Halal') ? [hit] : [])))),
      };

      const result = await build(matcher).edit.execute(admin, {
        activityId: activity.id,
        version: 1,
        names: { [main]: 'Grocery' },
        reviewChecklist: [{ text: 'Licence seen' }, { text: 'Halal certificate seen' }],
      });

      expect(result).toEqual({
        ok: false,
        error: {
          code: 'business-activity.claim-word',
          fields: [{ path: 'reviewChecklist.1.text', code: 'claim-word' }],
        },
      });
      expect(rows.get(activity.id)).toMatchObject({ version: 1, reviewChecklist: [] });
    });

    it('keeps the status when it is left out', async () => {
      const activity = await created();

      const result = await build().edit.execute(admin, {
        activityId: activity.id,
        version: 1,
        names: { [main]: 'Grocery' },
      });

      expect(result.ok && result.value.activity.status).toBe('active');
    });

    it('answers conflict.stale for an old version, not-found for an unknown id', async () => {
      const activity = await created();

      expect(
        await build().edit.execute(admin, {
          activityId: activity.id,
          version: 7,
          names: { [main]: 'Grocery' },
        }),
      ).toEqual({ ok: false, error: { code: 'conflict.stale' } });
      expect(
        await build().edit.execute(admin, {
          activityId: 'not-an-id',
          version: 1,
          names: { [main]: 'Grocery' },
        }),
      ).toEqual({ ok: false, error: { code: 'business-activity.not-found' } });
    });

    it('answers name-taken when the store refuses a name', async () => {
      const activity = await created();
      taken = 'business-activity.name-taken';

      const result = await build().edit.execute(admin, {
        activityId: activity.id,
        version: 1,
        names: { [main]: 'Other' },
      });

      expect(result).toEqual({ ok: false, error: { code: 'business-activity.name-taken' } });
    });
  });

  it('reads one activity and lists by status', async () => {
    const { create, get, list } = build();
    const a = await create.execute(admin, { names: { [main]: 'Grocery' } });
    if (!a.ok) throw new Error('setup');

    expect(await get.execute(admin, { activityId: a.value.activity.id })).toEqual({
      ok: true,
      value: { activity: a.value.activity },
    });
    expect(await get.execute(admin, { activityId: cat(1) })).toEqual({
      ok: false,
      error: { code: 'business-activity.not-found' },
    });
    const all = await list.execute(admin, {});
    expect(all.ok && all.value.items.map((i) => i.code)).toEqual(['grocery']);
    expect(await list.execute(admin, { status: 'inactive' })).toEqual({
      ok: true,
      value: {
        items: [],
        nextAfterId: null,
        total: 0,
        page: 1,
        pageSize: 25,
        paging: 'pages',
        hasNext: false,
        locales: { default: main, supported: [...locales.supported] },
      },
    });
    expect(all.ok && all.value.items[0]?.actions).toEqual(['edit', 'deactivate']);
    const [only] = [...rows.values()];
    rows.set(only!.id, { ...only!, status: 'inactive' });
    const inactive = await list.execute(admin, { status: 'inactive' });
    expect(inactive.ok && inactive.value.items[0]?.actions).toEqual(['edit', 'activate', 'delete']);
    rows.set(only!.id, only!);
    editKey = false;
    const noEdit = await list.execute(admin, { paging: 'prev-next' });
    expect(noEdit).toMatchObject({ ok: true, value: { total: null, hasNext: false } });
    expect(noEdit.ok && noEdit.value.items[0]?.actions).toEqual([]);
    editKey = true;
    expect(
      await list.execute(admin, { q: 'groc', sort: 'status', direction: 'desc' }),
    ).toMatchObject({ ok: true, value: { total: 1 } });
    expect(await list.execute(admin, { limit: 5, page: 2 })).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'page', code: 'conflict' }] },
    });
    expect(await list.execute(admin, { q: 'a', search: 'b' })).toMatchObject({ ok: false });
    expect(await list.execute(admin, { limit: 0 })).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'limit', code: 'range' }] },
    });
  });

  it('lists category names, seller counts, product counts, the sellers order and the unused filter', async () => {
    const { create, list } = build();
    const made = async (name: string, categoryIds: Id<'Category'>[]) => {
      const r = await create.execute(admin, { names: { [main]: name }, categoryIds });
      if (!r.ok) throw new Error('setup');
      return r.value.activity.id;
    };
    const butcher = await made('Butcher', [cat(1)]);
    const grocery = await made('Grocery', [cat(1), cat(2)]);
    const empty = await made('Empty', []);
    usage = new Map([
      [butcher, { sellerCount: 2, mainSellerCount: 1 }],
      [grocery, { sellerCount: 5, mainSellerCount: 4 }],
    ]);

    const byCode = await list.execute(admin, {});
    expect(byCode.ok && byCode.value.items.map((i) => i.code)).toEqual([
      'butcher',
      'empty',
      'grocery',
    ]);
    const first = byCode.ok ? byCode.value.items[0] : undefined;
    expect(first).toMatchObject({
      categories: [{ id: cat(1), name: 'Category 1' }],
      sellerCount: 2,
      mainSellerCount: 1,
      productCount: 0,
    });

    const bySellers = await list.execute(admin, { sort: 'sellers', direction: 'desc' });
    expect(bySellers.ok && bySellers.value.items.map((i) => i.code)).toEqual([
      'grocery',
      'butcher',
      'empty',
    ]);
    expect(bySellers).toMatchObject({ ok: true, value: { total: 3 } });

    const unused = await list.execute(admin, { onlyUnused: true });
    expect(unused.ok && unused.value.items.map((i) => i.id)).toEqual([empty]);
    expect(unused).toMatchObject({ ok: true, value: { total: 1 } });

    const noCategories = await list.execute(admin, { onlyWithoutCategories: 'true' });
    expect(noCategories.ok && noCategories.value.items.map((i) => i.id)).toEqual([empty]);
    const inCategory = await list.execute(admin, { categoryId: cat(2) });
    expect(inCategory.ok && inCategory.value.items.map((i) => i.id)).toEqual([grocery]);

    // When the seller counts cannot be read the rows show no count and nothing is hidden by it.
    usage = null;
    const unusedBlind = await list.execute(admin, { onlyUnused: true });
    expect(unusedBlind.ok && unusedBlind.value.items).toHaveLength(3);
    const noCounts = await list.execute(admin, {});
    expect(noCounts.ok && noCounts.value.items[0]?.sellerCount).toBeNull();
    expect(await list.execute(admin, { onlyUnused: 'maybe' })).toMatchObject({ ok: false });
    expect(await list.execute(admin, { categoryId: 'nope' })).toMatchObject({ ok: false });
  });

  it('asks sellers for the counts in batches of 200 ids', async () => {
    const { create, list } = build();
    const first = await create.execute(admin, { names: { [main]: 'Seed' } });
    if (!first.ok) throw new Error('setup');
    const seed = rows.get(first.value.activity.id)!;
    for (let n = 0; n < 204; n += 1) {
      const id =
        `01990000-0000-7000-8000-${(0xa000 + n).toString(16).padStart(12, '0')}` as Id<'BusinessActivity'>;
      rows.set(id, {
        ...seed,
        id,
        code: `bulk-${String(n).padStart(3, '0')}`,
        names: [{ locale: main, name: `Bulk ${n}` }],
      });
    }
    usage = new Map();
    usageCalls.length = 0;
    const sorted = await list.execute(admin, { sort: 'sellers', pageSize: 100 });
    expect(usageCalls).toEqual([200, 5]);
    expect(sorted).toMatchObject({ ok: true, value: { total: 205 } });
  });

  it('filters by creation time: createdFrom inclusive, createdTo exclusive', async () => {
    const { create, list } = build();
    const a = await create.execute(admin, { names: { [main]: 'Grocery' } });
    if (!a.ok) throw new Error('setup');
    const made = a.value.activity.createdAt;
    const codes = async (input: Record<string, unknown>) => {
      const result = await list.execute(admin, input);
      return result.ok ? result.value.items.map((i) => i.code) : result.error;
    };
    expect(await codes({ createdFrom: made, createdTo: '2999-01-01T00:00:00Z' })).toEqual([
      'grocery',
    ]);
    expect(await codes({ createdTo: made })).toEqual([]);
    expect(await codes({ createdFrom: '2999-01-01T00:00:00+10:00' })).toEqual([]);
    expect(await codes({ createdFrom: '', createdTo: '' })).toEqual(['grocery']);
    expect(await codes({ createdFrom: '2026-11-01' })).toEqual({
      code: 'validation.failed',
      fields: [{ path: 'createdFrom', code: 'format' }],
    });
    expect(
      await codes({ createdFrom: '2026-11-02T00:00:00Z', createdTo: '2026-11-01T00:00:00Z' }),
    ).toEqual({ code: 'validation.failed', fields: [{ path: 'createdTo', code: 'range' }] });
    // The older cursor read takes the same filter.
    expect(await codes({ limit: 5, createdFrom: '2999-01-01T00:00:00Z' })).toEqual([]);
  });
});
