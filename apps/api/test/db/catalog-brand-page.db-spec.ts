import { randomUUID } from 'node:crypto';
import { Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { Brand } from '../../src/modules/catalog/domain/brand';
import { PrismaBrandImageStore } from '../../src/modules/catalog/infrastructure/prisma-brand-image.store';
import { PrismaBrandRepository } from '../../src/modules/catalog/infrastructure/prisma-brand.repository';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { sqlState } from './sql-state';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// Brands v2 phase 2 (the brand page) on PostgreSQL, for both Market fixtures: the brand picture
// tables (keys built from the ids, insert-only, the brand's foreign keys), alias removal, the
// alias conflict read, and the linking of unbranded published products to new spellings. Brands
// are shared by every Market, so each case uses names nobody else uses.

const T0 = Temporal.Instant.from('2026-12-19T00:00:00Z');
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));
const tag = (): string =>
  randomUUID()
    .replaceAll('-', '')
    .slice(0, 10)
    .replace(/[0-9]/g, (digit) => 'abcdefghij'[Number(digit)]!);
const SHA = Buffer.alloc(32, 7);

describe.each(TEST_MARKETS)('brand page store in market %s (database integration)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let persistence: Persistence;
  let repository: PrismaBrandRepository;
  let images: PrismaBrandImageStore;
  let app: Client;
  let owner: Client;

  beforeAll(async () => {
    persistence = createPersistence();
    repository = new PrismaBrandRepository(persistence.service, {
      next: <K extends string>() => uuid7() as Id<K>,
    });
    images = new PrismaBrandImageStore(persistence.service);
    app = new Client({ connectionString: testDatabaseUrl() });
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await app.connect();
    await owner.connect();
  });
  afterAll(async () => {
    await app.end();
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
      slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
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

  async function uploadPicture(slot: 'logo' | 'header'): Promise<string> {
    const id = uuid7() as Id<'BrandImage'>;
    const sizes = slot === 'logo' ? (['l256', 'l128'] as const) : (['h1600', 'h800'] as const);
    const format = slot === 'logo' ? 'png' : 'jpeg';
    await inUnit(() =>
      images.insert(market, {
        id,
        slot,
        uploaderAccountId: uuid7() as Id<'Account'>,
        width: 256,
        height: 128,
        uploadedBytes: 1234,
        createdAt: T0,
        renditions: sizes.map((size) => ({
          size,
          format,
          objectKey: `brand-images/${id}/${size}-${format}`,
          sha256: SHA,
          byteSize: 10,
          width: 256,
          height: 128,
        })),
      }),
    );
    return id;
  }

  /** A product of `target`, published with this `brand` text (a published product needs a revision). */
  async function publishedProduct(
    target: typeof market,
    brandText: string | null,
  ): Promise<string> {
    const productId = uuid7();
    const scope = { market_id: target.marketId, tenant_id: target.tenantId };
    const row = async (table: string, values: Record<string, unknown>): Promise<void> => {
      const columns = Object.keys(values);
      await owner.query(
        `INSERT INTO catalog.${table} (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
        Object.values(values),
      );
    };
    await row('products', {
      id: productId,
      ...scope,
      scope: 'PLATFORM',
      owner_seller_id: null,
      created_by_seller_id: null,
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
      attribute_values: JSON.stringify(brandText === null ? {} : { brand: brandText }),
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
    return productId;
  }

  const brandIdOf = async (productId: string): Promise<string | null> =>
    (
      await owner.query<{ brand_id: string | null }>(
        'SELECT brand_id FROM catalog.products WHERE id = $1',
        [productId],
      )
    ).rows[0]!.brand_id;

  describe('brand pictures', () => {
    it('stores a picture with its renditions and reads the facts and one rendition back', async () => {
      const logo = await uploadPicture('logo');
      const header = await uploadPicture('header');
      const facts = await inUnit(() => images.facts(market, [logo, header, uuid7()]));
      expect(facts.get(logo)).toEqual({ id: logo, slot: 'logo', width: 256, height: 128 });
      expect(facts.get(header)?.slot).toBe('header');
      expect(facts.size).toBe(2);
      // A picture is the same in every Market.
      expect((await inUnitOf(other)(() => images.facts(other, [logo]))).size).toBe(1);
      const rendition = await inUnit(() =>
        images.rendition(market, logo as Id<'BrandImage'>, 'l128', 'png'),
      );
      expect(rendition).toMatchObject({
        size: 'l128',
        format: 'png',
        objectKey: `brand-images/${logo}/l128-png`,
        byteSize: 10,
      });
      expect(rendition?.sha256.equals(SHA)).toBe(true);
      expect(
        await inUnit(() => images.rendition(market, logo as Id<'BrandImage'>, 'l128', 'webp')),
      ).toBeNull();
    });

    it('refuses a key that is not built from the ids, and any change of a row', async () => {
      const logo = await uploadPicture('logo');
      await expect(
        app.query(
          `INSERT INTO catalog.brand_image_renditions
             (image_id, size_code, format_code, object_key, sha256, byte_size, pixel_width, pixel_height)
           VALUES ($1, 'l256', 'webp', $2, $3, 10, 256, 128)`,
          [logo, `brand-images/${uuid7()}/l256-webp`, SHA],
        ),
      ).rejects.toMatchObject({ code: '23514' });
      await expect(
        owner.query(`UPDATE catalog.brand_images SET pixel_width = 1 WHERE id = $1`, [logo]),
      ).rejects.toMatchObject({ code: '23001' });
      expect(await sqlState(app, 'DELETE FROM catalog.brand_images WHERE id = $1', [logo])).toBe(
        '42501',
      );
    });

    it('lets a brand point only at an uploaded picture of the right slot', async () => {
      const brand = await addBrand(`Pic ${tag()}`);
      const logo = await uploadPicture('logo');
      const header = await uploadPicture('header');
      await app.query(
        `UPDATE catalog.brands SET logo_image_id = $2, logo_alt = 'Logo', header_image_id = $3
         WHERE id = $1`,
        [brand.state.id, logo, header],
      );
      const set = (column: string, value: string) =>
        sqlState(app, `UPDATE catalog.brands SET ${column} = $2 WHERE id = $1`, [
          brand.state.id,
          value,
        ]);
      // The slot trigger answers before the foreign key (which stays as the second guard).
      expect(await set('header_image_id', uuid7())).toBe('23514');
      expect(await set('header_image_id', logo)).toBe('23514');
      expect(await set('logo_image_id', header)).toBe('23514');
    });
  });

  describe('aliases', () => {
    it('removes the given spellings of the brand only', async () => {
      const unique = tag();
      const one = await addBrand(`One ${unique}`);
      const two = await addBrand(`Two ${unique}`);
      await inUnit(async () => {
        await repository.addAliases(market, one.state.id, [`A ${unique}`, `B ${unique}`], T0);
        await repository.addAliases(market, two.state.id, [`C ${unique}`], T0);
      });
      const removed = await inUnit(() =>
        repository.removeAliases(market, one.state.id, [`A ${unique}`, `C ${unique}`]),
      );
      expect(removed).toBe(1);
      expect(await inUnit(() => repository.aliasesOf(market, one.state.id))).toEqual([
        `B ${unique}`,
      ]);
      expect(await inUnit(() => repository.aliasesOf(market, two.state.id))).toEqual([
        `C ${unique}`,
      ]);
    });

    it('finds who holds a spelling: an alias of any brand, or the name of a live one', async () => {
      const unique = tag();
      const holder = await addBrand(`Holder ${unique}`);
      const editing = await addBrand(`Editing ${unique}`);
      const retired = await addBrand(`Retired ${unique}`);
      await inUnit(() => repository.addAliases(market, retired.state.id, [`Old ${unique}`], T0));
      await app.query(`UPDATE catalog.brands SET status = 'archived' WHERE id = $1`, [
        retired.state.id,
      ]);
      const byName = await inUnit(() =>
        repository.spellingHolders(market, `HOLDER ${unique}`, editing.state.id, 5),
      );
      expect(byName.map((brand) => brand.id)).toEqual([holder.state.id]);
      const byArchivedAlias = await inUnit(() =>
        repository.spellingHolders(market, `old ${unique}`, editing.state.id, 5),
      );
      expect(byArchivedAlias.map((brand) => brand.id)).toEqual([retired.state.id]);
      // An archived brand's name is free again; the brand itself is never its own holder.
      expect(
        await inUnit(() =>
          repository.spellingHolders(market, `Retired ${unique}`, editing.state.id, 5),
        ),
      ).toEqual([]);
      expect(
        await inUnit(() =>
          repository.spellingHolders(market, `Editing ${unique}`, editing.state.id, 5),
        ),
      ).toEqual([]);
    });
  });

  describe('linking unbranded products to new spellings', () => {
    it("links this Market's published products whose text is a spelling, apart from case and spaces", async () => {
      const unique = tag();
      const brand = await addBrand(`Nestle ${unique}`);
      const spelling = `Nestle Au ${unique}`;
      const exact = await publishedProduct(market, `  nestle   AU ${unique} `);
      const longer = await publishedProduct(market, `Nestle Au ${unique} Pty`);
      const elsewhere = await publishedProduct(other, spelling);
      const branded = await publishedProduct(market, spelling);
      const someone = await addBrand(`Someone ${unique}`);
      await app.query('UPDATE catalog.products SET brand_id = $1 WHERE id = $2', [
        someone.state.id,
        branded,
      ]);
      const result = await inUnit(() =>
        repository.linkUnbranded(market, brand.state.id, [spelling], 1000),
      );
      expect(result).toEqual({ linked: 1, more: false, ids: [exact] });
      expect(await brandIdOf(exact)).toBe(brand.state.id);
      expect(await brandIdOf(longer)).toBeNull();
      expect(await brandIdOf(elsewhere)).toBeNull();
      expect(await brandIdOf(branded)).toBe(someone.state.id);
    });

    it('links at most the limit and says more may match', async () => {
      const unique = tag();
      const brand = await addBrand(`Limit ${unique}`);
      const spelling = `Lim ${unique}`;
      const first = await publishedProduct(market, spelling);
      const second = await publishedProduct(market, spelling);
      const result = await inUnit(() =>
        repository.linkUnbranded(market, brand.state.id, [spelling], 1),
      );
      expect(result).toMatchObject({ linked: 1, more: true });
      const linked = [first, second];
      const byBrand = [await brandIdOf(first), await brandIdOf(second)];
      expect(byBrand.filter((value) => value === brand.state.id)).toHaveLength(1);
      // The ids returned are exactly the product that was linked.
      expect(result.ids).toEqual(linked.filter((_, index) => byBrand[index] === brand.state.id));
    });
  });
});
