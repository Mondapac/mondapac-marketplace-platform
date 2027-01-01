import { ok, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { Offer } from '../../src/modules/catalog/domain/offer';
import { Product } from '../../src/modules/catalog/domain/product';
import { simpleProductType } from '../../src/modules/catalog/domain/product-types/simple';
import { PrismaOfferRepository } from '../../src/modules/catalog/infrastructure/prisma-offer.repository';
import { PrismaProductRepository } from '../../src/modules/catalog/infrastructure/prisma-product.repository';
import { PrismaOfferShippingSafetyReader } from '../../src/modules/catalog/infrastructure/prisma-offer-shipping-safety.reader';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl } from './test-database';

// `offerShippingSafety` reader on PostgreSQL (core group plan, phase 1), for both Market fixtures:
// the PUBLISHED revision's storage temperature and dangerous goods only (a newer unpublished
// revision is never read), a revision from before the fields (both null), a product with no
// published revision, the Market boundary (canary), and the column checks of the migration.

const T0 = Temporal.Instant.from('2026-10-16T00:00:00Z');
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));
const ids = { next: <K extends string>() => uuid7() as Id<K> };

describe.each(TEST_MARKETS)('catalog offer shipping and safety in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let db: Persistence;
  let owner: Client;
  let products: PrismaProductRepository;
  let offers: PrismaOfferRepository;
  let reader: PrismaOfferShippingSafetyReader;
  const actor = { kind: 'seller' as const, accountId: uuid7() as Id<'Account'> };

  beforeAll(async () => {
    db = createPersistence();
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
    products = new PrismaProductRepository(db.service);
    offers = new PrismaOfferRepository(db.service, ids);
    reader = new PrismaOfferShippingSafetyReader(db.service);
  });
  afterAll(async () => {
    await owner.end();
    await db.close();
  });

  const run = async <T>(target: typeof market, work: () => Promise<T>, readOnly = false) => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()), { readOnly });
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

  interface Spec {
    texts: Record<string, string>;
    labels: Record<string, string>;
    tax: string;
    temperature: string | null;
    dangerous: string | null;
    size?: readonly (number | null)[];
  }

  /** A product with an Offer; `published` becomes the published revision, `draft` a newer one. */
  async function unit(
    target: typeof market,
    published: Spec | null,
    draft: Spec | null = null,
  ): Promise<{ offerId: Id<'Offer'>; variantId: Id<'Variant'> }> {
    const variantId = uuid7() as Id<'Variant'>;
    const created = Product.create({
      id: uuid7() as Id<'Product'>,
      marketId: target.marketId,
      scope: 'PLATFORM',
      sellerId: null,
      handler: simpleProductType,
      familyCode: 'default',
      productCode: `L${uuid7().replaceAll('-', '').slice(-12).toUpperCase()}`,
      variantId,
      now: T0,
    });
    if (!created.ok) throw new Error(created.error.code);
    const productId = created.value.state.id;
    await run(target, () => products.add(target, created.value));
    const base = { market_id: target.marketId, tenant_id: target.tenantId };
    const familyId = uuid7();
    const familyRevisionId = uuid7();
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
    const revision = async (no: number, spec: Spec): Promise<string> => {
      const revisionId = uuid7();
      await insert('product_revisions', {
        id: revisionId,
        ...base,
        product_id: productId,
        revision_no: no,
        revision_kind: 'submission',
        type_code: 'simple',
        base_revision_id: null,
        reverted_from_revision_id: null,
        family_revision_id: familyRevisionId,
        definition_revision_ids: [],
        tax_category_code: spec.tax,
        storage_temperature: spec.temperature,
        dangerous_goods: spec.dangerous,
        attribute_values: '{}',
        field_provenance: null,
        sensitive: false,
        sensitive_reasons: [],
        content_schema_version: 1,
        content_hash: `sha256:${String(no).repeat(64)}`,
        author_kind: 'admin',
        author_account_id: uuid7(),
        acting_admin_account_id: null,
        submitted_at: T0.toString(),
      });
      for (const [locale, name] of Object.entries(spec.texts)) {
        await insert('product_revision_texts', { ...base, revision_id: revisionId, locale, name });
      }
      await insert('product_revision_variants', {
        ...base,
        revision_id: revisionId,
        variant_id: variantId,
        product_id: productId,
        position: 0,
        option_key: 'size=l',
        option_values: '{"size":"l"}',
        labels: JSON.stringify(spec.labels),
        shipping_weight_grams: spec.size?.[0] ?? null,
        shipping_length_mm: spec.size?.[1] ?? null,
        shipping_width_mm: spec.size?.[2] ?? null,
        shipping_height_mm: spec.size?.[3] ?? null,
      });
      return revisionId;
    };
    if (published !== null) {
      const revisionId = await revision(1, published);
      await owner.query(
        `UPDATE catalog.products SET status = 'published', published_revision_id = $3
           WHERE market_id = $1 AND id = $2`,
        [target.marketId, productId, revisionId],
      );
    }
    if (draft !== null) await revision(2, draft);
    const offer = Offer.create({
      id: uuid7() as Id<'Offer'>,
      marketId: target.marketId,
      sellerId: uuid7() as Id<'Seller'>,
      productId,
      sellerSku: `SKU-${uuid7().slice(-12)}`,
      conditionCode: 'new',
      description: { en: 'Fresh' },
      now: T0,
    });
    if (!offer.ok) throw new Error(offer.error.code);
    await run(target, () => offers.add(target, offer.value, actor));
    return { offerId: offer.value.state.id, variantId };
  }

  const read = (offerIds: readonly Id<'Offer'>[]) =>
    run(market, () => reader.read(market, offerIds), true);
  const spec = (temperature: string | null, dangerous: string | null = null): Spec => ({
    texts: { en: 'Dates' },
    labels: {},
    tax: 'gst',
    temperature,
    dangerous,
  });

  it('returns the published values, never a newer unpublished revision', async () => {
    const a = await unit(market, spec('chilled', 'none'), spec('frozen', 'aerosol'));
    const answer = await read([a.offerId]);
    expect(answer.get(a.offerId)).toEqual({
      storageTemperature: 'chilled',
      dangerousGoods: 'none',
      variants: new Map([[a.variantId, { weightGrams: null, sizeMm: null }]]),
    });
    expect(JSON.stringify([...answer])).not.toMatch(/frozen|aerosol/);
  });

  it('answers each requested Offer with its own product values', async () => {
    const a = await unit(market, spec('ambient', 'lithium-batteries'));
    const b = await unit(market, spec('frozen'));
    const answer = await read([a.offerId, b.offerId]);
    expect(Object.fromEntries(answer)).toEqual({
      [a.offerId]: {
        storageTemperature: 'ambient',
        dangerousGoods: 'lithium-batteries',
        variants: new Map([[a.variantId, { weightGrams: null, sizeMm: null }]]),
      },
      [b.offerId]: {
        storageTemperature: 'frozen',
        dangerousGoods: null,
        variants: new Map([[b.variantId, { weightGrams: null, sizeMm: null }]]),
      },
    });
  });

  it('answers null for a revision published before the fields existed', async () => {
    const a = await unit(market, spec(null));
    expect((await read([a.offerId])).get(a.offerId)).toEqual({
      storageTemperature: null,
      dangerousGoods: null,
      variants: new Map([[a.variantId, { weightGrams: null, sizeMm: null }]]),
    });
  });

  it('answers the weight and the whole size of a variant of the published revision', async () => {
    const a = await unit(market, { ...spec('chilled'), size: [750, 200, 150, 80] });
    expect((await read([a.offerId])).get(a.offerId)!.variants.get(a.variantId)).toEqual({
      weightGrams: 750,
      sizeMm: { length: 200, width: 150, height: 80 },
    });
  });

  it('omits a product with no published revision, however much draft content it has', async () => {
    const a = await unit(market, null, spec('chilled'));
    expect((await read([a.offerId])).size).toBe(0);
  });

  it('omits a deleted Offer, an unknown Offer and an Offer of another Market (canary)', async () => {
    const live = await unit(market, spec('ambient'));
    const gone = await unit(market, spec('ambient'));
    await owner.query(
      `UPDATE catalog.offers SET status = 'deleted', deleted_at = now()
         WHERE market_id = $1 AND id = $2`,
      [market.marketId, gone.offerId],
    );
    const foreign = await unit(other, spec('frozen', 'corrosive'));
    const unknown = uuid7() as Id<'Offer'>;
    const answer = await read([gone.offerId, foreign.offerId, unknown, live.offerId]);
    expect([...answer.keys()]).toEqual([live.offerId]);
    expect(JSON.stringify([...answer])).not.toContain('corrosive');
  });

  it('refuses a value outside the kernel lists in either column', async () => {
    await expect(unit(market, spec('hot'))).rejects.toThrow(
      /product_revisions_storage_temperature_check/,
    );
    await expect(unit(market, spec('ambient', 'radioactive'))).rejects.toThrow(
      /product_revisions_dangerous_goods_check/,
    );
  });
});
