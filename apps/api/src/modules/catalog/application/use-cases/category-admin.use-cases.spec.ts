import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { MemoryCategoryTaxRuleStore } from '../../../../../test/support/catalog-category-tax-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { AdminStoredCategory, CategoryProductFact } from '../../domain/category-admin-tree';
import type { AdminCategoryReader } from '../ports/admin-category.reader';
import type { FeatureSetRecord } from '../ports/attribute-admin.reader';
import { CATEGORY_LINKS_LOAD_MAX } from '../attributes/category-links';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import { CategoryEditProbe } from './category-edit-probe.use-case';
import { CategoryImportProbe } from './category-import-probe.use-case';
import { CategoryRestructureProbe } from './category-restructure-probe.use-case';
import {
  categoryActions,
  type AccessProbe,
  type CategoryActionFacts,
  type CategoryActionProbes,
} from '../categories/category-admin-views';
import type { MoveJobRecord } from '../ports/category-product-move.store';
import type { CategoryEditStore } from '../ports/category-edit.store';
import type { CategoryRetirementCheck } from '../ports/category-retirement-check';
import type { EditableCategory } from '../../domain/category-edit';
import { MemoryCategoryRestructureStore } from '../../../../../test/support/catalog-category-editor-fakes';
import { ProductApproveProbe } from './product-approve-probe.use-case';
import { CategoryAdminGet } from './category-admin-get.use-case';
import { CategoryAdminTree } from './category-admin-tree.use-case';
import { CategoryImpact } from './category-impact.use-case';
import { RecordingReview } from '../../../../../test/support/system-request-fakes';

// The admin category reads in memory, on both Market fixtures: the tree with its counts, the detail
// with path, history and allowed actions, the impact, the 404 rule, the admin-only rule and the
// declared keys. The database behaviour (counts, the time bound) is in test/db.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-11-02T00:00:00Z');

const FIXTURES = [
  { code: 'AU', locales: { default: 'en', supported: ['en', 'fa'] } },
  { code: 'ZZ', locales: { default: 'zz', supported: ['zz', 'en'] } },
] as const;

describe.each(FIXTURES)('category admin reads in market $code', ({ code, locales }) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const clock = new FixedClock(T0);
  const ids = new SequenceIdGenerator(clock);
  const main = locales.default;

  let held = new Set<string>();
  const check: AuthorisationCheck = {
    check: (_c, declaration) => {
      const rule = declaration.rule;
      const keys = rule.kind === 'permissions' ? rule.allOf : [];
      return Promise.resolve(
        keys.every((key) => held.has(key))
          ? { allowed: true }
          : { allowed: false, denial: { code: 'access.denied' } },
      );
    },
  };
  const gate = createUseCaseGate(markets, check);

  const cat = (n: number): Id<'Category'> =>
    `01990000-0000-7000-8000-${(0xc00 + n).toString(16).padStart(12, '0')}` as Id<'Category'>;
  const node = (
    n: number,
    parent: number | null,
    status: AdminStoredCategory['status'] = 'active',
    names: AdminStoredCategory['names'] = [{ locale: main, name: `Category ${n}` }],
  ): AdminStoredCategory => ({
    id: cat(n),
    parentId: parent === null ? null : cat(parent),
    slug: `c${n}`,
    status,
    mergedIntoId: null,
    names,
    revisionNo: 1,
    version: 3,
    position: 0,
    showInMenu: true,
  });
  let nodes: AdminStoredCategory[] = [];
  let facts: CategoryProductFact[] = [];
  let complete = true;
  let detailFacts: { hiddenById: Id<'Category'> | null; createdByKind: 'seed' | 'admin' } = {
    hiddenById: null,
    createdByKind: 'seed',
  };
  let serverFacts = { everShown: true, productRevisions: 0, directProducts: 1, jobs: 0 };
  const reader: AdminCategoryReader = {
    categories: () => Promise.resolve(nodes),
    treeVersion: () => Promise.resolve(7),
    productFacts: () => Promise.resolve({ facts, complete }),
    detail: () =>
      Promise.resolve({
        texts: [],
        seo: { title: null, description: null, noindex: false },
        showInMenu: true,
        imageId: null,
        ...detailFacts,
      }),
    revisions: (_m, id) =>
      Promise.resolve(
        nodes.some((n) => n.id === id)
          ? [
              {
                revisionNo: 1,
                changeKind: 'created',
                authorKind: 'seed' as const,
                authorAccountId: null,
                parentId: null,
                names: [{ locale: main, name: 'Category 1' }],
                createdAt: T0,
              },
            ]
          : [],
      ),
  };
  const unitOfWork = {
    run: <T, E>(_m: MarketContext, work: () => Promise<Result<T, E>>) => work(),
  } as unknown as UnitOfWork;
  const policy = {
    locales: () => ({ default: main, supported: [...locales.supported] }),
    maxCategoryDepth: () => 4,
  } as unknown as CatalogMarketPolicy;
  const categoryProbes = {
    edit: new CategoryEditProbe(gate),
    restructure: new CategoryRestructureProbe(gate),
    importing: new CategoryImportProbe(gate),
    productApprove: new ProductApproveProbe(gate),
  };
  let links: {
    categoryId: Id<'Category'>;
    familyId: Id<'AttributeFamily'> | null;
    filters: string[];
  }[] = [];
  let families: FeatureSetRecord[] = [];
  /** The Market of every links and feature-set read, to prove one read each, in the caller's Market. */
  const reads: { port: string; marketId: string }[] = [];
  const tree = new CategoryAdminTree(gate, {
    unitOfWork,
    review: new RecordingReview(),
    adminCategoryReader: reader,
    policy,
    categoryProbes,
    linkStore: {
      all: (m, limit) => {
        reads.push({ port: 'links', marketId: m.marketId });
        return Promise.resolve(links.slice(0, limit));
      },
    },
    attributeAdminReader: {
      featureSets: (m, limit) => {
        reads.push({ port: 'featureSets', marketId: m.marketId });
        return Promise.resolve(families.slice(0, limit));
      },
    },
  });
  const get = new CategoryAdminGet(gate, {
    unitOfWork,
    adminCategoryReader: reader,
    policy,
    categoryProbes,
    review: new RecordingReview(),
    store: {
      discardFacts: () =>
        Promise.resolve({
          everShown: serverFacts.everShown,
          productRevisions: serverFacts.productRevisions,
        }),
    },
    moveStore: {
      countProducts: () => Promise.resolve(serverFacts.directProducts),
      listForSource: () =>
        Promise.resolve(
          Array.from({ length: serverFacts.jobs }, () => ({ state: 'running' }) as MoveJobRecord),
        ),
    },
  });
  /** The certificate check of a blocker read: ok, or the refusal given here. */
  let retirementAnswer: Awaited<ReturnType<CategoryRetirementCheck['assertRetirable']>> = {
    ok: true,
    value: undefined,
  };
  const restructureStore = new MemoryCategoryRestructureStore();
  const taxRules = new MemoryCategoryTaxRuleStore();
  const impact = new CategoryImpact(gate, {
    unitOfWork,
    adminCategoryReader: reader,
    linkStore: { all: () => Promise.resolve(links) },
    // The editable tree the blockers are planned on: the same nodes as the reader's.
    store: {
      loadAll: () =>
        Promise.resolve(
          nodes.map((n): EditableCategory => ({
            id: n.id,
            parentId: n.parentId,
            slug: n.slug,
            status: n.status,
            hiddenById: null,
            mergedIntoId: n.mergedIntoId,
            position: Number(n.id.slice(-3)),
            version: n.version,
            revisionNo: n.revisionNo,
            createdByKind: 'seed',
            showInMenu: n.showInMenu,
            imageId: null,
            seo: { title: null, description: null, noindex: false },
            texts: n.names.map((name) => ({
              locale: name.locale,
              name: name.name,
              shortDescription: null,
              keywords: [],
            })),
          })),
        ),
    } as unknown as CategoryEditStore,
    restructure: restructureStore,
    taxRules,
    policy: {
      ...policy,
      maxCategoryDepth: () => 4,
      taxCategoryCodes: () => ['standard', 'zero'],
      maxCategoryChangeTags: () => 1000,
    },
    retirement: {
      assertRetirable: () => Promise.resolve(retirementAnswer),
      retired: () => Promise.resolve({ ok: true, value: undefined }),
    },
    categoryProbes,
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
  const factsOf = (over: Partial<CategoryActionFacts>): CategoryActionFacts => ({
    status: 'active',
    hiddenById: null,
    parentId: null,
    parentStatus: null,
    level: 2,
    maxDepth: 4,
    liveChildren: 0,
    anyChildren: 0,
    liveSiblings: 1,
    missingLocales: [],
    createdByKind: 'seed',
    everShown: true,
    productRevisions: 0,
    directProducts: 1,
    moveInProgress: false,
    ...over,
  });

  beforeEach(() => {
    held = new Set(['catalog.category-tree.view']);
    detailFacts = { hiddenById: null, createdByKind: 'seed' };
    retirementAnswer = { ok: true, value: undefined };
    restructureStore.products.clear();
    restructureStore.archiveOthers.clear();
    serverFacts = { everShown: true, productRevisions: 0, directProducts: 1, jobs: 0 };
    nodes = [
      node(1, null),
      node(2, 1),
      node(3, 2),
      node(4, null, 'archived', [{ locale: main, name: 'Zed' }]),
    ];
    facts = [
      { categoryIds: [cat(3)], offers: 2, listedOffers: 1, offersWithActiveTag: 1 },
      { categoryIds: [cat(2)], offers: 1, listedOffers: 0, offersWithActiveTag: 0 },
    ];
    complete = true;
    links = [];
    families = [];
    reads.length = 0;
  });

  it('declares the view key for every read, under its own name', () => {
    for (const read of [CategoryAdminTree, CategoryAdminGet, CategoryImpact]) {
      expect(read.access.rule).toEqual({
        kind: 'permissions',
        allOf: ['catalog.category-tree.view'],
      });
    }
    expect(CategoryAdminTree.access.name).toBe('catalog.category-admin-tree');
    expect(CategoryEditProbe.access.rule).toEqual({
      kind: 'permissions',
      allOf: ['catalog.category-tree.edit'],
    });
    expect(CategoryRestructureProbe.access.rule).toEqual({
      kind: 'permissions',
      allOf: ['catalog.category-tree.restructure'],
    });
    expect(CategoryImportProbe.access.rule).toEqual({
      kind: 'permissions',
      allOf: ['catalog.category-tree.import'],
    });
  });

  it('lists the whole tree in any status with counts, the version and the locales', async () => {
    const answer = await tree.execute(admin, {});
    expect(answer.ok).toBe(true);
    if (!answer.ok) return;
    expect(answer.value.treeVersion).toBe(7);
    expect(answer.value.defaultLocale).toBe(main);
    expect(answer.value.requiredLocales).toEqual([main]);
    expect(answer.value.maxDepth).toBe(4);
    expect(answer.value.complete).toBe(true);
    expect(answer.value.categories.map((c) => [c.slug, c.depth, c.status])).toEqual([
      ['c1', 0, 'active'],
      ['c2', 1, 'active'],
      ['c3', 2, 'active'],
      ['c4', 0, 'archived'],
    ]);
    expect(answer.value.categories[0]!.counts).toEqual({
      liveProducts: 1,
      liveProductsDirect: 0,
      offers: 3,
    });
  });

  it('passes on that the counts ran out of time', async () => {
    complete = false;
    const answer = await tree.execute(admin, {});
    expect(answer.ok && answer.value.complete).toBe(false);
  });

  it('answers the page actions by the keys the caller holds', async () => {
    const view = await tree.execute(admin, {});
    const missing = (key: string) => ({
      allowed: false,
      denial: 'access.permission-missing',
      details: { missing: [key] },
    });
    expect(view.ok && view.value.actions).toEqual({
      'platform-category.create': missing('catalog.category-tree.edit'),
      'platform-category.import': missing('catalog.category-tree.import'),
      'platform-category.export': missing('catalog.category-tree.import'),
    });
    held = new Set([
      'catalog.category-tree.view',
      'catalog.category-tree.edit',
      'catalog.category-tree.import',
    ]);
    const more = await tree.execute(admin, {});
    expect(more.ok && more.value.actions['platform-category.create']).toEqual({ allowed: true });
    expect(more.ok && more.value.actions['platform-category.import']).toEqual({ allowed: true });
  });

  it('refuses an acting-as session every structural action', async () => {
    // The gate needs a minted context, which cannot carry the marker; the action map reads the
    // reserved `actingAs` field of the actor itself, so it is checked here with probes that admit.
    const admit = { execute: () => Promise.resolve({ ok: true as const, value: {} }) };
    const all = { edit: admit, restructure: admit, importing: admit, productApprove: admit };
    const acting = {
      actor: { kind: 'authenticated', population: 'admin', actingAs: { adminAccountId: 'x' } },
    } as unknown as CallContext;
    const actions = await categoryActions(acting, all, factsOf({}));
    expect(actions['platform-category.rename']).toEqual({
      allowed: false,
      denial: 'access.acting-as-refused',
    });
    expect(actions['platform-category.move']).toEqual({
      allowed: false,
      denial: 'access.acting-as-refused',
    });
    const plain = {
      actor: { kind: 'authenticated', population: 'admin' },
    } as unknown as CallContext;
    const normal = await categoryActions(plain, all, factsOf({}));
    expect(normal['platform-category.move']).toEqual({ allowed: true });
  });

  describe('the exact reason of each category action (category editor design section 5)', () => {
    const admit: AccessProbe = { execute: () => Promise.resolve({ ok: true as const, value: {} }) };
    const refuse: AccessProbe = {
      execute: () => Promise.resolve({ ok: false as const, error: { code: 'access.denied' } }),
    };
    const all: CategoryActionProbes = {
      edit: admit,
      restructure: admit,
      importing: admit,
      productApprove: admit,
    };
    const plain = {
      actor: { kind: 'authenticated', population: 'admin' },
    } as unknown as CallContext;
    const answers = (over: Partial<CategoryActionFacts>, probes = all) =>
      categoryActions(plain, probes, factsOf(over));

    it('names the missing key, the product-approve key of Move its products included', async () => {
      const actions = await answers({}, { ...all, productApprove: refuse });
      expect(actions['platform-category.move-products']).toEqual({
        allowed: false,
        denial: 'access.permission-missing',
        details: { missing: ['catalog.product.approve'] },
      });
      expect(actions['platform-category.move']).toEqual({ allowed: true });
      const none = await answers({}, { ...all, restructure: refuse, productApprove: refuse });
      expect(none['platform-category.move-products']?.details?.missing).toEqual([
        'catalog.category-tree.restructure',
        'catalog.product.approve',
      ]);
    });

    it('allows the edits, moves and Show on a hidden category, as the writes do', async () => {
      const actions = await answers({ status: 'hidden' });
      for (const code of ['rename', 'change-slug', 'reorder', 'move', 'merge', 'show']) {
        expect(actions[`platform-category.${code}`]).toEqual({ allowed: true });
      }
      expect(actions['platform-category.hide']).toEqual({
        allowed: false,
        denial: 'category.already-hidden',
      });
    });

    it('refuses everything on a merged or archived category as not editable', async () => {
      for (const status of ['merged', 'archived'] as const) {
        const actions = await answers({ status });
        for (const answer of Object.values(actions)) {
          expect(answer).toEqual({ allowed: false, denial: 'category.not-editable' });
        }
      }
    });

    it('refuses Add subcategory on the deepest level with the Market limit', async () => {
      const actions = await answers({ level: 4, maxDepth: 4 });
      expect(actions['platform-category.create-child']).toEqual({
        allowed: false,
        denial: 'category.depth-exceeded',
        details: { max: 4 },
      });
      expect((await answers({ level: 3 }))['platform-category.create-child']).toEqual({
        allowed: true,
      });
    });

    it('names why Show is refused: shown, hidden by or under a hidden parent, a missing name', async () => {
      const parent = cat(1);
      expect((await answers({ status: 'active' }))['platform-category.show']).toEqual({
        allowed: false,
        denial: 'category.not-hidden',
      });
      expect(
        (await answers({ status: 'hidden', hiddenById: parent }))['platform-category.show'],
      ).toEqual({
        allowed: false,
        denial: 'category.parent-hidden',
        details: { parentId: parent },
      });
      expect(
        (await answers({ status: 'hidden', parentId: parent, parentStatus: 'hidden' }))[
          'platform-category.show'
        ],
      ).toEqual({
        allowed: false,
        denial: 'category.parent-hidden',
        details: { parentId: parent },
      });
      expect(
        (await answers({ status: 'hidden', missingLocales: ['ar'] }))['platform-category.show'],
      ).toEqual({
        allowed: false,
        denial: 'category.required-locale-missing',
        details: { locales: ['ar'] },
      });
    });

    it('refuses a reorder of an only child and an archive with live subcategories', async () => {
      expect((await answers({ liveSiblings: 0 }))['platform-category.reorder']).toEqual({
        allowed: false,
        denial: 'category.reorder-edge',
      });
      expect((await answers({ liveChildren: 3 }))['platform-category.archive']).toEqual({
        allowed: false,
        denial: 'category.has-subcategories',
        details: { count: 3 },
      });
    });

    it('refuses Move its products with none to move or a move under way', async () => {
      expect((await answers({ directProducts: 0 }))['platform-category.move-products']).toEqual({
        allowed: false,
        denial: 'category.no-products',
      });
      expect((await answers({ moveInProgress: true }))['platform-category.move-products']).toEqual({
        allowed: false,
        denial: 'category.move-in-progress',
      });
    });

    it('allows Discard only for a hidden, admin-made, never-shown, empty category', async () => {
      const discardable: Partial<CategoryActionFacts> = {
        status: 'hidden',
        createdByKind: 'admin',
        everShown: false,
        anyChildren: 0,
        productRevisions: 0,
      };
      expect((await answers(discardable))['platform-category.discard']).toEqual({
        allowed: true,
      });
      const because = async (over: Partial<CategoryActionFacts>) =>
        (await answers({ ...discardable, ...over }))['platform-category.discard']?.details?.because;
      expect(await because({ status: 'active' })).toBe('not-hidden');
      expect(await because({ createdByKind: 'seed' })).toBe('seeded');
      expect(await because({ everShown: true })).toBe('shown');
      expect(await because({ anyChildren: 1 })).toBe('has-subcategories');
      expect(await because({ productRevisions: 2 })).toBe('has-products');
    });
  });

  it('reads one category with its path, history, missing locales and actions', async () => {
    held = new Set(['catalog.category-tree.view', 'catalog.category-tree.edit']);
    const answer = await get.execute(admin, { categoryId: cat(3) });
    expect(answer.ok).toBe(true);
    if (!answer.ok) return;
    expect(answer.value.path.map((p) => p.slug)).toEqual(['c1', 'c2', 'c3']);
    expect(answer.value.category.counts.liveProductsDirect).toBe(1);
    expect(answer.value.missingLocales).toEqual([]);
    expect(answer.value.revisions).toHaveLength(1);
    expect(answer.value.revisions[0]!.createdAt).toBe(T0.toString());
    expect(answer.value.actions['platform-category.rename']).toEqual({ allowed: true });
    expect(answer.value.actions['platform-category.move']).toEqual({
      allowed: false,
      denial: 'access.permission-missing',
      details: { missing: ['catalog.category-tree.restructure'] },
    });
  });

  it('builds the action facts from the tree and the server reads', async () => {
    held = new Set([
      'catalog.category-tree.view',
      'catalog.category-tree.edit',
      'catalog.category-tree.restructure',
      'catalog.product.approve',
    ]);
    nodes = [...nodes, node(5, 2)];
    detailFacts = { hiddenById: null, createdByKind: 'admin' };
    serverFacts = { everShown: false, productRevisions: 0, directProducts: 0, jobs: 0 };
    const leaf = await get.execute(admin, { categoryId: cat(3) });
    expect(leaf.ok).toBe(true);
    if (!leaf.ok) return;
    expect(leaf.value.actions['platform-category.reorder']).toEqual({ allowed: true });
    expect(leaf.value.actions['platform-category.create-child']).toEqual({ allowed: true });
    expect(leaf.value.actions['platform-category.move-products']).toEqual({
      allowed: false,
      denial: 'category.no-products',
    });
    // Active, so not discardable even though nothing else keeps it.
    expect(leaf.value.actions['platform-category.discard']?.details?.because).toBe('not-hidden');
    const group = await get.execute(admin, { categoryId: cat(2) });
    expect(group.ok && group.value.actions['platform-category.archive']).toEqual({
      allowed: false,
      denial: 'category.has-subcategories',
      details: { count: 2 },
    });
    expect(group.ok && group.value.actions['platform-category.reorder']).toEqual({
      allowed: false,
      denial: 'category.reorder-edge',
    });
    serverFacts = { ...serverFacts, directProducts: 3, jobs: 1 };
    const busy = await get.execute(admin, { categoryId: cat(3) });
    expect(busy.ok && busy.value.actions['platform-category.move-products']).toEqual({
      allowed: false,
      denial: 'category.move-in-progress',
    });
  });

  it('names a required locale a category has no name in, and denies edits to an archived one', async () => {
    held = new Set(['catalog.category-tree.view', 'catalog.category-tree.edit']);
    nodes[3] = node(4, null, 'archived', [{ locale: 'xx', name: 'Elsewhere' }]);
    const answer = await get.execute(admin, { categoryId: cat(4) });
    expect(answer.ok).toBe(true);
    if (!answer.ok) return;
    expect(answer.value.missingLocales).toEqual([main]);
    expect(answer.value.actions['platform-category.rename']).toEqual({
      allowed: false,
      denial: 'category.not-editable',
    });
  });

  it('answers the same category.not-found for a malformed, unknown and other-Market id', async () => {
    const wrong = [
      await get.execute(admin, { categoryId: 'nope' }),
      await get.execute(admin, { categoryId: cat(99) }),
      await get.execute(admin, { categoryId: 42 }),
      await get.execute(admin, {} as never),
      await impact.execute(admin, { categoryId: 'nope', action: 'move' }),
      await impact.execute(admin, { categoryId: cat(99), action: 'move' }),
    ];
    for (const answer of wrong) {
      expect(answer).toEqual({ ok: false, error: { code: 'category.not-found' } });
    }
  });

  it('reports the impact of a move, a merge and an archive', async () => {
    for (const action of ['move', 'merge', 'archive'] as const) {
      const answer = await impact.execute(admin, { categoryId: cat(2), action });
      expect(answer).toEqual({
        ok: true,
        value: {
          action,
          products: 2,
          directProducts: 1,
          offers: 3,
          listedOffers: 1,
          offersWithActiveTag: 1,
          descendants: 1,
          // A viewer (no restructure key) gets the counts only, never the blockers.
          complete: true,
        },
      });
    }
  });

  describe('the blockers only the server knows (category editor design section 6)', () => {
    beforeEach(() => {
      held = new Set(['catalog.category-tree.view', 'catalog.category-tree.restructure']);
    });

    it('checks an archive always, a move or merge only with a target', async () => {
      const archive = await impact.execute(admin, { categoryId: cat(2), action: 'archive' });
      expect(archive.ok && archive.value.blockers).toEqual([
        { code: 'category.has-subcategories' },
      ]);
      const move = await impact.execute(admin, { categoryId: cat(2), action: 'move' });
      expect(move.ok && 'blockers' in move.value).toBe(false);
    });

    it('tells a viewer without the restructure key no blocker', async () => {
      held = new Set(['catalog.category-tree.view']);
      retirementAnswer = {
        ok: false,
        error: { code: 'category.referenced-by-policy', typeCodes: ['halal'] },
      };
      const answer = await impact.execute(admin, { categoryId: cat(3), action: 'archive' });
      expect(answer.ok && 'blockers' in answer.value).toBe(false);
    });

    it('names the certificate rule that names a category the archive retires', async () => {
      retirementAnswer = {
        ok: false,
        error: { code: 'category.referenced-by-policy', typeCodes: ['halal'] },
      };
      const answer = await impact.execute(admin, { categoryId: cat(3), action: 'archive' });
      expect(answer.ok && answer.value.blockers).toEqual([
        { code: 'category.referenced-by-policy', details: { typeCodes: ['halal'] } },
      ]);
    });

    it('names a product that would be left with no live category', async () => {
      restructureStore.archiveOthers.set(cat(3), [[], [cat(2)]]);
      const answer = await impact.execute(admin, { categoryId: cat(3), action: 'archive' });
      expect(answer.ok && answer.value.blockers).toEqual([
        { code: 'category.only-platform-category', details: { total: 1 } },
      ]);
    });

    it('fails closed: an unreadable certificate check is a blocker', async () => {
      retirementAnswer = { ok: false, error: { code: 'category.check-unavailable' } };
      const answer = await impact.execute(admin, {
        categoryId: cat(3),
        action: 'move',
        targetId: cat(1),
      });
      expect(answer.ok && answer.value.blockers).toEqual([{ code: 'category.check-unavailable' }]);
    });

    it('names a target that would break the tree, and none for a clean move', async () => {
      const cycle = await impact.execute(admin, {
        categoryId: cat(2),
        action: 'move',
        targetId: cat(3),
      });
      expect(cycle.ok && cycle.value.blockers).toEqual([{ code: 'category.cycle' }]);
      const same = await impact.execute(admin, {
        categoryId: cat(3),
        action: 'move',
        targetId: cat(2),
      });
      expect(same.ok && same.value.blockers).toEqual([{ code: 'category.move-unchanged' }]);
      const clean = await impact.execute(admin, {
        categoryId: cat(3),
        action: 'move',
        targetId: cat(1),
      });
      expect(clean.ok && clean.value.blockers).toEqual([]);
    });

    it('says what a move changes of inherited tax, and refuses a merge that does', async () => {
      // 1 > 2 > 3; the target department says another tax than 1.
      nodes = [...nodes, node(5, null)];
      taxRules.put(cat(1), 'standard');
      taxRules.put(cat(5), 'zero');
      taxRules.products.set(cat(3), { standard: 6, zero: 1 });
      const asked = { categoryId: cat(2), targetId: cat(5) };
      const move = await impact.execute(admin, { ...asked, action: 'move' });
      expect(move).toMatchObject({
        ok: true,
        value: { blockers: [], tax: { categoriesChanged: 2, productsDiffer: 6 } },
      });
      const merge = await impact.execute(admin, { ...asked, action: 'merge' });
      expect(merge.ok && merge.value.blockers).toEqual([
        { code: 'category.tax-changes', details: { total: 2 } },
      ]);
      taxRules.rules.clear();
    });

    it('names a merge into its own subcategory', async () => {
      const answer = await impact.execute(admin, {
        categoryId: cat(2),
        action: 'merge',
        targetId: cat(3),
      });
      expect(answer.ok && answer.value.blockers).toEqual([{ code: 'category.cycle' }]);
    });
  });

  describe('the feature set changes of a move or merge (review amendments, C4)', () => {
    const family = (n: number) =>
      `01990000-0000-7000-8000-${(0xf000 + n).toString(16).padStart(12, '0')}` as Id<'AttributeFamily'>;
    beforeEach(() => {
      nodes = [...nodes, node(5, null)];
      links = [
        { categoryId: cat(1), familyId: family(1), filters: [] },
        { categoryId: cat(5), familyId: family(5), filters: [] },
      ];
    });

    it('counts the products whose inherited feature set a move would change', async () => {
      const answer = await impact.execute(admin, {
        categoryId: cat(2),
        action: 'move',
        targetId: cat(5),
      });
      expect(answer).toMatchObject({ ok: true, value: { featureSetChanges: 2, products: 2 } });
      const top = await impact.execute(admin, {
        categoryId: cat(2),
        action: 'move',
        targetId: null,
      });
      expect(top).toMatchObject({ ok: true, value: { featureSetChanges: 2 } });
    });

    it('counts none when the target gives the same feature set, and keeps "at least"', async () => {
      complete = false;
      const answer = await impact.execute(admin, {
        categoryId: cat(2),
        action: 'merge',
        targetId: cat(1),
      });
      expect(answer).toMatchObject({ ok: true, value: { featureSetChanges: 0, complete: false } });
      // A count above zero is "at least" too when the read ran out of time.
      const some = await impact.execute(admin, {
        categoryId: cat(2),
        action: 'move',
        targetId: cat(5),
      });
      expect(some).toMatchObject({ ok: true, value: { featureSetChanges: 2, complete: false } });
    });

    it('leaves the count out without a target, and refuses one for an archive or an unknown one', async () => {
      const plain = await impact.execute(admin, { categoryId: cat(2), action: 'move' });
      expect(plain.ok && 'featureSetChanges' in plain.value).toBe(false);
      expect(
        await impact.execute(admin, { categoryId: cat(2), action: 'archive', targetId: cat(5) }),
      ).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'targetId', code: 'unknown' }] },
      });
      expect(
        await impact.execute(admin, { categoryId: cat(2), action: 'merge', targetId: 'nope' }),
      ).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'targetId', code: 'format' }] },
      });
      expect(
        await impact.execute(admin, { categoryId: cat(2), action: 'merge', targetId: null }),
      ).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'targetId', code: 'format' }] },
      });
      expect(
        await impact.execute(admin, { categoryId: cat(2), action: 'merge', targetId: cat(98) }),
      ).toEqual({ ok: false, error: { code: 'category.not-found' } });
    });
  });

  it('refuses an impact with no or an unknown action, and an unknown field', async () => {
    const bad = [
      await impact.execute(admin, { categoryId: cat(2) }),
      await impact.execute(admin, { categoryId: cat(2), action: 'delete' }),
      await impact.execute(admin, { categoryId: cat(2), action: 'move', extra: 1 } as never),
    ];
    expect(bad[0]).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    expect(bad[1]).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    expect(bad[2]).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
  });

  it('answers catalog.categories-unavailable for a tree that cannot be built', async () => {
    nodes = [node(2, 9)];
    expect(await tree.execute(admin, {})).toEqual({
      ok: false,
      error: { code: 'catalog.categories-unavailable' },
    });
  });

  it('is for the admin population with the view key only', async () => {
    const seller = contextOf('seller');
    expect((await tree.execute(seller, {})).ok).toBe(false);
    held = new Set();
    expect(await tree.execute(admin, {})).toMatchObject({
      ok: false,
      error: { code: 'access.denied' },
    });
  });
  describe('the effective feature set of each row (admin Feature set filter)', () => {
    const family = (n: number) =>
      `01990000-0000-7000-8000-${(0xfa00 + n).toString(16).padStart(12, '0')}` as Id<'AttributeFamily'>;
    const record = (n: number, familyCode: string): FeatureSetRecord => ({
      id: family(n),
      code: familyCode,
      status: 'active',
      createdByKind: 'admin',
      createdAt: T0,
      revisionNo: 1,
      version: 1,
      names: {},
      groups: [],
    });
    const rowsOf = (answer: Awaited<ReturnType<CategoryAdminTree['execute']>>) =>
      answer.ok
        ? answer.value.categories.map((c) => [
            c.slug,
            c.featureSetId,
            c.featureSetCode,
            c.featureSetFromCategoryId,
            c.inherited,
          ])
        : answer.error;

    beforeEach(() => {
      // c1 holds A, c2 inherits it, c3 holds B itself, c4 (archived department) has none.
      links = [
        { categoryId: cat(1), familyId: family(1), filters: [] },
        { categoryId: cat(2), familyId: null, filters: ['colour'] },
        { categoryId: cat(3), familyId: family(2), filters: [] },
      ];
      families = [record(1, 'pantry-basics'), record(2, `rice-${code.toLowerCase()}`)];
    });

    it('resolves own and inherited sets with one read of links and of feature sets', async () => {
      const answer = await tree.execute(admin, {});
      expect(rowsOf(answer)).toEqual([
        ['c1', family(1), 'pantry-basics', cat(1), false],
        ['c2', family(1), 'pantry-basics', cat(1), true],
        ['c3', family(2), `rice-${code.toLowerCase()}`, cat(3), false],
        ['c4', null, null, null, false],
      ]);
      expect(reads).toEqual([
        { port: 'links', marketId: code },
        { port: 'featureSets', marketId: code },
      ]);
    });

    it('agrees with the attribute-links rule: the nearest holder wins over a farther one', async () => {
      links = [
        { categoryId: cat(1), familyId: family(1), filters: [] },
        { categoryId: cat(2), familyId: family(2), filters: [] },
      ];
      const answer = await tree.execute(admin, {});
      expect(rowsOf(answer)).toEqual([
        ['c1', family(1), 'pantry-basics', cat(1), false],
        ['c2', family(2), `rice-${code.toLowerCase()}`, cat(2), false],
        ['c3', family(2), `rice-${code.toLowerCase()}`, cat(2), true],
        ['c4', null, null, null, false],
      ]);
    });

    it('reads no feature set when no category holds one, and gives a null code for an unread set', async () => {
      links = [{ categoryId: cat(2), familyId: null, filters: ['colour'] }];
      const none = await tree.execute(admin, {});
      expect(none.ok && none.value.categories.every((c) => c.featureSetId === null)).toBe(true);
      expect(reads.map((r) => r.port)).toEqual(['links']);
      links = [{ categoryId: cat(3), familyId: family(9), filters: [] }];
      const unread = await tree.execute(admin, {});
      expect(unread.ok && unread.value.categories[2]).toMatchObject({
        featureSetId: family(9),
        featureSetCode: null,
        inherited: false,
      });
    });

    it("lets a link that holds no feature set and no filters inherit the parent's", async () => {
      links = [
        { categoryId: cat(1), familyId: family(1), filters: [] },
        { categoryId: cat(2), familyId: null, filters: [] },
      ];
      const answer = await tree.execute(admin, {});
      expect(answer.ok && answer.value.categories[1]).toMatchObject({
        slug: 'c2',
        featureSetId: family(1),
        featureSetFromCategoryId: cat(1),
        inherited: true,
      });
    });

    it('keeps only the rows whose effective set is the one asked for', async () => {
      const a = await tree.execute(admin, { featureSetId: family(1) });
      expect(rowsOf(a)).toEqual([
        ['c1', family(1), 'pantry-basics', cat(1), false],
        ['c2', family(1), 'pantry-basics', cat(1), true],
      ]);
      const unknown = await tree.execute(admin, { featureSetId: family(7) });
      expect(unknown.ok && unknown.value.categories).toEqual([]);
      // The rest of the answer is the whole tree's.
      expect(unknown.ok && unknown.value.treeVersion).toBe(7);
    });

    it('refuses a malformed feature set id and any other query key', async () => {
      for (const bad of ['nope', ['a', 'b'], '']) {
        const answer = await tree.execute(admin, { featureSetId: bad });
        expect(!answer.ok && answer.error).toEqual({
          code: 'validation.failed',
          fields: [{ path: 'featureSetId', code: 'format' }],
        });
      }
      const other = await tree.execute(admin, { status: 'active' } as never);
      expect(!other.ok && other.error).toEqual({
        code: 'validation.failed',
        fields: [{ path: 'status', code: 'unknown' }],
      });
    });

    it('fails closed when the links cannot all be read', async () => {
      links = Array.from({ length: CATEGORY_LINKS_LOAD_MAX + 1 }, () => ({
        categoryId: cat(1),
        familyId: family(1),
        filters: [],
      }));
      const answer = await tree.execute(admin, {});
      expect(!answer.ok && answer.error).toEqual({ code: 'catalog.categories-unavailable' });
    });
  });
});
