import { ok, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { Product } from '../../src/modules/catalog/domain/product';
import { configurableProductType } from '../../src/modules/catalog/domain/product-types/configurable';
import { PrismaOfferDescriptionScanSource } from '../../src/modules/catalog/infrastructure/prisma-blocked-content-scan';
import { PrismaProductRepository } from '../../src/modules/catalog/infrastructure/prisma-product.repository';
import { PrismaCustomerNameScanSource } from '../../src/modules/identity/infrastructure/prisma-blocked-content-scan';
import { PrismaStoreNameScanSource } from '../../src/modules/sellers/infrastructure/prisma-blocked-content-scan';
import type {
  BlockedContentHit,
  BlockedContentScanSource,
} from '../../src/platform/content-filter/blocked-content-scan';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl } from './test-database';

// "Scan existing content" sources (unified blocked words phase 6) on PostgreSQL, both Market
// fixtures: the store names of seller files (draft and approved), the Offer descriptions of every
// Offer that is not deleted and the names of customer accounts. Each source reads one Market
// only, in pages by id, and answers record, field and categories, never a text.

const T0 = Temporal.Instant.from('2026-12-07T00:00:00Z');
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));
const BAD = 'zzbadword';
const check = (text: string): readonly string[] | null =>
  text.toLowerCase().includes(BAD) ? ['cat-1'] : null;

describe.each(TEST_MARKETS)('blocked content scan sources in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let db: Persistence;
  let owner: Client;
  const sellers: string[] = [];
  const accounts: string[] = [];
  const offers: string[] = [];

  beforeAll(async () => {
    db = createPersistence();
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
  });
  afterAll(async () => {
    for (const id of sellers)
      await owner.query('DELETE FROM sellers.seller_files WHERE seller_id = $1', [id]);
    for (const id of accounts)
      await owner.query('DELETE FROM identity.accounts WHERE id = $1', [id]);
    for (const id of offers) await owner.query('DELETE FROM catalog.offers WHERE id = $1', [id]);
    await owner.end();
    await db.close();
  });

  /** Every hit of the source in the Market, page by page (a page of 2 forces the cursor). */
  async function scanAll(source: BlockedContentScanSource, target = market) {
    const hits: BlockedContentHit[] = [];
    let after: string | null = null;
    let pages = 0;
    do {
      const page = await db.unitOfWork.run(
        target,
        async () => ok(await source.scan(target, check, after, 2)),
        { readOnly: true },
      );
      if (!page.ok) throw new Error('unit failed');
      const read = page.value;
      hits.push(...read.hits);
      after = read.next;
      pages += 1;
    } while (after !== null && pages < 1000);
    return hits;
  }

  async function sellerFile(target: typeof market, storeName: string | null) {
    const sellerId = uuid7();
    sellers.push(sellerId);
    await owner.query(
      `INSERT INTO sellers.seller_files
         (seller_id, market_id, tenant_id, origin, approval_required_at_registration,
          draft_complete, last_changed_at, version, created_at, store_name, store_name_key)
       VALUES ($1, $2, $3, 'self', true, false, now(), 1, now(), $4, lower($4))`,
      [sellerId, target.marketId, target.tenantId, storeName],
    );
    return sellerId;
  }

  it('finds the store names that hold a word, in this Market only', async () => {
    const dirty = await sellerFile(market, `The ${BAD} Shop`);
    const clean = await sellerFile(market, 'Honest Shop');
    const foreign = await sellerFile(other, `Another ${BAD}`);
    const hits = await scanAll(new PrismaStoreNameScanSource(db.service));
    const mine = hits.filter((hit) => [dirty, clean, foreign].includes(hit.recordId));
    expect(mine).toEqual([
      {
        kind: 'store-name',
        recordId: dirty,
        sellerId: dirty,
        field: 'storeName',
        categoryIds: ['cat-1'],
      },
    ]);
  });

  it('finds the customer names that hold a word, not those of other populations', async () => {
    const make = async (target: typeof market, population: string, name: string | null) => {
      const id = uuid7();
      accounts.push(id);
      await owner.query(
        `INSERT INTO identity.accounts (id, market_id, tenant_id, population, email,
           email_normalized, display_name, status, signed_up_at, version, created_at)
         VALUES ($1, $2, $3, $4, $5, $5, $6, 'active', now(), 1, now())`,
        [id, target.marketId, target.tenantId, population, `${id}@example.com`, name],
      );
      return id;
    };
    const dirty = await make(market, 'customer', `Mr ${BAD}`);
    const clean = await make(market, 'customer', 'Sam');
    const seller = await make(market, 'seller', `Shop ${BAD}`);
    const foreign = await make(other, 'customer', BAD);
    const hits = await scanAll(new PrismaCustomerNameScanSource(db.service));
    const mine = hits.filter((hit) => [dirty, clean, seller, foreign].includes(hit.recordId));
    expect(mine).toEqual([
      { kind: 'customer-name', recordId: dirty, field: 'displayName', categoryIds: ['cat-1'] },
    ]);
  });

  it('finds the Offer descriptions that hold a word, per locale, skipping deleted Offers', async () => {
    const created = Product.create({
      id: uuid7() as Id<'Product'>,
      marketId: market.marketId,
      scope: 'PLATFORM',
      sellerId: null,
      handler: configurableProductType,
      familyCode: 'default',
      productCode: `P${uuid7().replaceAll('-', '').slice(-12).toUpperCase()}`,
      variantId: null,
      now: T0,
    });
    if (!created.ok) throw new Error(created.error.code);
    const productId = created.value.state.id;
    const products = new PrismaProductRepository(db.service);
    const result = await db.unitOfWork.run(market, async () =>
      ok(await products.add(market, created.value)),
    );
    if (!result.ok) throw new Error('unit failed');
    const offer = async (description: object, status: string) => {
      const id = uuid7();
      offers.push(id);
      const published = status === 'published';
      await owner.query(
        `INSERT INTO catalog.offers (id, market_id, tenant_id, seller_id, product_id, seller_sku,
           condition_code, description, handling, attestation_recorded_at, attestation_account_id,
           status, off_sale_type_not_allowed, off_sale_product_retired, off_sale_product_not_listed,
           off_sale_product_paused, off_sale_tag_suspended, off_sale_description_claim_text, listed,
           submitted_at, first_published_at, deleted_at, version, created_at)
         VALUES ($1,$2,$3,$4,$5,'SKU','new',$6,'SEALED_ORIGINAL',$7,$8,$9,
           false,false,false,false,false,false,$10,$7,$7,$11,1,$7)`,
        [
          id,
          market.marketId,
          market.tenantId,
          uuid7(),
          productId,
          JSON.stringify(description),
          T0.toString(),
          uuid7(),
          status,
          published,
          status === 'deleted' ? T0.toString() : null,
        ],
      );
      return id;
    };
    const dirty = await offer({ en: 'Fine', fa: `x ${BAD} y` }, 'published');
    const clean = await offer({ en: 'Fine' }, 'published');
    const deleted = await offer({ en: BAD }, 'deleted');
    const hits = await scanAll(new PrismaOfferDescriptionScanSource(db.service));
    const mine = hits.filter((hit) => [dirty, clean, deleted].includes(hit.recordId));
    expect(mine).toEqual([
      expect.objectContaining({
        kind: 'offer-description',
        recordId: dirty,
        field: 'description.fa',
        categoryIds: ['cat-1'],
      }),
    ]);
    expect(mine[0]?.sellerId).toEqual(expect.any(String));
  });
});
