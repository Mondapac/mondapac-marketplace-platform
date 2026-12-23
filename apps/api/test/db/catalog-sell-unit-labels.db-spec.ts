import { ok, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { Offer } from '../../src/modules/catalog/domain/offer';
import { Product } from '../../src/modules/catalog/domain/product';
import { simpleProductType } from '../../src/modules/catalog/domain/product-types/simple';
import { sellUnitKey } from '../../src/modules/catalog/contracts/catalog.facade';
import { PrismaOfferRepository } from '../../src/modules/catalog/infrastructure/prisma-offer.repository';
import { PrismaProductRepository } from '../../src/modules/catalog/infrastructure/prisma-product.repository';
import { PrismaPublishedProductCardsReader } from '../../src/modules/catalog/infrastructure/prisma-published-product-cards.reader';
import { PrismaSellUnitLabelsReader } from '../../src/modules/catalog/infrastructure/prisma-sell-unit-labels.reader';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl } from './test-database';

// `sellUnitLabels` reader on PostgreSQL, for both Market fixtures: the PUBLISHED revision's
// product name and Variant label only (a newer unpublished revision is never read), the locale
// fallback, a product with no published revision, and the Market boundary (canary).

const T0 = Temporal.Instant.from('2026-10-16T00:00:00Z');
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));
const ids = { next: <K extends string>() => uuid7() as Id<K> };

describe.each(TEST_MARKETS)('catalog sell-unit labels in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let db: Persistence;
  let owner: Client;
  let products: PrismaProductRepository;
  let offers: PrismaOfferRepository;
  let reader: PrismaSellUnitLabelsReader;
  const actor = { kind: 'seller' as const, accountId: uuid7() as Id<'Account'> };

  beforeAll(async () => {
    db = createPersistence();
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
    products = new PrismaProductRepository(db.service);
    offers = new PrismaOfferRepository(db.service, ids);
    reader = new PrismaSellUnitLabelsReader(db.service);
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
    /** Categories of the revision in position order; at most one is primary. */
    categories?: { primary?: boolean }[];
    /** A photo at position 1 of the revision, in this state (none when absent). */
    photo?: 'clean' | 'taken-down';
  }
  /** Ids of the categories `unit` seeded for the last revision it built, in position order. */
  let seededCategories: string[] = [];
  /** The id of the photo `unit` seeded for the last revision it built, if any. */
  let seededPhoto: string | null = null;

  async function seedCategory(target: typeof market): Promise<string> {
    const id = uuid7();
    await owner.query(
      `INSERT INTO catalog.category_trees (market_id, tenant_id, version) VALUES ($1, $2, 1)
         ON CONFLICT DO NOTHING`,
      [target.marketId, target.tenantId],
    );
    await insert('platform_categories', {
      id,
      market_id: target.marketId,
      tenant_id: target.tenantId,
      slug: `c-${uuid7().slice(-12)}`,
      parent_id: null,
      status: 'active',
      merged_into_id: null,
      vertical_root_code: null,
      published_revision_id: null,
      created_by_kind: 'seed',
      version: 1,
      created_at: T0.toString(),
    });
    return id;
  }

  /** A product with an Offer; `published` becomes the published revision, `draft` a newer one. */
  async function unit(
    target: typeof market,
    published: Spec | null,
    draft: Spec | null = null,
  ): Promise<{ offerId: Id<'Offer'>; variantId: Id<'Variant'>; productId: Id<'Product'> }> {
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
        tax_category_code: 'standard',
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
      seededCategories = [];
      seededPhoto = null;
      if (spec.photo !== undefined) {
        seededPhoto = uuid7();
        await insert('product_images', {
          id: seededPhoto,
          ...base,
          product_id: productId,
          uploader_account_id: uuid7(),
          state: 'clean',
          pixel_width: 800,
          pixel_height: 800,
          byte_size: 1000,
          created_at: T0.toString(),
        });
        await insert('product_revision_images', {
          ...base,
          revision_id: revisionId,
          product_id: productId,
          image_id: seededPhoto,
          position: 1,
        });
        // A photo is taken down after it joined the revision (a takedown never edits revisions).
        if (spec.photo === 'taken-down') {
          await owner.query(
            `UPDATE catalog.product_images SET state = 'taken-down', taken_down_at = now(),
               taken_down_by_account_id = $2, takedown_reason_code = 'other' WHERE id = $1`,
            [seededPhoto, uuid7()],
          );
        }
      }
      for (const [index, entry] of (spec.categories ?? []).entries()) {
        const categoryId = await seedCategory(target);
        seededCategories.push(categoryId);
        await insert('product_revision_categories', {
          ...base,
          revision_id: revisionId,
          category_id: categoryId,
          position: index + 1,
          is_primary: entry.primary === true,
        });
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
    return { offerId: offer.value.state.id, variantId, productId };
  }

  const read = (
    keys: readonly { offerId: Id<'Offer'>; variantId: Id<'Variant'> }[],
    locale = 'en',
  ) => run(market, () => reader.read(market, keys, locale), true);

  it('returns the published name and label, never a newer unpublished revision', async () => {
    const a = await unit(
      market,
      { texts: { en: 'Dates' }, labels: { en: '500 g' } },
      { texts: { en: 'DRAFT NAME' }, labels: { en: 'DRAFT LABEL' } },
    );
    const answer = await read([a]);
    expect(answer.get(sellUnitKey(a))).toEqual({
      productName: 'Dates',
      variantLabel: '500 g',
      categoryId: null,
      productId: a.productId,
      primaryImageId: null,
    });
    expect(JSON.stringify([...answer])).not.toContain('DRAFT');
  });

  it('never falls back to another language, and gives a null label when the revision has none', async () => {
    // Only another language (ADR-0057 decision 4): no name, so the unit is left out.
    const a = await unit(market, { texts: { xx: 'Other name' }, labels: { xx: 'Other' } });
    const b = await unit(market, { texts: { en: 'Plain' }, labels: {} });
    const c = await unit(market, { texts: { en: 'Named' }, labels: { xx: 'Other' } });
    const answer = await read([a, b, c]);
    expect(answer.has(sellUnitKey(a))).toBe(false);
    expect(answer.get(sellUnitKey(b))).toEqual({
      productName: 'Plain',
      variantLabel: null,
      categoryId: null,
      productId: b.productId,
      primaryImageId: null,
    });
    expect(answer.get(sellUnitKey(c))?.variantLabel).toBeNull();
  });

  it('gives the first clean photo of the published revision, never a taken-down one', async () => {
    const withPhoto = await unit(market, {
      texts: { en: 'Photo' },
      labels: {},
      photo: 'clean',
    });
    const photoId = seededPhoto;
    const takenDown = await unit(market, {
      texts: { en: 'Taken down' },
      labels: {},
      photo: 'taken-down',
    });
    const answer = await read([withPhoto, takenDown]);
    expect(answer.get(sellUnitKey(withPhoto))?.primaryImageId).toBe(photoId);
    expect(answer.get(sellUnitKey(takenDown))?.primaryImageId).toBeNull();
  });

  it('gives the primary category of the published revision, else the first by position', async () => {
    const withPrimary = await unit(market, {
      texts: { en: 'Primary' },
      labels: {},
      categories: [{}, { primary: true }, {}],
    });
    const primaryId = seededCategories[1];
    const withoutPrimary = await unit(market, {
      texts: { en: 'First' },
      labels: {},
      categories: [{}, {}],
    });
    const firstId = seededCategories[0];
    const answer = await read([withPrimary, withoutPrimary]);
    expect(answer.get(sellUnitKey(withPrimary))?.categoryId).toBe(primaryId);
    expect(answer.get(sellUnitKey(withoutPrimary))?.categoryId).toBe(firstId);
  });

  it('omits a product with no published revision, however much draft content it has', async () => {
    const a = await unit(market, null, {
      texts: { en: 'DRAFT ONLY' },
      labels: { en: 'x' },
    });
    expect((await read([a])).size).toBe(0);
  });

  it('omits an unknown Offer and an Offer of another Market (canary), and a foreign Variant gets no label', async () => {
    const foreign = await unit(other, {
      texts: { en: 'CANARY' },
      labels: { en: 'CANARY' },
    });
    const mine = await unit(market, { texts: { en: 'Mine' }, labels: { en: 'L' } });
    const unknown = { offerId: uuid7() as Id<'Offer'>, variantId: uuid7() as Id<'Variant'> };
    const answer = await read([foreign, unknown, mine]);
    expect([...answer.keys()]).toEqual([sellUnitKey(mine)]);
    expect(JSON.stringify([...answer])).not.toContain('CANARY');
    const crossVariant = await read([{ offerId: mine.offerId, variantId: foreign.variantId }]);
    expect(
      crossVariant.get(sellUnitKey({ offerId: mine.offerId, variantId: foreign.variantId })),
    ).toEqual({
      productName: 'Mine',
      variantLabel: null,
      categoryId: null,
      productId: mine.productId,
      primaryImageId: null,
    });
  });

  // `publishedProductCards` (mega menu PR 1.3) reads the same published revision by product.
  it('answers the card of a product with a page, and none for any other', async () => {
    const cards = new PrismaPublishedProductCardsReader(db.service);
    const readCards = (ids: readonly Id<'Product'>[], requested = 'en') =>
      run(market, () => cards.read(market, ids, { requested, fallback: 'en' }), true);
    const full = await unit(
      market,
      {
        texts: { en: 'Dates', fa: 'خرما' },
        labels: {},
        photo: 'clean',
        categories: [{}, { primary: true }],
      },
      { texts: { en: 'DRAFT NAME' }, labels: {} },
    );
    const { rows } = await owner.query<{ category_id: string; image_id: string }>(
      `SELECT c.category_id, i.image_id FROM catalog.products p
         JOIN catalog.product_revision_categories c ON c.revision_id = p.published_revision_id
         JOIN catalog.product_revision_images i ON i.revision_id = p.published_revision_id
        WHERE p.id = $1 AND c.is_primary`,
      [full.productId],
    );
    const bare = await unit(market, {
      texts: { en: 'Bare' },
      labels: {},
      photo: 'taken-down',
    });
    const draft = await unit(market, null, { texts: { en: 'DRAFT ONLY' }, labels: {} });
    const paused = await unit(market, { texts: { en: 'Paused' }, labels: {} });
    await owner.query(
      `UPDATE catalog.products SET paused_at = now(), paused_by_account_id = $2 WHERE id = $1`,
      [paused.productId, uuid7()],
    );
    const foreign = await unit(other, { texts: { en: 'CANARY' }, labels: {} });
    const all = [full, bare, draft, paused, foreign].map((entry) => entry.productId);

    expect(await readCards(all)).toEqual(
      new Map([
        [
          full.productId,
          { name: 'Dates', categoryId: rows[0]!.category_id, imageId: rows[0]!.image_id },
        ],
        [bare.productId, { name: 'Bare', categoryId: null, imageId: null }],
      ]),
    );
    const persian = await readCards(all, 'fa');
    expect([...persian.values()].map((card) => card.name).sort()).toEqual(['Bare', 'خرما']);
  });
});
