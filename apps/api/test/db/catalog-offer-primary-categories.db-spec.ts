import { ok, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testAuthenticatedActor, testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { OfferCategoryPathsQuery } from '../../src/modules/catalog/application/use-cases/offer-category-paths.use-case';
import { OfferPrimaryCategoriesQuery } from '../../src/modules/catalog/application/use-cases/offer-primary-categories.use-case';
import { Offer } from '../../src/modules/catalog/domain/offer';
import { Product } from '../../src/modules/catalog/domain/product';
import { simpleProductType } from '../../src/modules/catalog/domain/product-types/simple';
import { PrismaCategoryPathsReader } from '../../src/modules/catalog/infrastructure/prisma-category-paths.reader';
import { CommissionOffersQuery } from '../../src/modules/catalog/application/use-cases/commission-offers.use-case';
import {
  PrismaCommissionOffersReader,
  REVISIONS_BACK,
} from '../../src/modules/catalog/infrastructure/prisma-commission-offers.reader';
import { PrismaOfferPrimaryCategoriesReader } from '../../src/modules/catalog/infrastructure/prisma-offer-primary-categories.reader';
import { PrismaOfferRepository } from '../../src/modules/catalog/infrastructure/prisma-offer.repository';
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

// The primary category of each Offer that reporting reads of catalog (dashboards upgrade phase 3)
// on PostgreSQL, for both Market fixtures: the PUBLISHED revision's primary category, a deleted
// Offer still answered, a product with no published revision absent, another Market's Offer
// absent, the request bound, and the `system` rule (Hassan, PR 10 findings 2 and 1).

const T0 = Temporal.Instant.from('2026-11-15T00:00:00Z');
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));
const ids = { next: <K extends string>() => uuid7() as Id<K> };
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

describe.each(TEST_MARKETS)('catalog offer primary categories in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  let db: Persistence;
  let owner: Client;
  let products: PrismaProductRepository;
  let offers: PrismaOfferRepository;
  let query: OfferPrimaryCategoriesQuery;
  const actor = { kind: 'seller' as const, accountId: uuid7() as Id<'Account'> };

  beforeAll(async () => {
    db = createPersistence();
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
    products = new PrismaProductRepository(db.service);
    offers = new PrismaOfferRepository(db.service, ids);
    query = new OfferPrimaryCategoriesQuery(gate, {
      unitOfWork: db.unitOfWork,
      primaryCategoriesReader: new PrismaOfferPrimaryCategoriesReader(db.service),
    });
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

  async function category(target: typeof market, parentId: string | null = null) {
    const categoryId = uuid7();
    await insert('platform_categories', {
      id: categoryId,
      market_id: target.marketId,
      tenant_id: target.tenantId,
      parent_id: parentId,
      vertical_root_code: null,
      slug: `c-${categoryId.slice(-10)}`,
      status: 'active',
      merged_into_id: null,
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
    revision?: {
      readonly categories: string[];
      readonly primary: string;
      /** Later revisions, by the seller unless `by` says otherwise; the last is the published one. */
      readonly then?: readonly { readonly primary: string; readonly by?: 'admin' | 'acting-as' }[];
    },
    sellerId: Id<'Seller'> | null = null,
  ): Promise<Id<'Product'>> {
    const created = Product.create({
      id: uuid7() as Id<'Product'>,
      marketId: target.marketId,
      scope: sellerId === null ? 'PLATFORM' : 'SELLER',
      sellerId,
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
    let published = revisionId;
    for (const [index, { primary, by }] of (revision.then ?? []).entries()) {
      const base_id = published;
      published = uuid7();
      await owner.query(
        `INSERT INTO catalog.product_revisions
         SELECT (jsonb_populate_record(r, jsonb_build_object('id', $2::uuid, 'revision_no', $5::int,
           'base_revision_id', r.id, 'author_kind', $3::text, 'acting_admin_account_id', $4::uuid))).*
         FROM catalog.product_revisions AS r WHERE r.id = $1`,
        [
          ...[base_id, published, by === 'admin' ? 'admin' : 'seller'],
          ...[by === 'acting-as' ? uuid7() : null, index + 2],
        ],
      );
      await insert('product_revision_categories', {
        ...base,
        ...{ revision_id: published, category_id: primary, position: 0, is_primary: true },
      });
    }
    await owner.query(
      `UPDATE catalog.products SET status = 'published', published_revision_id = $3
         WHERE market_id = $1 AND id = $2`,
      [target.marketId, created.value.state.id, published],
    );
    return created.value.state.id;
  }

  async function offer(
    target: typeof market,
    productId: Id<'Product'>,
    sellerId = uuid7() as Id<'Seller'>,
  ): Promise<Id<'Offer'>> {
    const created = Offer.create({
      id: uuid7() as Id<'Offer'>,
      marketId: target.marketId,
      sellerId,
      productId,
      sellerSku: `SKU-${uuid7().slice(-12)}`,
      conditionCode: 'new',
      description: { en: 'Fresh' },
      now: T0,
    });
    if (!created.ok) throw new Error(created.error.code);
    await run(target, () => offers.add(target, created.value, actor));
    return created.value.state.id;
  }

  const ask = async (offerIds: readonly string[], context = testCallContext(market, 'system')) =>
    query.execute(context, { offerIds });

  it('answers the primary category of the published revision, a deleted Offer included', async () => {
    const [first, second] = [await category(market), await category(market)];
    const productId = await product(market, { categories: [first, second], primary: second });
    const live = await offer(market, productId);
    const gone = await offer(market, productId);
    await owner.query(
      `UPDATE catalog.offers SET status = 'deleted', deleted_at = now()
         WHERE market_id = $1 AND id = $2`,
      [market.marketId, gone],
    );
    const unpublished = await offer(market, await product(market));

    const answer = await ask([live, gone, unpublished, uuid7()]);
    if (!answer.ok) throw new Error(answer.error.code);
    expect([...answer.value.entries()].sort()).toEqual(
      [
        [live, second],
        [gone, second],
      ].sort(),
    );
  });

  it('answers a buyer the categories an Offer counts in, nearest first', async () => {
    const root = await category(market);
    const archived = await category(market, root);
    const leaf = await category(market, archived);
    const target = await category(market, root);
    const merged = await category(market, root);
    await owner.query(
      `UPDATE catalog.platform_categories SET status = CASE id WHEN $2 THEN 'archived' ELSE 'merged' END,
         merged_into_id = CASE id WHEN $3 THEN $4::uuid END WHERE market_id = $1 AND id IN ($2, $3)`,
      [market.marketId, archived, merged, target],
    );
    const inLeaf = await offer(
      market,
      await product(market, { categories: [leaf], primary: leaf }),
    );
    const inMerged = await offer(
      market,
      await product(market, { categories: [merged], primary: merged }),
    );
    const unpublished = await offer(market, await product(market));
    const elsewhere = await category(other);
    const theirs = await offer(
      other,
      await product(other, { categories: [elsewhere], primary: elsewhere }),
    );
    const paths = new OfferCategoryPathsQuery(gate, {
      unitOfWork: db.unitOfWork,
      primaryCategoriesReader: new PrismaOfferPrimaryCategoriesReader(db.service),
      categoryPaths: new PrismaCategoryPathsReader(db.service),
    });
    const answer = await paths.execute(testCallContext(market, 'anonymous'), {
      offerIds: [inLeaf, inMerged, unpublished, theirs],
    });
    if (!answer.ok) throw new Error(answer.error.code);
    expect(Object.fromEntries(answer.value)).toEqual({
      [inLeaf]: [leaf, root],
      [inMerged]: [target, root],
    });
  });

  it('answers every Offer a page at a time, and who chose its category', async () => {
    const [root, leaf] = [await category(market), await category(market)];
    const start = uuid7() as Id<'Offer'>;
    const seller = uuid7() as Id<'Seller'>;
    const first = { categories: [root], primary: root };
    const made = [
      await product(market, first),
      await product(market, { ...first, then: [{ primary: leaf }] }, seller),
      await product(market, { ...first, then: [{ primary: root }] }, seller),
      await product(market, { ...first, then: [{ primary: leaf, by: 'admin' }] }, seller),
      await product(market, { ...first, then: [{ primary: leaf, by: 'acting-as' }] }, seller),
      await product(market),
    ];
    const offerIds: Id<'Offer'>[] = [];
    for (const productId of made) offerIds.push(await offer(market, productId, seller));
    const deleted = await offer(market, made[0]!);
    await owner.query(
      "UPDATE catalog.offers SET status = 'deleted', deleted_at = now() WHERE id = $1",
      [deleted],
    );
    const reader = new PrismaCommissionOffersReader(db.service);
    const page = (after: Id<'Offer'>, limit: number) =>
      run(market, () => reader.page(market, after, limit));
    const rows = await page(start, 50);
    const own = rows.filter(({ offerId }) => [...offerIds, deleted].includes(offerId));
    expect(
      own.map((row) => [row.offerId, row.productId, row.categoryId, row.chosenBySeller]),
    ).toEqual(
      [root, leaf, root, leaf, leaf, null].map((categoryId, index) => [
        ...[offerIds[index], made[index], categoryId, index === 1],
      ]),
    );
    expect(await page(offerIds[0]!, 1)).toEqual([rows[1]]);

    const read = new CommissionOffersQuery(gate, {
      unitOfWork: db.unitOfWork,
      commissionOffersReader: reader,
      categoryPaths: new PrismaCategoryPathsReader(db.service),
    });
    const answer = await read.execute(testCallContext(market, 'system', 'commission-offers-db'), {
      after: offerIds[3]!,
    });
    expect(answer).toMatchObject({
      ok: true,
      value: { offers: [{ path: [leaf] }, { path: [] }], next: null },
    });
    expect(await read.execute(testCallContext(market, 'anonymous'), { after: null })).toMatchObject(
      {
        ok: false,
      },
    );
  });

  it('says since which revision a product is in its category, through later edits and merges', async () => {
    const [root, chosen, target] = [
      await category(market),
      await category(market),
      await category(market),
    ];
    const start = uuid7() as Id<'Offer'>;
    const seller = uuid7() as Id<'Seller'>;
    const first = { categories: [root], primary: root };
    const edited = await product(
      market,
      { ...first, then: [{ primary: chosen }, { primary: chosen }] },
      seller,
    );
    // Saved again after the merge below: the target is not a choice of its own.
    const saved = await product(
      market,
      { ...first, then: [{ primary: chosen }, { primary: target }] },
      seller,
    );
    const long = await product(
      market,
      { ...first, then: Array.from({ length: REVISIONS_BACK + 2 }, () => ({ primary: chosen })) },
      seller,
    );
    for (const productId of [edited, saved, long]) await offer(market, productId, seller);
    // Another seller's Offer on the same product.
    await offer(market, edited);
    const revisionOf = async (productId: string, no: number) => {
      const { rows } = await owner.query<{ id: string }>(
        'SELECT id FROM catalog.product_revisions WHERE product_id = $1 AND revision_no = $2',
        [productId, no],
      );
      return rows[0]!.id;
    };
    const reader = new PrismaCommissionOffersReader(db.service);
    const seen = async () =>
      (await run(market, () => reader.page(market, start, 50))).map((row) => [
        ...[row.categoryId, row.categorySince, row.chosenBySeller],
      ]);
    const since = await revisionOf(edited, 2);
    expect(await seen()).toEqual([
      [chosen, since, true],
      [target, await revisionOf(saved, 3), true],
      [chosen, null, false],
      [chosen, since, false],
    ]);
    await owner.query(
      `UPDATE catalog.platform_categories SET status = 'merged', merged_into_id = $2 WHERE id = $1`,
      [chosen, target],
    );
    expect(await seen()).toEqual([
      [chosen, since, false],
      [target, await revisionOf(saved, 2), true],
      [chosen, null, false],
      [chosen, since, false],
    ]);
  });

  it("never answers another Market's Offer", async () => {
    const elsewhere = await category(other);
    const theirs = await offer(
      other,
      await product(other, { categories: [elsewhere], primary: elsewhere }),
    );
    const answer = await ask([theirs]);
    expect(answer.ok && answer.value.size).toBe(0);
  });

  it('refuses more than 200 ids and a human actor', async () => {
    const tooMany = await ask(Array.from({ length: 201 }, () => uuid7()));
    expect(!tooMany.ok && tooMany.error.code).toBe('batch.too-large');
    const admin = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
    );
    const denied = await ask([uuid7()], admin);
    expect(!denied.ok && denied.error.code).toBe('access.denied');
  });
});
