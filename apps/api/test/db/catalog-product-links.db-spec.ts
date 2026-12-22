import { ok, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { Product } from '../../src/modules/catalog/domain/product';
import { simpleProductType } from '../../src/modules/catalog/domain/product-types/simple';
import { PrismaProductLinksStore } from '../../src/modules/catalog/infrastructure/prisma-product-links.store';
import { PrismaProductRepository } from '../../src/modules/catalog/infrastructure/prisma-product.repository';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The picked related products store on PostgreSQL, for both Market fixtures (related products
// phase 5, migration 20261222110000_catalog_product_links): a list is replaced as a whole and kept
// in order; the buyer read keeps only published, not paused products of a live product; rows stay
// in the product's own Market; the CHECKs refuse a self link and a 13th place; the app role may
// insert and delete, never update.

const T0 = Temporal.Instant.from('2026-12-22T15:00:00Z');
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));
const ADMIN = uuid7() as Id<'Account'>;

describe.each(TEST_MARKETS)('catalog product links store in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let db: Persistence;
  let owner: Client;
  let app: Client;
  let products: PrismaProductRepository;
  let store: PrismaProductLinksStore;

  beforeAll(async () => {
    db = createPersistence();
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
    app = new Client({ connectionString: testDatabaseUrl() });
    await app.connect();
    products = new PrismaProductRepository(db.service);
    store = new PrismaProductLinksStore(db.service);
  });
  afterAll(async () => {
    await app.end();
    await owner.end();
    await db.close();
  });

  const write = async <T>(target: typeof market, work: () => Promise<T>) => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()), {
      isolation: 'serializable',
    });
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

  /** A first revision of the product, then published, as the owner role (the guards allow it). */
  async function publish(target: typeof market, id: string): Promise<void> {
    const revisionId = uuid7();
    const familyId = uuid7();
    const familyRevisionId = uuid7();
    await owner.query(
      `INSERT INTO catalog.attribute_families
         (id, market_id, tenant_id, code, status, created_by_kind, version, created_at)
       SELECT $1::uuid, $2::text, tenant_id, $3::text, 'active', 'seed', 1, now()
         FROM catalog.products WHERE market_id = $2::text AND id = $4::uuid`,
      [familyId, target.marketId, `g-${familyId.slice(-10)}`, id],
    );
    await owner.query(
      `INSERT INTO catalog.attribute_family_revisions
         (id, market_id, tenant_id, family_id, revision_no, groups, author_kind, created_at)
       SELECT $1::uuid, $2::text, tenant_id, $3::uuid, 1, '[]', 'seed', now()
         FROM catalog.products WHERE market_id = $2::text AND id = $4::uuid`,
      [familyRevisionId, target.marketId, familyId, id],
    );
    await owner.query(
      `INSERT INTO catalog.product_revisions
         (id, market_id, tenant_id, product_id, revision_no, revision_kind, family_revision_id,
          definition_revision_ids, tax_category_code, attribute_values, sensitive, sensitive_reasons,
          content_schema_version, content_hash, author_kind, author_account_id, submitted_at, type_code)
       SELECT $1::uuid, $2::text, tenant_id, $3::uuid, 1, 'submission', $4::uuid, '{}', 'standard', '{}', false, '{}', 1, $5::text,
              'admin', $6::uuid, now(), 'simple'
         FROM catalog.products WHERE market_id = $2::text AND id = $3::uuid`,
      [revisionId, target.marketId, id, familyRevisionId, `sha256:${'1'.repeat(64)}`, uuid7()],
    );
    await owner.query(
      `INSERT INTO catalog.product_revision_texts (market_id, tenant_id, revision_id, locale, name)
       SELECT $1::text, tenant_id, $2::uuid, 'en', $3::text
         FROM catalog.products WHERE market_id = $1::text AND id = $4::uuid`,
      [target.marketId, revisionId, `Linked ${id.slice(-6)}`, id],
    );
    await owner.query(
      `UPDATE catalog.products SET status = 'published', published_revision_id = $3, version = 2
        WHERE market_id = $1 AND id = $2`,
      [target.marketId, id, revisionId],
    );
  }

  /** A PLATFORM product of the Market; `published` sets its status as the owner role. */
  async function newProduct(
    target: typeof market = market,
    status: 'draft' | 'published' = 'published',
  ): Promise<Id<'Product'>> {
    const created = Product.create({
      id: uuid7() as Id<'Product'>,
      marketId: target.marketId,
      scope: 'PLATFORM',
      sellerId: null,
      handler: simpleProductType,
      familyCode: 'default',
      productCode: `L${uuid7().replaceAll('-', '').slice(-12).toUpperCase()}`,
      variantId: uuid7() as Id<'Variant'>,
      now: T0,
    });
    if (!created.ok) throw new Error(created.error.code);
    await db.unitOfWork.run(target, async () => ok(await products.add(target, created.value)));
    const id = created.value.state.id;
    if (status === 'published') await publish(target, id);
    return id;
  }

  it('replaces a list as a whole, keeps its order, answers what it held, and clears it', async () => {
    const [a, b, c, d] = await Promise.all([
      newProduct(),
      newProduct(),
      newProduct(),
      newProduct(),
    ]);
    expect(await write(market, () => store.replace(market, a, [c, b], ADMIN, T0))).toEqual([]);
    expect(await read(market, () => store.linkedIdsOf(market, a))).toEqual([c, b]);
    expect(await write(market, () => store.replace(market, a, [b, d, c], ADMIN, T0))).toEqual([
      c,
      b,
    ]);
    expect(await read(market, () => store.linkedIdsOf(market, a))).toEqual([b, d, c]);
    const facts = await read(market, () => store.factsOf(market, [a, d], 'en'));
    expect(facts.map((f) => f.productId).sort()).toEqual([a, d].sort());
    expect(facts.find((f) => f.productId === d)).toMatchObject({
      scope: 'PLATFORM',
      status: 'published',
      paused: false,
      name: `Linked ${d.slice(-6)}`,
    });
    await write(market, () => store.replace(market, a, [], ADMIN, T0));
    expect(await read(market, () => store.linkedIdsOf(market, a))).toEqual([]);
    expect(await read(market, () => store.factsOf(market, [], 'en'))).toEqual([]);
  });

  it('gives a buyer only published, not paused links of a live product', async () => {
    const a = await newProduct();
    const [b, c, d] = await Promise.all([newProduct(), newProduct(), newProduct()]);
    await write(market, () => store.replace(market, a, [b, c, d], ADMIN, T0));
    await owner.query(
      `UPDATE catalog.products SET status = 'withdrawn', withdrawn_at = now() WHERE id = $1`,
      [c],
    );
    await owner.query(
      `UPDATE catalog.products SET paused_at = now(), paused_by_account_id = $2 WHERE id = $1`,
      [d, ADMIN],
    );
    expect(await read(market, () => store.liveLinkedIdsOf(market, a))).toEqual([b]);
    expect(await read(market, () => store.linkedIdsOf(market, a))).toEqual([b, c, d]);
    await owner.query(
      `UPDATE catalog.products SET status = 'retired', retired_at = now() WHERE id = $1`,
      [a],
    );
    expect(await read(market, () => store.liveLinkedIdsOf(market, a))).toEqual([]);
  });

  it('holds a list under its product’s Market only', async () => {
    const [a, b] = await Promise.all([newProduct(), newProduct()]);
    await write(market, () => store.replace(market, a, [b], ADMIN, T0));
    expect(await read(other, () => store.linkedIdsOf(other, a))).toEqual([]);
    expect(await read(other, () => store.factsOf(other, [a], 'en'))).toEqual([]);
    // A product of another Market cannot be linked: the foreign key carries the Market.
    const foreign = await newProduct(other);
    await expect(
      write(market, () => store.replace(market, a, [foreign], ADMIN, T0)),
    ).rejects.toThrow();
    expect(await read(market, () => store.linkedIdsOf(market, a))).toEqual([b]);
  });

  it('refuses a self link, a 13th place, a place twice and an unknown product in the database', async () => {
    const [a, b, c] = await Promise.all([newProduct(), newProduct(), newProduct()]);
    const insert = (linked: string, position: number) =>
      owner.query(
        `INSERT INTO catalog.product_links
           (market_id, tenant_id, product_id, linked_product_id, position, created_by, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, now())`,
        [market.marketId, market.tenantId, a, linked, position, ADMIN],
      );
    await expect(insert(a, 0)).rejects.toThrow(/not_self_check/);
    await expect(insert(b, 12)).rejects.toThrow(/position_check/);
    await expect(insert(b, -1)).rejects.toThrow(/position_check/);
    await expect(insert(uuid7(), 0)).rejects.toThrow(/fkey/);
    await insert(b, 0);
    await expect(insert(c, 0)).rejects.toThrow(/position_key/);
    await expect(insert(b, 1)).rejects.toThrow(/pkey/);
  });

  it('lets the app role insert and delete, never update', async () => {
    const [a, b] = await Promise.all([newProduct(), newProduct()]);
    await write(market, () => store.replace(market, a, [b], ADMIN, T0));
    await expect(
      app.query(`UPDATE catalog.product_links SET position = 1 WHERE product_id = $1`, [a]),
    ).rejects.toThrow(/permission denied/);
  });
});
