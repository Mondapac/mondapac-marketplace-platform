import { ok, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testAuthenticatedActor, testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { ProductGroupsSystemQuery } from '../../src/modules/catalog/application/use-cases/product-groups-system.use-case';
import { ProductGroupsQuery } from '../../src/modules/catalog/application/use-cases/product-groups.use-case';
import { Product } from '../../src/modules/catalog/domain/product';
import { simpleProductType } from '../../src/modules/catalog/domain/product-types/simple';
import { PrismaCategoryPathsReader } from '../../src/modules/catalog/infrastructure/prisma-category-paths.reader';
import { PrismaProductGroupsReader } from '../../src/modules/catalog/infrastructure/prisma-product-groups.reader';
import { PrismaProductRepository } from '../../src/modules/catalog/infrastructure/prisma-product.repository';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl } from './test-database';

// The categories and the brand of products (marketing plan PR 2.1: a promotion aimed at a category
// or a brand) on PostgreSQL, for both Market fixtures: every category of the PUBLISHED revision
// with what is above it, a merged category or brand still answered beside the one that took it,
// a product that is not published absent, another Market's product absent, and the two doors.

const T0 = Temporal.Instant.from('2026-11-15T00:00:00Z');
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));
const ids = { next: <K extends string>() => uuid7() as Id<K> };
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

describe.each(TEST_MARKETS)('catalog product groups in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  let db: Persistence;
  let owner: Client;
  let products: PrismaProductRepository;
  let query: ProductGroupsQuery;
  let systemQuery: ProductGroupsSystemQuery;

  beforeAll(async () => {
    db = createPersistence();
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
    products = new PrismaProductRepository(db.service);
    const deps = {
      unitOfWork: db.unitOfWork,
      productGroupsReader: new PrismaProductGroupsReader(
        db.service,
        new PrismaCategoryPathsReader(db.service),
      ),
    };
    query = new ProductGroupsQuery(gate, deps);
    systemQuery = new ProductGroupsSystemQuery(gate, deps);
  });
  afterAll(async () => {
    await owner.end();
    await db.close();
  });

  const run = async <T>(target: typeof market, work: () => Promise<T>) => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const insert = async (table: string, row: Record<string, unknown>) => {
    const columns = Object.keys(row);
    await owner.query(
      `INSERT INTO catalog.${table} (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
      Object.values(row),
    );
  };

  async function category(
    target: typeof market,
    over: { parentId?: string; mergedInto?: string } = {},
  ): Promise<string> {
    const categoryId = uuid7();
    await insert('platform_categories', {
      id: categoryId,
      market_id: target.marketId,
      tenant_id: target.tenantId,
      parent_id: over.parentId ?? null,
      vertical_root_code: null,
      slug: `c-${categoryId.slice(-10)}`,
      status: over.mergedInto === undefined ? 'active' : 'merged',
      merged_into_id: over.mergedInto ?? null,
      published_revision_id: null,
      created_by_kind: 'seed',
      version: 1,
      created_at: T0.toString(),
    });
    return categoryId;
  }

  /** A PLATFORM product; with `categories`, a published revision whose primary is `primary`. */
  async function product(
    target: typeof market,
    revision?: { categories: string[]; primary: string },
    brandId: string | null = null,
  ): Promise<Id<'Product'>> {
    const created = Product.create({
      id: uuid7() as Id<'Product'>,
      marketId: target.marketId,
      scope: 'PLATFORM',
      sellerId: null,
      handler: simpleProductType,
      familyCode: 'default',
      productCode: `S${uuid7().replaceAll('-', '').slice(-12).toUpperCase()}`,
      variantId: uuid7() as Id<'Variant'>,
      now: T0,
    });
    if (!created.ok) throw new Error(created.error.code);
    await run(target, () => products.add(target, created.value));
    if (revision === undefined) return created.value.state.id;
    const base = { market_id: target.marketId, tenant_id: target.tenantId };
    const familyId = uuid7();
    const familyRevisionId = uuid7();
    const revisionId = uuid7();
    await insert('attribute_families', {
      id: familyId,
      ...base,
      code: `f-${uuid7().slice(-10)}`,
      status: 'active',
      created_by_kind: 'seed',
      version: 1,
      created_at: T0.toString(),
    });
    await insert('attribute_family_revisions', {
      id: familyRevisionId,
      ...base,
      family_id: familyId,
      revision_no: 1,
      groups: '[]',
      author_kind: 'seed',
      created_at: T0.toString(),
    });
    await insert('product_revisions', {
      id: revisionId,
      ...base,
      product_id: created.value.state.id,
      revision_no: 1,
      revision_kind: 'submission',
      type_code: 'simple',
      base_revision_id: null,
      reverted_from_revision_id: null,
      family_revision_id: familyRevisionId,
      definition_revision_ids: [],
      tax_category_code: 'standard',
      attribute_values: '{}',
      field_provenance: null,
      sensitive: false,
      sensitive_reasons: [],
      content_schema_version: 1,
      content_hash: `sha256:${'a'.repeat(64)}`,
      author_kind: 'admin',
      author_account_id: uuid7(),
      acting_admin_account_id: null,
      submitted_at: T0.toString(),
    });
    for (const [position, categoryId] of revision.categories.entries()) {
      await insert('product_revision_categories', {
        ...base,
        revision_id: revisionId,
        category_id: categoryId,
        position,
        is_primary: categoryId === revision.primary,
      });
    }
    await owner.query(
      `UPDATE catalog.products SET status = 'published', published_revision_id = $3, brand_id = $4
         WHERE market_id = $1 AND id = $2`,
      [target.marketId, created.value.state.id, revisionId, brandId],
    );
    return created.value.state.id;
  }

  async function brand(mergedInto: string | null = null): Promise<string> {
    const brandId = uuid7();
    const slug = `b-${brandId.slice(-12)}`;
    await insert('brands', {
      id: brandId,
      slug,
      name: slug,
      name_key: slug,
      status: mergedInto === null ? 'active' : 'archived',
      merged_into_id: mergedInto,
      created_at: T0.toString(),
      updated_at: T0.toString(),
      version: 1,
    });
    return brandId;
  }

  const visitor = testCallContext(market, 'anonymous', 'groups-visitor-abcd');
  const system = testCallContext(market, 'system', 'groups-system-abcdef');
  const groupsOf = async (productIds: readonly Id<'Product'>[]) => {
    const result = await query.execute(visitor, { productIds });
    if (!result.ok) throw new Error(result.error.code);
    return new Map(
      [...result.value].map(([id, groups]) => [
        id,
        { categories: new Set(groups.categoryIds), brands: new Set(groups.brandIds) },
      ]),
    );
  };

  it('answers each category of the published revision with everything above it', async () => {
    const food = await category(market);
    const pantry = await category(market, { parentId: food });
    const spices = await category(market, { parentId: pantry });
    const gifts = await category(market);
    const saffron = await product(market, { categories: [spices, gifts], primary: spices });
    const rice = await product(market, { categories: [pantry], primary: pantry });
    const groups = await groupsOf([saffron, rice]);
    expect(groups.get(saffron)).toEqual({
      categories: new Set([food, pantry, spices, gifts]),
      brands: new Set(),
    });
    // Not what is below its own category.
    expect(groups.get(rice)?.categories).toEqual(new Set([food, pantry]));
  });

  it('still answers a merged category and brand, beside the one that took them', async () => {
    const herbs = await category(market);
    const oldHerbs = await category(market, { mergedInto: herbs });
    const olderHerbs = await category(market, { mergedInto: oldHerbs });
    const zar = await brand();
    const oldZar = await brand(zar);
    const mint = await product(market, { categories: [herbs], primary: herbs }, zar);
    expect((await groupsOf([mint])).get(mint)).toEqual({
      categories: new Set([herbs, oldHerbs, olderHerbs]),
      brands: new Set([zar, oldZar]),
    });
    // A product that still names the merged category is found under the one that took it.
    const basil = await product(market, { categories: [oldHerbs], primary: oldHerbs });
    expect((await groupsOf([basil])).get(basil)?.categories).toContain(herbs);
  });

  it("answers no draft, no unknown product and no other Market's", async () => {
    const elsewhere = await category(other);
    const foreign = await product(other, { categories: [elsewhere], primary: elsewhere });
    const draft = await product(market);
    expect(await groupsOf([foreign, draft, uuid7() as Id<'Product'>])).toEqual(new Map());
    expect(await groupsOf([])).toEqual(new Map());
  });

  it('has a door for the system actor, and a bound on what one call may ask', async () => {
    const drinks = await category(market);
    const tea = await product(market, { categories: [drinks], primary: drinks });
    expect(await query.execute(system, { productIds: [tea] })).toMatchObject({ ok: false });
    const answer = await systemQuery.execute(system, { productIds: [tea] });
    expect(answer.ok && answer.value.get(tea)?.categoryIds).toEqual([drinks]);
    expect(
      await query.execute(visitor, {
        productIds: Array.from({ length: 201 }, () => uuid7() as Id<'Product'>),
      }),
    ).toMatchObject({ ok: false });
  });
});
