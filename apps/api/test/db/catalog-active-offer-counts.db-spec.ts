import { ok, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { Product } from '../../src/modules/catalog/domain/product';
import { simpleProductType } from '../../src/modules/catalog/domain/product-types/simple';
import { PrismaActiveOfferCountsReader } from '../../src/modules/catalog/infrastructure/prisma-active-offer-counts.reader';
import { PrismaProductRepository } from '../../src/modules/catalog/infrastructure/prisma-product.repository';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl } from './test-database';

// The reader of `activeOfferCounts` on PostgreSQL, for both Market fixtures: only published Offers
// without an off-sale cause count, per seller, and never another Market's.

const T0 = '2026-12-25T00:00:00Z';
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));

describe.each(TEST_MARKETS)('catalog active offer counts in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let db: Persistence;
  let owner: Client;
  let reader: PrismaActiveOfferCountsReader;

  beforeAll(async () => {
    db = createPersistence();
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
    reader = new PrismaActiveOfferCountsReader(db.service);
  });
  afterAll(async () => {
    await owner.end();
    await db.close();
  });

  async function addProduct(target: typeof market): Promise<string> {
    const created = Product.create({
      id: uuid7() as Id<'Product'>,
      marketId: target.marketId,
      scope: 'PLATFORM',
      sellerId: null,
      handler: simpleProductType,
      familyCode: 'default',
      productCode: `A${uuid7().replaceAll('-', '').slice(-12).toUpperCase()}`,
      variantId: uuid7() as Id<'Variant'>,
      now: Temporal.Instant.from(T0),
    });
    if (!created.ok) throw new Error(created.error.code);
    const added = await db.unitOfWork.run(target, async () =>
      ok(await new PrismaProductRepository(db.service).add(target, created.value)),
    );
    if (!added.ok) throw new Error('unit failed');
    return created.value.state.id;
  }

  async function addOffer(
    target: typeof market,
    productId: string,
    sellerId: string,
    status = 'published',
    paused = false,
  ): Promise<void> {
    await owner.query(
      `INSERT INTO catalog.offers (id, market_id, tenant_id, seller_id, product_id, seller_sku,
         condition_code, description, handling, status, off_sale_type_not_allowed,
         off_sale_product_retired, off_sale_product_not_listed, off_sale_product_paused,
         off_sale_tag_suspended, off_sale_description_claim_text, listed, submitted_at,
         first_published_at, deleted_at, version, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,'new','{}','FRESH',$7,
         false,false,false,$8,false,false,$9,$10,$10,$11,1,$10)`,
      [
        uuid7(),
        target.marketId,
        target.tenantId,
        sellerId,
        productId,
        `S${uuid7().slice(-12)}`,
        status,
        paused,
        status === 'published' && !paused,
        T0,
        status === 'deleted' ? T0 : null,
      ],
    );
  }

  it('counts the published Offers without an off-sale cause, per seller, of this Market', async () => {
    const products = [await addProduct(market), await addProduct(market), await addProduct(market)];
    const [first, second, third] = products as [string, string, string];
    const [two, one, off, notAsked] = [uuid7(), uuid7(), uuid7(), uuid7()];
    await addOffer(market, first, two);
    await addOffer(market, second, two);
    await addOffer(market, first, one);
    await addOffer(market, second, one, 'draft');
    await addOffer(market, third, one, 'deleted');
    await addOffer(market, first, off, 'published', true);
    await addOffer(market, second, off, 'pending-first-publish');
    await addOffer(market, first, notAsked);
    // The same seller id in the other Market (canary).
    await addOffer(other, await addProduct(other), one);

    const read = async (target: typeof market) => {
      const found = await db.unitOfWork.run(
        target,
        async () => ok(await reader.read(target, [two, one, off] as Id<'Seller'>[])),
        { readOnly: true },
      );
      if (!found.ok) throw new Error('unit failed');
      return found.value;
    };
    expect(await read(market)).toEqual(
      new Map([
        [two, 2],
        [one, 1],
      ]),
    );
    expect(await read(other)).toEqual(new Map([[one, 1]]));
  });
});
