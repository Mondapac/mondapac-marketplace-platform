import { randomUUID } from 'node:crypto';
import { Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { Brand, brandNameKey } from '../../src/modules/catalog/domain/brand';
import { PrismaBrandAssigner } from '../../src/modules/catalog/infrastructure/prisma-brand.assigner';
import { PrismaBrandRepository } from '../../src/modules/catalog/infrastructure/prisma-brand.repository';
import { PrismaUnlinkedBrandNamesStore } from '../../src/modules/catalog/infrastructure/prisma-unlinked-brand-names.store';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { sqlState } from './sql-state';
import { ownerTestDatabaseUrl } from './test-database';

// Brands v2 phase 3 (the Unlinked names page) on PostgreSQL, for both Market fixtures: the publish
// stores the brand text and its key, the CHECK on the pair, the grouped read of unlinked texts
// (published, no brand, this Market only), the closest brand, linking by key, and the ignored
// names. Other files write products and brands too, so each case uses words nobody else uses and
// reads only its own keys.

const T0 = Temporal.Instant.from('2026-12-19T00:00:00Z');
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));
const tag = (): string =>
  randomUUID()
    .replaceAll('-', '')
    .slice(0, 10)
    .replace(/[0-9]/g, (digit) => 'abcdefghij'[Number(digit)]!);

describe.each(TEST_MARKETS)('unlinked brand names in market %s (database integration)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let persistence: Persistence;
  let repository: PrismaBrandRepository;
  let store: PrismaUnlinkedBrandNamesStore;
  let assigner: PrismaBrandAssigner;
  let owner: Client;

  beforeAll(async () => {
    persistence = createPersistence();
    repository = new PrismaBrandRepository(persistence.service, {
      next: <K extends string>() => uuid7() as Id<K>,
    });
    store = new PrismaUnlinkedBrandNamesStore(persistence.service);
    assigner = new PrismaBrandAssigner(persistence.service);
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
  });
  afterAll(async () => {
    await owner.end();
    await persistence.close();
  });

  const inUnitOf =
    (target: typeof market) =>
    <T>(work: () => Promise<T>): Promise<T> =>
      persistence.unitOfWork
        .run(target, async () => ({ ok: true as const, value: await work() }))
        .then((result) => {
          if (!result.ok) throw new Error('unit failed');
          return result.value;
        });
  const inUnit = inUnitOf(market);

  async function addBrand(name: string, status: 'active' | 'draft' = 'active'): Promise<Brand> {
    const created = Brand.create({
      id: uuid7() as Id<'Brand'>,
      content: {
        name,
        summary: null,
        originCountry: null,
        logoImageId: null,
        logoAlt: null,
        headerImageId: null,
      },
      slug: `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${status}`,
      origin:
        status === 'active'
          ? { kind: 'admin', accountId: uuid7() as Id<'Account'> }
          : { kind: 'seller', sellerId: uuid7() as Id<'Seller'> },
      summaryLocale: 'en',
      now: T0,
    });
    if (!created.ok) throw new Error(created.error.code);
    expect(await inUnit(() => repository.add(market, created.value))).toBeNull();
    return created.value;
  }

  const row = async (table: string, values: Record<string, unknown>): Promise<void> => {
    const columns = Object.keys(values);
    await owner.query(
      `INSERT INTO catalog.${table} (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
      Object.values(values),
    );
  };

  /**
   * A product of `target` published with this `brand` text, its text stored by the publish's
   * brand assigner (as a real publish does), owned by `seller` (null: a platform product).
   */
  async function publishedProduct(
    target: typeof market,
    brandText: string,
    seller: string | null = null,
    status: 'published' | 'withdrawn' = 'published',
  ): Promise<string> {
    const productId = uuid7();
    const scope = { market_id: target.marketId, tenant_id: target.tenantId };
    await row('products', {
      id: productId,
      ...scope,
      scope: seller === null ? 'PLATFORM' : 'SELLER',
      owner_seller_id: seller,
      created_by_seller_id: seller,
      type_code: 'configurable',
      variant_model: 'options',
      family_code: 'default',
      product_code: `X${randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()}`,
      status: 'draft',
      own_brand: false,
      last_changed_at: T0.toString(),
      version: 1,
      created_at: T0.toString(),
    });
    const familyId = uuid7();
    const familyRevisionId = uuid7();
    const revisionId = uuid7();
    await row('attribute_families', {
      id: familyId,
      ...scope,
      code: `f-${familyId.slice(-10)}`,
      status: 'active',
      created_by_kind: 'seed',
      version: 1,
      created_at: T0.toString(),
    });
    await row('attribute_family_revisions', {
      id: familyRevisionId,
      ...scope,
      family_id: familyId,
      revision_no: 1,
      groups: '[]',
      author_kind: 'seed',
      created_at: T0.toString(),
    });
    await row('product_revisions', {
      id: revisionId,
      ...scope,
      product_id: productId,
      revision_no: 1,
      revision_kind: 'submission',
      type_code: 'simple',
      base_revision_id: null,
      reverted_from_revision_id: null,
      family_revision_id: familyRevisionId,
      definition_revision_ids: [],
      tax_category_code: 'standard',
      attribute_values: JSON.stringify({ brand: brandText }),
      field_provenance: null,
      sensitive: false,
      sensitive_reasons: [],
      content_schema_version: 1,
      content_hash: `sha256:${'1'.repeat(64)}`,
      author_kind: 'admin',
      author_account_id: uuid7(),
      acting_admin_account_id: null,
      submitted_at: T0.toString(),
    });
    await owner.query(
      `UPDATE catalog.products SET status = 'published', published_revision_id = $3
         WHERE market_id = $1 AND id = $2`,
      [target.marketId, productId, revisionId],
    );
    await inUnitOf(target)(() =>
      assigner.assignFromPublished(target, productId as Id<'Product'>, brandText),
    );
    if (status === 'withdrawn') {
      await owner.query(
        `UPDATE catalog.products SET status = 'withdrawn', withdrawn_at = now()
           WHERE market_id = $1 AND id = $2`,
        [target.marketId, productId],
      );
    }
    return productId;
  }

  const productRow = async (target: typeof market, id: string) =>
    (
      await owner.query<{
        brand_id: string | null;
        brand_text: string | null;
        brand_text_key: string | null;
      }>(
        'SELECT brand_id, brand_text, brand_text_key FROM catalog.products WHERE market_id = $1 AND id = $2',
        [target.marketId, id],
      )
    ).rows[0]!;

  it('stores the tidy text and its key at publish, with or without a brand', async () => {
    const word = tag();
    const brand = await addBrand(`Linked ${word}`);
    const linked = await publishedProduct(market, `  Linked   ${word} `);
    const loose = await publishedProduct(market, `Loose & ${word}`);
    expect(await productRow(market, linked)).toEqual({
      brand_id: brand.state.id,
      brand_text: `Linked ${word}`,
      brand_text_key: `linked${word}`,
    });
    expect(await productRow(market, loose)).toEqual({
      brand_id: null,
      brand_text: `Loose & ${word}`,
      brand_text_key: `looseand${word}`,
    });
    // A text with no letter or digit, or none at all, clears both.
    await inUnit(() => assigner.assignFromPublished(market, loose as Id<'Product'>, '---'));
    expect(await productRow(market, loose)).toEqual({
      brand_id: null,
      brand_text: null,
      brand_text_key: null,
    });
  });

  it('refuses a text without its key, an untidy text and an empty key (CHECK)', async () => {
    const id = await publishedProduct(market, `Check ${tag()}`);
    for (const [text, key] of [
      ['Text', null],
      [' Text', 'text'],
      ['Te  xt', 'text'],
      ['Text', ''],
    ] as const) {
      expect(
        await sqlState(
          owner,
          'UPDATE catalog.products SET brand_text = $3, brand_text_key = $4 WHERE market_id = $1 AND id = $2',
          [market.marketId, id, text, key],
        ),
      ).toBe('23514');
    }
  });

  it("groups this Market's published unbranded texts by key, with spellings and sellers", async () => {
    const word = tag();
    const key = brandNameKey(`Fuji & ${word}`);
    const [sellerA, sellerB] = [uuid7(), uuid7()];
    await publishedProduct(market, `Fuji & ${word}`, sellerA);
    await publishedProduct(market, `Fuji & ${word}`, sellerA);
    await publishedProduct(market, `FUJI AND ${word}`, sellerB);
    await publishedProduct(market, `Fuji & ${word}`, null);
    // Not counted: withdrawn, another Market, a text that named a brand.
    await publishedProduct(market, `Fuji & ${word}`, sellerA, 'withdrawn');
    await publishedProduct(other, `Fuji & ${word}`, sellerA);
    await addBrand(`Named ${word}`);
    await publishedProduct(market, `Named ${word}`, sellerA);

    const rows = (await inUnit(() => store.textRows(market, 1_000_000))).filter(
      (one) => one.nameKey === key || one.nameKey === `named${word}`,
    );
    expect(
      [...rows].sort((a, b) =>
        `${a.text}${a.sellerId ?? ''}`.localeCompare(`${b.text}${b.sellerId ?? ''}`),
      ),
    ).toEqual(
      [
        { nameKey: key, text: `FUJI AND ${word}`, sellerId: sellerB, productCount: 1 },
        { nameKey: key, text: `Fuji & ${word}`, sellerId: sellerA, productCount: 2 },
        { nameKey: key, text: `Fuji & ${word}`, sellerId: null, productCount: 1 },
      ].sort((a, b) =>
        `${a.text}${a.sellerId ?? ''}`.localeCompare(`${b.text}${b.sellerId ?? ''}`),
      ),
    );
    expect(await inUnit(() => store.spellingsOf(market, key, 10))).toEqual([
      `FUJI AND ${word}`,
      `Fuji & ${word}`,
    ]);
  });

  it('names the closest active brand by name key, else by an alias that is a spelling', async () => {
    const word = tag();
    const byKey = await addBrand(`Near ${word}`);
    await addBrand(`Near-${word}`, 'draft');
    const byAlias = await addBrand(`Far ${word}`);
    await inUnit(() => repository.addAliases(market, byAlias.state.id, [`Faraway ${word}`], T0));
    const found = await inUnit(() =>
      store.closestBrands(market, [
        { nameKey: brandNameKey(`NEAR ${word}`), spellings: [`NEAR ${word}`] },
        { nameKey: brandNameKey(`Faraway ${word}`), spellings: [`faraway ${word}`] },
        { nameKey: `nothing${word}`, spellings: [`Nothing ${word}`] },
      ]),
    );
    expect(found.get(brandNameKey(`NEAR ${word}`))?.id).toBe(byKey.state.id);
    expect(found.get(brandNameKey(`Faraway ${word}`))?.id).toBe(byAlias.state.id);
    expect(found.has(`nothing${word}`)).toBe(false);
  });

  it('links the unbranded products of the key in this Market only', async () => {
    const word = tag();
    const brand = await addBrand(`Target ${word}`);
    const one = await publishedProduct(market, `Targette ${word}`);
    const two = await publishedProduct(market, `TARGETTE ${word}`);
    const elsewhere = await publishedProduct(other, `Targette ${word}`);
    const linked = await inUnit(() =>
      store.linkByKey(market, brand.state.id, brandNameKey(`Targette ${word}`)),
    );
    expect(linked).toBe(2);
    expect((await productRow(market, one)).brand_id).toBe(brand.state.id);
    expect((await productRow(market, two)).brand_id).toBe(brand.state.id);
    expect((await productRow(other, elsewhere)).brand_id).toBeNull();
  });

  it('sets names aside per Market and brings them back', async () => {
    const word = tag();
    const key = `generic${word}`;
    const account = uuid7() as Id<'Account'>;
    const first = await inUnit(() =>
      store.ignore(market, [{ id: uuid7(), nameKey: key, name: `Generic ${word}` }], {
        accountId: account,
        now: T0,
      }),
    );
    expect(first.map((one) => one.nameKey)).toEqual([key]);
    // Again: already set aside, nothing written.
    expect(
      await inUnit(() =>
        store.ignore(market, [{ id: uuid7(), nameKey: key, name: `Generic ${word}` }], {
          accountId: account,
          now: T0,
        }),
      ),
    ).toEqual([]);
    expect((await inUnit(() => store.ignored(market))).get(key)?.name).toBe(`Generic ${word}`);
    expect((await inUnitOf(other)(() => store.ignored(other))).has(key)).toBe(false);

    expect(await inUnitOf(other)(() => store.unignore(other, [key]))).toEqual([]);
    const back = await inUnit(() => store.unignore(market, [key]));
    expect(back).toEqual([{ id: first[0]!.id, nameKey: key }]);
    expect((await inUnit(() => store.ignored(market))).has(key)).toBe(false);
  });
});
