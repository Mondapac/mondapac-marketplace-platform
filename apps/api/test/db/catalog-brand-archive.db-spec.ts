import { randomUUID } from 'node:crypto';
import { Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { Brand, brandNameKey } from '../../src/modules/catalog/domain/brand';
import { PrismaBrandAssigner } from '../../src/modules/catalog/infrastructure/prisma-brand.assigner';
import { PrismaBrandRepository } from '../../src/modules/catalog/infrastructure/prisma-brand.repository';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { sqlState } from './sql-state';
import { ownerTestDatabaseUrl } from './test-database';

// Brands upgrade PR 2.3 on PostgreSQL, for both Market fixtures: an archive sets a brand's spellings
// aside (they are free for another brand) and leaves this Market's products without one, their text
// kept; a Restore takes the spellings back unless another brand took one; the release job's store
// finds the products of archived brands, never those of a merged one or of the other Market.
// Other files write products and brands too, so each case uses its own words and rows.

const T0 = Temporal.Instant.from('2026-12-24T00:00:00Z');
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));
const tag = (): string =>
  randomUUID()
    .replaceAll('-', '')
    .slice(0, 10)
    .replace(/[0-9]/g, (digit) => 'abcdefghij'[Number(digit)]!);

describe.each(TEST_MARKETS)('brand archive store in market %s (database integration)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let persistence: Persistence;
  let repository: PrismaBrandRepository;
  let assigner: PrismaBrandAssigner;
  let owner: Client;

  beforeAll(async () => {
    persistence = createPersistence();
    repository = new PrismaBrandRepository(persistence.service, {
      next: <K extends string>() => uuid7() as Id<K>,
    });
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

  /** Archives as the use case does: the brand first, then its products and spellings. */
  const archive = (brand: Brand, unlink = true, limit = 20_000) =>
    inUnit(async () => {
      const found = (await repository.findById(market, brand.state.id))!;
      const next = found.archive({ now: T0 });
      if (!next.ok) throw new Error(next.error.code);
      await repository.save(market, next.value);
      return {
        products: unlink ? await repository.unlinkProducts(market, brand.state.id, limit) : 0,
        spellings: await repository.setAliasesAside(market, brand.state.id, T0),
      };
    });

  it('unlinks this Market only, keeps the brand text and frees the spellings', async () => {
    const word = tag();
    const brand = await addBrand(`Cedar ${word}`);
    await inUnit(() => repository.addAliases(market, brand.state.id, [`Cedars ${word}`], T0));
    const byName = await publishedProduct(market, `Cedar ${word}`);
    const byAlias = await publishedProduct(market, `cedars ${word}`);
    const withdrawn = await publishedProduct(market, `Cedar ${word}`, null, 'withdrawn');
    const elsewhere = await publishedProduct(other, `Cedar ${word}`);
    expect((await productRow(market, byAlias)).brand_id).toBe(brand.state.id);

    expect(await archive(brand)).toEqual({ products: 3, spellings: 1 });
    for (const id of [byName, byAlias, withdrawn]) {
      expect((await productRow(market, id)).brand_id).toBeNull();
    }
    expect((await productRow(market, byAlias)).brand_text).toBe(`cedars ${word}`);
    expect((await productRow(other, elsewhere)).brand_id).toBe(brand.state.id);
    expect(await inUnit(() => repository.aliasesOf(market, brand.state.id))).toEqual([]);
    expect(await inUnit(() => repository.asideAliasesOf(market, brand.state.id))).toEqual([
      `Cedars ${word}`,
    ]);
    // The published ones wait under Unlinked names: two texts, two name keys; not the withdrawn one.
    const keys = [`Cedar ${word}`, `Cedars ${word}`].map(brandNameKey);
    expect(await inUnit(() => repository.unlinkedByKeys(market, keys))).toEqual({
      products: 2,
      names: 2,
    });
    // Another brand may take the spelling, whatever its case.
    const next = await addBrand(`House ${word}`);
    expect(
      await inUnit(() => repository.spellingHolders(market, `Cedars ${word}`, next.state.id, 5)),
    ).toEqual([]);
    expect(
      await inUnit(() => repository.addAliases(market, next.state.id, [`CEDARS ${word}`], T0)),
    ).toEqual([`CEDARS ${word}`]);
    // ... and the archived brand no longer gets it back.
    expect(
      await inUnit(() =>
        repository.takeAsideAliases(market, { from: brand.state.id, to: brand.state.id }),
      ),
    ).toEqual({ moved: 0, taken: 1 });
  });

  it('unlinks no more than the limit, and the release takes the rest', async () => {
    const word = tag();
    const brand = await addBrand(`Birch ${word}`);
    const ids = [
      await publishedProduct(market, `Birch ${word}`),
      await publishedProduct(market, `Birch ${word}`),
      await publishedProduct(market, `Birch ${word}`),
    ];
    expect((await archive(brand, true, 2)).products).toBe(2);
    const left = async () =>
      (await Promise.all(ids.map((id) => productRow(market, id)))).filter(
        (product) => product.brand_id !== null,
      ).length;
    expect(await left()).toBe(1);
    await inUnit(() => repository.releaseArchivedProducts(market, 500));
    expect(await left()).toBe(0);
  });

  it('gives the spellings back with their first date, all or only those named', async () => {
    const word = tag();
    const brand = await addBrand(`Oak ${word}`);
    const target = await addBrand(`Elm ${word}`);
    const early = T0.subtract({ hours: 48 });
    await inUnit(() =>
      repository.addAliases(market, brand.state.id, [`Oaks ${word}`, `Oake ${word}`], early),
    );
    await archive(brand);
    expect(
      await inUnit(() =>
        repository.takeAsideAliases(market, {
          from: brand.state.id,
          to: target.state.id,
          only: [`Oake ${word}`],
        }),
      ),
    ).toEqual({ moved: 1, taken: 0 });
    expect(
      await inUnit(() =>
        repository.takeAsideAliases(market, { from: brand.state.id, to: brand.state.id }),
      ),
    ).toEqual({ moved: 1, taken: 0 });
    expect(await inUnit(() => repository.aliasesOf(market, target.state.id))).toEqual([
      `Oake ${word}`,
    ]);
    const { rows } = await owner.query<{ created_at: Date }>(
      'SELECT created_at FROM catalog.brand_aliases WHERE brand_id = $1',
      [brand.state.id],
    );
    expect(rows.map((one) => one.created_at.toISOString())).toEqual([
      new Date(early.epochMilliseconds).toISOString(),
    ]);
    expect(await inUnit(() => repository.asideAliasesOf(market, brand.state.id))).toEqual([]);
  });

  it('forgets a named set-aside spelling, and refuses a second row of one spelling', async () => {
    const word = tag();
    const brand = await addBrand(`Ash ${word}`);
    await inUnit(() => repository.addAliases(market, brand.state.id, [`Ashe ${word}`], T0));
    await archive(brand);
    expect(
      await sqlState(
        owner,
        `INSERT INTO catalog.brand_archived_aliases (id, brand_id, alias, created_at, archived_at)
         VALUES ($1, $2, $3, now(), now())`,
        [uuid7(), brand.state.id, `ASHE ${word}`],
      ),
    ).toBe('23505');
    expect(
      await inUnit(() =>
        repository.dropAsideAliases(market, brand.state.id, [`Ashe ${word}`, 'none']),
      ),
    ).toBe(1);
  });

  it('releases the products of archived brands in batches, not of a merged or a live one', async () => {
    const word = tag();
    const orphaned = await addBrand(`Pine ${word}`);
    const live = await addBrand(`Fir ${word}`);
    const merged = await addBrand(`Yew ${word}`);
    const orphans = [
      await publishedProduct(market, `Pine ${word}`),
      await publishedProduct(market, `Pine ${word}`),
    ];
    const kept = await publishedProduct(market, `Fir ${word}`);
    const ofMerged = await publishedProduct(market, `Yew ${word}`);
    const elsewhere = await publishedProduct(other, `Pine ${word}`);
    // As archives left them before PR 2.3: the products still point at the brand.
    await archive(orphaned, false);
    await inUnit(async () => {
      const source = (await repository.findById(market, merged.state.id))!;
      const next = source.mergeInto({ target: live.state, now: T0 });
      if (!next.ok) throw new Error(next.error.code);
      await repository.save(market, next.value);
    });

    // Other cases may leave orphans of their own, so batches run until none is left.
    let batches = 0;
    while ((await inUnit(() => repository.releaseArchivedProducts(market, 1))) === 1) batches += 1;
    expect(batches).toBeGreaterThanOrEqual(2);
    for (const id of orphans) {
      expect(await productRow(market, id)).toMatchObject({
        brand_id: null,
        brand_text: `Pine ${word}`,
      });
    }
    expect((await productRow(market, kept)).brand_id).toBe(live.state.id);
    expect((await productRow(market, ofMerged)).brand_id).toBe(merged.state.id);
    expect((await productRow(other, elsewhere)).brand_id).toBe(orphaned.state.id);
    // The other Market's own run releases its product.
    await inUnitOf(other)(() => repository.releaseArchivedProducts(other, 500));
    expect((await productRow(other, elsewhere)).brand_id).toBeNull();
  });
});
