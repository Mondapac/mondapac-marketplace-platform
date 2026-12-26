import { ok, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import { testAuthenticatedActor, testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { CategoryTaxDraft } from '../../src/modules/catalog/application/ports/category-tax-rule.store';
import { CategoryTaxRuleDraft } from '../../src/modules/catalog/application/use-cases/category-tax-rule-draft.use-case';
import { CategoryTaxRuleSet } from '../../src/modules/catalog/application/use-cases/category-tax-rule-set.use-case';
import type { TaxRuleValue } from '../../src/modules/catalog/domain/category-tax-rule';
import { ConfigCatalogMarketPolicy } from '../../src/modules/catalog/infrastructure/config-catalog-market-policy';
import { PrismaCategoryEditStore } from '../../src/modules/catalog/infrastructure/prisma-category-edit.store';
import { PrismaCategoryTaxRuleStore } from '../../src/modules/catalog/infrastructure/prisma-category-tax-rule.store';
import { PrismaPlatformCategoryRepository } from '../../src/modules/catalog/infrastructure/prisma-platform-category.repository';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { StaleAggregateError } from '../../src/platform/unit-of-work/errors';
import { MemoryStepUp } from '../support/catalog-category-tax-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { FakeTaxControls } from '../support/tax-controls-fakes';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The category tax rule store on PostgreSQL, for both Market fixtures (tax section PR 1.3, migration
// catalog_category_tax_rules): versions and their insert-only history, the product counts by primary
// category, drafts, the CHECKs, the grants, the Market boundary, and two admins changing rules at
// the same time through the use cases.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const policy = new ConfigCatalogMarketPolicy(markets);
const T0 = Temporal.Instant.from('2026-12-26T00:00:00Z');
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));
const ADMIN = uuid7() as Id<'Account'>;
const REASON = 'The guide lists bread as free';
const HASH = `sha256:${'d'.repeat(64)}`;

describe.each(TEST_MARKETS)('catalog category tax rules in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const [FIRST, SECOND] = policy.taxCategoryCodes(market) as [string, string];
  const value = (taxCategoryCode: string): TaxRuleValue => ({
    choice: 'tax-category',
    taxCategoryCode,
  });
  let db: Persistence;
  let owner: Client;
  let app: Client;
  let edits: PrismaCategoryEditStore;
  let categories: PrismaPlatformCategoryRepository;
  let store: PrismaCategoryTaxRuleStore;

  beforeAll(async () => {
    db = createPersistence();
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
    app = new Client({ connectionString: testDatabaseUrl() });
    await app.connect();
    edits = new PrismaCategoryEditStore(db.service);
    categories = new PrismaPlatformCategoryRepository(db.service);
    store = new PrismaCategoryTaxRuleStore(db.service);
  });
  afterAll(async () => {
    await app.end();
    await owner.end();
    await db.close();
  });

  const write = async <T>(target: typeof market, work: () => Promise<T>) => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const read = async <T>(target: typeof market, work: () => Promise<T>) => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()), {
      readOnly: true,
    });
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  async function addCategory(parentId: Id<'Category'> | null = null): Promise<Id<'Category'>> {
    const id = uuid7() as Id<'Category'>;
    await write(market, () =>
      edits.insert(market, {
        id,
        revisionId: uuid7() as Id<'CategoryRevision'>,
        parentId,
        slug: `tax-${uuid7().slice(-12)}`,
        texts: [
          { locale: 'en', name: `Tax ${id.slice(-8)}`, shortDescription: null, keywords: [] },
        ],
        seo: { title: null, description: null, noindex: false },
        showInMenu: true,
        authorAccountId: ADMIN,
        now: T0,
      }),
    );
    return id;
  }
  const save = (categoryId: Id<'Category'>, rule: TaxRuleValue, expectedVersion: number) =>
    write(market, () =>
      store.save(market, {
        categoryId,
        value: rule,
        expectedVersion,
        reason: REASON,
        accountId: ADMIN,
        now: T0,
      }),
    );
  const insert = (table: string, row: Record<string, unknown>) => {
    const full = { market_id: market.marketId, tenant_id: market.tenantId, ...row };
    const columns = Object.keys(full);
    return owner.query(
      `INSERT INTO catalog.${table} (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
      Object.values(full),
    );
  };

  async function addProduct(
    taxCategoryCode: string,
    links: readonly { readonly id: string; readonly primary: boolean }[],
    published = true,
  ): Promise<void> {
    const familyId = uuid7();
    const familyRevisionId = uuid7();
    const productId = uuid7();
    const revisionId = uuid7();
    const created = { created_at: T0.toString() };
    await insert('attribute_families', {
      id: familyId,
      code: `f-${uuid7().slice(-10)}`,
      status: 'active',
      created_by_kind: 'seed',
      version: 1,
      ...created,
    });
    await insert('attribute_family_revisions', {
      id: familyRevisionId,
      family_id: familyId,
      revision_no: 1,
      groups: '[]',
      author_kind: 'seed',
      ...created,
    });
    await insert('products', {
      id: productId,
      scope: 'PLATFORM',
      type_code: 'simple',
      variant_model: 'single',
      family_code: 'default',
      product_code: `T${uuid7().replaceAll('-', '').slice(-12).toUpperCase()}`,
      status: 'draft',
      own_brand: false,
      last_changed_at: T0.toString(),
      version: 1,
      ...created,
    });
    await insert('product_revisions', {
      id: revisionId,
      product_id: productId,
      revision_no: 1,
      revision_kind: 'submission',
      type_code: 'simple',
      family_revision_id: familyRevisionId,
      definition_revision_ids: [],
      tax_category_code: taxCategoryCode,
      attribute_values: '{}',
      sensitive: false,
      sensitive_reasons: [],
      content_schema_version: 1,
      content_hash: HASH,
      author_kind: 'admin',
      author_account_id: uuid7(),
      submitted_at: T0.toString(),
    });
    for (const [position, link] of links.entries()) {
      await insert('product_revision_categories', {
        revision_id: revisionId,
        category_id: link.id,
        position,
        is_primary: link.primary,
      });
    }
    if (!published) return;
    await owner.query(
      `UPDATE catalog.products SET status = 'published', published_revision_id = $3
       WHERE market_id = $1 AND id = $2`,
      [market.marketId, productId, revisionId],
    );
  }

  it('keeps every version of a rule, newest first, and refuses a stale one', async () => {
    const id = await addCategory();
    await save(id, value(FIRST), 0);
    await save(id, { choice: 'seller-chooses', taxCategoryCode: null }, 1);
    await save(id, { choice: 'parent', taxCategoryCode: null }, 2);
    await expect(save(id, value(SECOND), 2)).rejects.toBeInstanceOf(StaleAggregateError);
    await expect(save(id, value(SECOND), 0)).rejects.toBeInstanceOf(StaleAggregateError);
    const rules = await read(market, () => store.all(market));
    expect(rules.find((rule) => rule.categoryId === id)).toEqual({
      categoryId: id,
      choice: 'parent',
      taxCategoryCode: null,
      version: 3,
    });
    const newest = await read(market, () => store.revisions(market, id, null, 2));
    expect(newest.map((revision) => revision.version)).toEqual([3, 2]);
    const oldest = await read(market, () => store.revisions(market, id, 2, 5));
    expect(oldest).toHaveLength(1);
    expect(oldest[0]).toMatchObject({
      version: 1,
      choice: 'tax-category',
      taxCategoryCode: FIRST,
      reason: REASON,
      authorAccountId: ADMIN,
    });
    expect(oldest[0]!.createdAt.toString()).toBe(T0.toString());
  });

  it('holds rules, history and drafts under their own Market', async () => {
    const id = await addCategory();
    await save(id, value(FIRST), 0);
    const draft = draftOf(id);
    await write(market, () => store.addDraft(market, draft, T0));
    expect((await read(other, () => store.all(other))).some((r) => r.categoryId === id)).toBe(
      false,
    );
    expect(await read(other, () => store.revisions(other, id, null, 5))).toEqual([]);
    expect(await read(other, () => store.draft(other, draft.id, ADMIN))).toBeNull();
    await write(other, () => store.deleteDraft(other, draft.id));
    expect(await read(market, () => store.draft(market, draft.id, ADMIN))).toEqual(draft);
    // The foreign key names the Market too.
    await expect(
      write(other, () =>
        store.save(other, {
          categoryId: id,
          value: { choice: 'seller-chooses', taxCategoryCode: null },
          expectedVersion: 0,
          reason: REASON,
          accountId: ADMIN,
          now: T0,
        }),
      ),
    ).rejects.toThrow();
  });

  it('counts published products by their primary category only', async () => {
    const [a, b] = [await addCategory(), await addCategory()];
    await addProduct(FIRST, [{ id: a, primary: true }]);
    await addProduct(FIRST, [
      { id: a, primary: true },
      { id: b, primary: false },
    ]);
    await addProduct(SECOND, [
      { id: b, primary: true },
      { id: a, primary: false },
    ]);
    await addProduct(SECOND, [{ id: a, primary: true }], false);
    const count = (...ids: Id<'Category'>[]) =>
      read(market, () => store.productsByTaxCategory(market, ids));
    expect(await count(a)).toEqual([{ taxCategoryCode: FIRST, products: 2 }]);
    expect(await count(b)).toEqual([{ taxCategoryCode: SECOND, products: 1 }]);
    expect([...(await count(a, b))].sort((x, y) => y.products - x.products)).toEqual([
      { taxCategoryCode: FIRST, products: 2 },
      { taxCategoryCode: SECOND, products: 1 },
    ]);
    expect(await count()).toEqual([]);
    expect(await read(other, () => store.productsByTaxCategory(other, [a, b]))).toEqual([]);
  });

  function draftOf(
    categoryId: Id<'Category'>,
    extra: Partial<Extract<CategoryTaxDraft, { kind: 'rule' }>> = {},
  ): CategoryTaxDraft {
    return {
      id: uuid7() as Id<'CategoryTaxDraft'>,
      kind: 'rule',
      categoryId,
      value: value(SECOND),
      reason: REASON,
      treeVersion: 4,
      accountId: ADMIN,
      createdAt: T0,
      ...extra,
    };
  }

  it('keeps one draft per admin, category and kind, and drops the expired ones', async () => {
    const [a, b] = [await addCategory(), await addCategory()];
    const add = (draft: CategoryTaxDraft, expired = T0) =>
      write(market, () => store.addDraft(market, draft, expired));
    const get = (draft: CategoryTaxDraft, accountId = draft.accountId) =>
      read(market, () => store.draft(market, draft.id, accountId));
    const first = draftOf(a);
    const move: CategoryTaxDraft = {
      id: uuid7() as Id<'CategoryTaxDraft'>,
      kind: 'move',
      categoryId: a,
      parentId: b,
      treeVersion: 4,
      accountId: ADMIN,
      createdAt: T0,
    };
    const old = draftOf(b, {
      accountId: uuid7() as Id<'Account'>,
      createdAt: T0.subtract({ minutes: 31 }),
    });
    await add(old, T0.subtract({ hours: 1 }));
    await add(first);
    await add(move);
    expect(await get(old)).toBeNull();
    expect(await get(first)).toEqual(first);
    expect(await get(move)).toEqual(move);
    expect(await get(first, uuid7() as Id<'Account'>)).toBeNull();
    const second = draftOf(a, { value: { choice: 'seller-chooses', taxCategoryCode: null } });
    await add(second);
    expect(await get(first)).toBeNull();
    expect(await get(second)).toEqual(second);
    expect(await get(move)).toEqual(move);
    await write(market, () => store.deleteDraft(market, second.id));
    expect(await get(second)).toBeNull();
  });

  it('refuses a rule, a version or a draft of a wrong shape in the database', async () => {
    const id = await addCategory();
    const at = T0.toString();
    const who = { created_by: ADMIN, created_at: at, updated_by: ADMIN, updated_at: at };
    const rule = (row: object) =>
      insert('category_tax_rules', { category_id: id, version: 1, ...who, ...row });
    await expect(rule({ choice: 'other' })).rejects.toThrow(/choice_check/);
    await expect(rule({ choice: 'tax-category' })).rejects.toThrow(/code_with_choice_check/);
    await expect(rule({ choice: 'parent', tax_category_code: FIRST })).rejects.toThrow(
      /code_with_choice_check/,
    );
    await expect(rule({ choice: 'tax-category', tax_category_code: 'GST' })).rejects.toThrow(
      /tax_category_check/,
    );
    await expect(rule({ choice: 'parent', version: 0 })).rejects.toThrow(/version_check/);
    await rule({ choice: 'parent' });
    await expect(
      insert('category_tax_rule_revisions', {
        category_id: id,
        version: 1,
        choice: 'parent',
        reason: 'too short',
        author_account_id: ADMIN,
        created_at: at,
      }),
    ).rejects.toThrow(/reason_check/);
    const draft = (row: object) =>
      insert('category_tax_drafts', {
        id: uuid7(),
        category_id: id,
        tree_version: 1,
        account_id: ADMIN,
        created_at: at,
        ...row,
      });
    await expect(draft({ kind: 'rule', choice: 'parent' })).rejects.toThrow(/kind_check/);
    await expect(draft({ kind: 'move', reason: REASON })).rejects.toThrow(/kind_check/);
    await expect(
      draft({ kind: 'rule', choice: 'parent', reason: REASON, parent_id: id }),
    ).rejects.toThrow(/kind_check/);
    await expect(draft({ kind: 'move', tree_version: 0 })).rejects.toThrow(/tree_version_check/);
  });

  it('lets the app role neither rewrite the history nor delete a rule nor change a draft', async () => {
    for (const sql of [
      `UPDATE catalog.category_tax_rule_revisions SET reason = reason`,
      `DELETE FROM catalog.category_tax_rule_revisions`,
      `DELETE FROM catalog.category_tax_rules`,
      `UPDATE catalog.category_tax_rules SET created_by = updated_by`,
      `UPDATE catalog.category_tax_drafts SET tree_version = tree_version`,
    ]) {
      await expect(app.query(sql)).rejects.toThrow(/permission denied/);
    }
  });

  it('keeps the history insert-only for the owner of the tables too', async () => {
    const id = await addCategory();
    await save(id, value(FIRST), 0);
    for (const sql of [
      `UPDATE catalog.category_tax_rule_revisions SET reason = reason`,
      `DELETE FROM catalog.category_tax_rule_revisions`,
      `TRUNCATE catalog.category_tax_rule_revisions`,
    ]) {
      await expect(owner.query(sql)).rejects.toThrow(/append-only/);
    }
  });

  it('applies one of two drafts made on the same tree, and nothing without its code', async () => {
    const [a, b] = [await addCategory(), await addCategory()];
    const audits: AuditEntry[] = [];
    const stepUp = new MemoryStepUp();
    const deps = {
      unitOfWork: db.unitOfWork,
      store: edits,
      categories,
      taxRules: store,
      policy,
      stepUp,
      secondAdmin: new FakeTaxControls(),
      clock: { now: () => T0 },
      ids: { next: <B extends string>() => uuid7() as Id<B> },
      audit: {
        record: (_c: CallContext, entry: AuditEntry) => {
          audits.push(entry);
          return Promise.resolve();
        },
      },
    };
    const gate = createUseCaseGate(markets, {
      check: () => Promise.resolve({ allowed: true }),
    });
    const draftRule = new CategoryTaxRuleDraft(gate, deps);
    const setRule = new CategoryTaxRuleSet(gate, deps);
    const contextOf = (accountId: string) =>
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'admin',
          accountId: accountId as never,
          sessionId: uuid7() as never,
          sellerId: null,
        }),
      );
    const treeVersion = (await write(market, () => categories.treeVersion(market))).version;
    const prepare = async (accountId: string, categoryId: Id<'Category'>) => {
      const context = contextOf(accountId);
      const drafted = await draftRule.execute(context, {
        categoryId,
        treeVersion,
        choice: 'tax-category',
        taxCategoryCode: SECOND,
        reason: REASON,
      });
      if (!drafted.ok) throw new Error(drafted.error.code);
      return { context, categoryId, ...drafted.value };
    };
    const first = await prepare(ADMIN, a);
    const second = await prepare(uuid7(), b);
    const apply = ({ context, categoryId, draftId }: typeof first) =>
      setRule.execute(context, { categoryId, draftId });

    expect(await apply(first)).toMatchObject({ error: { code: 'second-factor.required' } });
    // The refused unit wrote nothing and kept the draft.
    const rules = () => read(market, () => store.all(market));
    expect((await rules()).some((rule) => rule.categoryId === a)).toBe(false);
    expect(audits).toEqual([]);

    stepUp.proofs.add(first.subject);
    stepUp.proofs.add(second.subject);
    const done = await Promise.all([apply(first), apply(second)]);
    expect(done.filter((result) => result.ok)).toHaveLength(1);
    expect(done.find((result) => !result.ok)).toMatchObject({ error: { code: 'conflict.stale' } });
    expect((await rules()).filter((rule) => [a, b].includes(rule.categoryId))).toHaveLength(1);
    expect((await write(market, () => categories.treeVersion(market))).version).toBe(
      treeVersion + 1,
    );
  });
});
