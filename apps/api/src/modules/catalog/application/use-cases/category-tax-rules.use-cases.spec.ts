import type { AuditEntry, CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { Temporal } from '@mondapac/shared-kernel';
import {
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  MemoryCategoryEditStore,
  MemoryTreeVersion,
} from '../../../../../test/support/catalog-category-editor-fakes';
import {
  MemoryCategoryTaxRuleStore,
  MemoryStepUp,
  PROOF_AT,
  PROOF_SESSION,
} from '../../../../../test/support/catalog-category-tax-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  CATALOG_CATEGORY_TAX_MANAGE,
  CATALOG_CATEGORY_TREE_RESTRUCTURE,
  CATALOG_CATEGORY_TREE_VIEW,
} from '../../contracts/permissions';
import type { EditableCategory } from '../../domain/category-edit';
import { ConfigCatalogMarketPolicy } from '../../infrastructure/config-catalog-market-policy';
import { CategoryMoveTaxDraft } from './category-move-tax-draft.use-case';
import { CategoryTaxReadiness } from './category-tax-readiness.use-case';
import { CategoryTaxRuleDraft } from './category-tax-rule-draft.use-case';
import { CategoryTaxRuleHistory } from './category-tax-rule-history.use-case';
import { CategoryTaxRuleRead } from './category-tax-rule-read.use-case';
import { FakeTaxControls } from '../../../../../test/support/tax-controls-fakes';
import { CategoryTaxRuleSet } from './category-tax-rule-set.use-case';

// The category tax rule use cases in memory (tax section PR 1.3; ADR-0073 decisions 8 and 10.1), on
// both Market fixtures: keys, population and acting-as; the draft and what it says it will change;
// the two-step code bound to that draft and tree version; versions, history and the audit row. The
// SQL is in test/db/catalog-category-tax-rules.db-spec.ts; the move is in
// category-restructure.use-cases.spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const policy = new ConfigCatalogMarketPolicy(markets);
const T0 = Temporal.Instant.from('2026-12-26T00:05:00Z');
const ADMIN = '01990000-0000-7000-8000-0000000000a1';
const OTHER = '01990000-0000-7000-8000-0000000000a9';
const REASON = 'The guide lists bread as free';
const cat = (n: number): Id<'Category'> =>
  `01990000-0000-7000-8000-000000000e${n.toString().padStart(2, '0')}` as Id<'Category'>;

describe.each(['AU', 'ZZ'] as const)('category tax rule use cases in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const codes = policy.taxCategoryCodes(market);
  const [FIRST, SECOND] = codes as [string, string];
  const context = (
    accountId = ADMIN,
    population: 'admin' | 'seller' = 'admin',
    target = market,
  ): CallContext =>
    testCallContext(
      target,
      testAuthenticatedActor(target, {
        population,
        accountId: accountId as never,
        sessionId: '01990000-0000-7000-8000-0000000000a2' as never,
        sellerId:
          population === 'seller' ? ('01990000-0000-7000-8000-0000000000a3' as never) : null,
      }),
    );
  const actingAs = (): CallContext => {
    const base = context();
    return { ...base, actor: { ...base.actor, actingAs: { adminAccountId: ADMIN } } as never };
  };

  let store: MemoryCategoryEditStore;
  let tree: MemoryTreeVersion;
  let taxRules: MemoryCategoryTaxRuleStore;
  let stepUp: MemoryStepUp;
  let audits: AuditEntry[];
  let allowed: readonly string[];
  let now: Temporal.Instant;
  let ids: SequenceIdGenerator;

  const check: AuthorisationCheck = {
    check: (_c, declaration) =>
      Promise.resolve(
        declaration.rule.kind === 'permissions' &&
          declaration.rule.allOf.every((key) => allowed.includes(key))
          ? { allowed: true }
          : { allowed: false, denial: { code: 'access.denied' } },
      ),
  };
  const unitOfWork = {
    run: async <T, E>(_m: MarketContext, work: () => Promise<Result<T, E>>) => {
      const undo = taxRules.snapshot();
      const version = tree.version;
      const entries = audits.length;
      const rollback = () => {
        undo();
        tree.version = version;
        audits.length = entries;
      };
      try {
        const result = await work();
        if (!result.ok) rollback();
        return result;
      } catch (error) {
        rollback();
        throw error;
      }
    },
  } as unknown as UnitOfWork;

  let taxControls: FakeTaxControls;
  const build = () => {
    const gate = createUseCaseGate(markets, check);
    const clock = { now: () => now };
    const deps = {
      unitOfWork,
      store,
      categories: tree,
      adminCategoryReader: { treeVersion: () => Promise.resolve(tree.version) },
      taxRules,
      policy,
      clock,
      ids,
      stepUp,
      secondAdmin: taxControls,
      audit: {
        record: (_c: CallContext, entry: AuditEntry) => {
          audits.push(entry);
          return Promise.resolve();
        },
      },
      actors: {
        labelsOf: () =>
          Promise.resolve(new Map([[ADMIN, { kind: 'member' as const, displayName: 'Sam' }]])),
      },
    };
    return {
      read: new CategoryTaxRuleRead(gate, deps),
      draft: new CategoryTaxRuleDraft(gate, deps),
      set: new CategoryTaxRuleSet(gate, deps),
      history: new CategoryTaxRuleHistory(gate, deps),
      draftMove: new CategoryMoveTaxDraft(gate, deps),
      readiness: new CategoryTaxReadiness(gate, deps),
    };
  };
  const put = (n: number, parent: number | null, status: EditableCategory['status'] = 'active') =>
    store.put({
      id: cat(n),
      parentId: parent === null ? null : cat(parent),
      slug: `c${n}`,
      status,
      hiddenById: null,
      position: n,
      version: 1,
      revisionNo: 1,
      createdByKind: 'admin',
      showInMenu: true,
      imageId: null,
      seo: { title: null, description: null, noindex: false },
      texts: [{ locale: 'en', name: `Category ${n}`, shortDescription: null, keywords: [] }],
    });
  const input = (n: number, extra: Record<string, unknown> = {}) => ({
    categoryId: cat(n),
    treeVersion: tree.version,
    choice: 'tax-category',
    taxCategoryCode: SECOND,
    reason: REASON,
    ...extra,
  });
  /** Drafts, gives the code for the draft's subject and sets the rule. */
  const setRule = async (n: number, extra: Record<string, unknown> = {}) => {
    const { draft, set } = build();
    const drafted = await draft.execute(context(), input(n, extra));
    if (!drafted.ok) throw new Error(drafted.error.code);
    stepUp.proofs.add(drafted.value.subject);
    const done = await set.execute(context(), {
      categoryId: cat(n),
      draftId: drafted.value.draftId,
    });
    if (!done.ok) throw new Error(done.error.code);
    return done.value;
  };

  beforeEach(() => {
    store = new MemoryCategoryEditStore();
    tree = new MemoryTreeVersion();
    taxRules = new MemoryCategoryTaxRuleStore(market.marketId);
    stepUp = new MemoryStepUp();
    taxControls = new FakeTaxControls();
    audits = [];
    allowed = [
      CATALOG_CATEGORY_TAX_MANAGE.key,
      CATALOG_CATEGORY_TREE_RESTRUCTURE.key,
      CATALOG_CATEGORY_TREE_VIEW.key,
    ];
    now = T0;
    ids = new SequenceIdGenerator({ now: () => now });
    // 1 > 2 > 3; 1 > 4 (hidden); 5 a department; 6 archived.
    put(1, null);
    put(2, 1);
    put(3, 2);
    put(4, 1, 'hidden');
    put(5, null);
    put(6, 1, 'archived');
  });

  it('declares the keys', () => {
    const keys = (useCase: { access: { rule: unknown } }) => useCase.access.rule;
    const view = { kind: 'permissions', allOf: [CATALOG_CATEGORY_TREE_VIEW.key] };
    const manage = { kind: 'permissions', allOf: [CATALOG_CATEGORY_TAX_MANAGE.key] };
    expect(keys(CategoryTaxRuleRead)).toEqual(view);
    expect(keys(CategoryTaxRuleHistory)).toEqual(view);
    expect(keys(CategoryTaxRuleDraft)).toEqual(manage);
    expect(keys(CategoryTaxRuleSet)).toEqual(manage);
    expect(keys(CategoryMoveTaxDraft)).toEqual({
      kind: 'permissions',
      allOf: [CATALOG_CATEGORY_TREE_RESTRUCTURE.key, CATALOG_CATEGORY_TAX_MANAGE.key],
    });
    expect(CATALOG_CATEGORY_TAX_MANAGE.protected).toBe(true);
  });

  it('refuses without the key, for a seller and in an acting-as session', async () => {
    const { draft, set, read, draftMove } = build();
    const denied = { ok: false, error: { code: 'access.denied' } };
    const move = { categoryId: cat(2), treeVersion: 1, parentId: cat(5) };
    const apply = { categoryId: cat(1), draftId: cat(9) };
    for (const caller of [context(ADMIN, 'seller'), actingAs()]) {
      expect(await draft.execute(caller, input(1))).toEqual(denied);
      expect(await set.execute(caller, apply)).toEqual(denied);
      expect(await draftMove.execute(caller, move)).toEqual(denied);
    }
    expect(await read.execute(context(ADMIN, 'seller'), { categoryId: cat(1) })).toEqual(denied);
    allowed = [CATALOG_CATEGORY_TREE_VIEW.key, CATALOG_CATEGORY_TREE_RESTRUCTURE.key];
    expect(await draft.execute(context(), input(1))).toMatchObject({ ok: false });
    expect(await set.execute(context(), apply)).toMatchObject({ ok: false });
    expect(await draftMove.execute(context(), move)).toMatchObject({ ok: false });
    expect(taxRules.drafts.size).toBe(0);
  });

  it('reads a category nobody set: not set, the seller must choose, no version', async () => {
    taxRules.products.set(cat(3), { [FIRST]: 2 });
    const { read } = build();
    expect(await read.execute(context(), { categoryId: cat(2) })).toEqual({
      ok: true,
      value: {
        categoryId: cat(2),
        treeVersion: 1,
        offered: policy.taxCategories(market),
        own: { choice: 'parent', taxCategoryCode: null, version: 0 },
        parent: { taxCategoryCode: null, sourceCategoryId: null },
        effective: { taxCategoryCode: null, sourceCategoryId: null },
        followers: 1,
        products: [{ taxCategoryCode: FIRST, products: 2 }],
      },
    });
    expect(await read.execute(context(), { categoryId: cat(1) })).toMatchObject({
      value: { parent: null, followers: 3 },
    });
    expect(await read.execute(context(), { categoryId: cat(99) })).toEqual({
      ok: false,
      error: { code: 'category.not-found' },
    });
  });

  it('stores a draft and says what it will change, writing no rule', async () => {
    taxRules.put(cat(3), FIRST);
    taxRules.products.set(cat(1), { [FIRST]: 4, [SECOND]: 1 });
    taxRules.products.set(cat(3), { [FIRST]: 9 });
    const { draft } = build();
    const drafted = await draft.execute(context(), input(1));
    if (!drafted.ok) throw new Error(drafted.error.code);
    expect(drafted.value).toMatchObject({
      subject: `${drafted.value.draftId}:1`,
      expiresAt: '2026-12-26T00:35:00Z',
      categoriesChanged: 3,
      // 3 keeps its own rule, so its nine products are not counted.
      productsDiffer: 4,
      changes: [
        { categoryId: cat(1), from: null, to: SECOND },
        { categoryId: cat(2), from: null, to: SECOND },
        { categoryId: cat(4), from: null, to: SECOND },
      ],
    });
    expect(taxRules.rules.size).toBe(1);
    expect(tree.version).toBe(1);
    expect(audits).toEqual([]);
    // A second choice for the category replaces the first draft.
    await draft.execute(context(), input(1, { taxCategoryCode: FIRST }));
    expect(taxRules.drafts.size).toBe(1);
  });

  it.each([
    [{ choice: 'other' }, 'choice', 'value'],
    [{ taxCategoryCode: 'not-listed' }, 'taxCategoryCode', 'value'],
    [{ choice: 'seller-chooses' }, 'taxCategoryCode', 'not-expected'],
    [{ choice: 'parent', taxCategoryCode: null }, 'choice', 'no-parent'],
    [{ reason: 'short' }, 'reason', 'length'],
  ])('refuses the draft %j', async (extra, path, reason) => {
    const { draft } = build();
    expect(await draft.execute(context(), input(1, extra))).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path, code: reason }] },
    });
  });

  it('refuses a draft of a stale tree, an archived category and a choice already held', async () => {
    const { draft } = build();
    const refused = async (n: number, extra: Record<string, unknown>) => {
      const result = await draft.execute(context(), input(n, extra));
      return result.ok ? 'ok' : result.error.code;
    };
    expect(await refused(1, { treeVersion: 7 })).toBe('conflict.stale');
    expect(await refused(6, {})).toBe('category.not-editable');
    const parent = { choice: 'parent', taxCategoryCode: null };
    expect(await refused(2, parent)).toBe('category.tax-rule-unchanged');
    // "Seller must choose" on a category nobody set is a choice of its own.
    expect(await refused(1, { choice: 'seller-chooses', taxCategoryCode: null })).toBe('ok');
  });

  it('sets the rule with the code of the draft: version, history, audit, tree version', async () => {
    const set = await setRule(1);
    expect(set).toMatchObject({
      treeVersion: 2,
      own: { choice: 'tax-category', taxCategoryCode: SECOND, version: 1 },
      effective: { taxCategoryCode: SECOND, sourceCategoryId: cat(1) },
    });
    expect(stepUp.asked).toEqual([
      { actionKey: 'catalog.category-tax.change', subject: expect.stringMatching(/:1$/) as string },
    ]);
    expect(taxRules.drafts.size).toBe(0);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      action: 'catalog.platform-category.tax-rule-changed',
      targetId: cat(1),
      before: { choice: 'parent', version: 0 },
      after: {
        choice: 'tax-category',
        version: 1,
        categoriesChanged: 4,
        reasonGiven: true,
        treeVersion: 1,
        stepUpSessionId: PROOF_SESSION,
        stepUpVerifiedAt: PROOF_AT,
      },
    });
    expect(JSON.stringify(audits[0])).not.toContain(REASON);
    // Following the parent again keeps the row, so the version only goes up.
    await setRule(2);
    const back = await setRule(2, { choice: 'parent', taxCategoryCode: null });
    expect(back.own).toEqual({ choice: 'parent', taxCategoryCode: null, version: 2 });
    expect(back.effective.sourceCategoryId).toBe(cat(1));

    const { history } = build();
    expect(await history.execute(context(), { categoryId: cat(2), limit: 1 })).toEqual({
      ok: true,
      value: {
        items: [
          {
            version: 2,
            choice: 'parent',
            taxCategoryCode: null,
            reason: REASON,
            at: T0.toString(),
            by: { kind: 'member', displayName: 'Sam' },
          },
        ],
        next: 2,
      },
    });
    expect(await history.execute(context(), { categoryId: cat(2), after: 2 })).toMatchObject({
      value: { items: [{ version: 1, taxCategoryCode: SECOND }], next: null },
    });
  });

  it('changes nothing without a code for exactly this draft, and keeps the draft for a retry', async () => {
    const { draft, set } = build();
    const first = await draft.execute(context(), input(1));
    const second = await draft.execute(context(), input(5));
    if (!first.ok || !second.ok) throw new Error('no draft');
    stepUp.proofs.add(second.value.subject);
    const apply = { categoryId: cat(1), draftId: first.value.draftId };
    expect(await set.execute(context(), apply)).toEqual({
      ok: false,
      error: { code: 'second-factor.required', actionKey: 'catalog.category-tax.change' },
    });
    expect(taxRules.rules.size).toBe(0);
    expect(tree.version).toBe(1);
    expect(audits).toEqual([]);
    stepUp.proofs.add(first.value.subject);
    expect(await set.execute(context(), apply)).toMatchObject({ ok: true });
  });

  it('drafts and sets nothing while a second admin is required', async () => {
    const { draft, draftMove, set } = build();
    const drafted = await draft.execute(context(), input(1));
    if (!drafted.ok) throw new Error(drafted.error.code);
    stepUp.proofs.add(drafted.value.subject);
    taxControls.require();
    const refusedStep = { ok: false, error: { code: 'tax.second-admin-no-step' } };
    const { draftId } = drafted.value;
    expect(await set.execute(context(), { categoryId: cat(1), draftId })).toEqual(refusedStep);
    expect(await draft.execute(context(), input(1))).toEqual(refusedStep);
    const move = { categoryId: cat(2), treeVersion: 1, parentId: null };
    expect(await draftMove.execute(context(), move)).toEqual(refusedStep);
    expect(taxRules.rules.size).toBe(0);
    expect(stepUp.asked).toEqual([]);
  });

  it('counts the live categories with no rule of their own or above them', async () => {
    const counted = async () => {
      const answer = await build().readiness.execute(context(), {});
      if (!answer.ok) throw new Error(answer.error.code);
      return answer.value;
    };
    const { categories, withoutRule } = await counted();
    expect(withoutRule).toBe(categories);
    // The subtree of 1 is covered, also by "the seller must choose".
    taxRules.put(cat(1), null);
    const after = await counted();
    expect(after.categories).toBe(categories);
    expect(after.withoutRule).toBeLessThan(categories);
    expect(after.withoutRule).toBeGreaterThan(0);
  });

  it('refuses a draft that is too old, used, of another admin, category or Market', async () => {
    const { draft, set, draftMove } = build();
    const drafted = await draft.execute(context(), input(1));
    if (!drafted.ok) throw new Error('no draft');
    stepUp.proofs.add(drafted.value.subject);
    const apply = { categoryId: cat(1), draftId: drafted.value.draftId };
    const gone = { ok: false, error: { code: 'category.tax-draft-not-found' } };
    expect(await set.execute(context(OTHER), apply)).toEqual(gone);
    expect(await set.execute(context(), { ...apply, categoryId: cat(5) })).toEqual(gone);
    const elsewhere = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
    expect(await set.execute(context(ADMIN, 'admin', elsewhere), apply)).toEqual(gone);
    now = T0.add({ minutes: 31 });
    expect(await set.execute(context(), apply)).toEqual(gone);
    now = T0;
    expect(await set.execute(context(), apply)).toMatchObject({ ok: true });
    expect(await set.execute(context(), apply)).toEqual(gone);
    // A draft of a move never sets a rule.
    const move = { categoryId: cat(2), treeVersion: 2, parentId: cat(5) };
    const moved = await draftMove.execute(context(), move);
    if (!moved.ok) throw new Error(moved.error.code);
    expect(
      await set.execute(context(), { categoryId: cat(2), draftId: moved.value.draftId }),
    ).toEqual(gone);
  });

  it('refuses a draft made before another change of the tree or of a rule', async () => {
    const { draft, set } = build();
    const drafted = await draft.execute(context(), input(1));
    if (!drafted.ok) throw new Error('no draft');
    stepUp.proofs.add(drafted.value.subject);
    await setRule(5);
    expect(
      await set.execute(context(), { categoryId: cat(1), draftId: drafted.value.draftId }),
    ).toEqual({ ok: false, error: { code: 'conflict.stale' } });
    expect(taxRules.rules.has(cat(1))).toBe(false);
  });

  it('drafts a move only when it changes inherited tax, and says what', async () => {
    taxRules.put(cat(1), FIRST);
    taxRules.products.set(cat(3), { [FIRST]: 3 });
    const { draftMove } = build();
    const move = (parentId: string | null) =>
      draftMove.execute(context(), { categoryId: cat(2), treeVersion: 1, parentId });
    expect(await move(cat(5))).toMatchObject({
      ok: true,
      value: {
        categoriesChanged: 2,
        productsDiffer: 0,
        changes: [
          { categoryId: cat(2), from: FIRST, to: null },
          { categoryId: cat(3), from: FIRST, to: null },
        ],
      },
    });
    taxRules.put(cat(5), SECOND);
    expect(await move(cat(5))).toMatchObject({ value: { productsDiffer: 3 } });
    taxRules.put(cat(5), FIRST);
    expect(await move(cat(5))).toEqual({
      ok: false,
      error: { code: 'category.tax-draft-not-needed' },
    });
    expect(await move(cat(3))).toEqual({ ok: false, error: { code: 'category.cycle' } });
  });
});
