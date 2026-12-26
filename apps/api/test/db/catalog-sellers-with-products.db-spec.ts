import { ok, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testAuthenticatedActor, testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { SellersFirstOnSaleQuery } from '../../src/modules/catalog/application/use-cases/sellers-first-on-sale.use-case';
import { SellersWithProductsQuery } from '../../src/modules/catalog/application/use-cases/sellers-with-products.use-case';
import { Offer } from '../../src/modules/catalog/domain/offer';
import { Product } from '../../src/modules/catalog/domain/product';
import { simpleProductType } from '../../src/modules/catalog/domain/product-types/simple';
import { PrismaOfferRepository } from '../../src/modules/catalog/infrastructure/prisma-offer.repository';
import { PrismaProductRepository } from '../../src/modules/catalog/infrastructure/prisma-product.repository';
import { PrismaSellersWithProductsReader } from '../../src/modules/catalog/infrastructure/prisma-sellers-with-products.reader';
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

// `sellersWithProducts` reader on PostgreSQL, for both Market fixtures: a seller with an own product
// (a draft included) or an Offer; a seller without either, or only in another Market, is absent.

const T0 = Temporal.Instant.from('2026-10-19T00:00:00Z');
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));

const ids = { next: <K extends string>() => uuid7() as Id<K> };
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

describe.each(TEST_MARKETS)('catalog sellers with products in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let db: Persistence;
  let products: PrismaProductRepository;
  let offers: PrismaOfferRepository;
  let query: SellersWithProductsQuery;
  let firstOnSale: SellersFirstOnSaleQuery;
  let owner: Client;
  const actor = { kind: 'seller' as const, accountId: uuid7() as Id<'Account'> };

  beforeAll(async () => {
    db = createPersistence();
    products = new PrismaProductRepository(db.service);
    offers = new PrismaOfferRepository(db.service, ids);
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
    const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
    const deps = {
      unitOfWork: db.unitOfWork,
      sellersWithProductsReader: new PrismaSellersWithProductsReader(db.service),
    };
    query = new SellersWithProductsQuery(gate, deps);
    firstOnSale = new SellersFirstOnSaleQuery(gate, deps);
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

  async function product(
    target: typeof market,
    sellerId: Id<'Seller'> | null,
  ): Promise<Id<'Product'>> {
    const created = Product.create({
      id: uuid7() as Id<'Product'>,
      marketId: target.marketId,
      scope: sellerId === null ? 'PLATFORM' : 'SELLER',
      sellerId,
      handler: simpleProductType,
      familyCode: 'default',
      productCode: `O${uuid7().replaceAll('-', '').slice(-12).toUpperCase()}`,
      variantId: uuid7() as Id<'Variant'>,
      now: T0,
    });
    if (!created.ok) throw new Error(created.error.code);
    await run(target, () => products.add(target, created.value));
    return created.value.state.id;
  }

  async function offer(sellerId: Id<'Seller'>): Promise<Id<'Offer'>> {
    const created = Offer.create({
      id: uuid7() as Id<'Offer'>,
      marketId: market.marketId,
      sellerId,
      productId: await product(market, null),
      sellerSku: `SKU-${uuid7().slice(-12)}`,
      conditionCode: 'new',
      description: { en: 'Fresh' },
      now: T0,
    });
    if (!created.ok) throw new Error(created.error.code);
    await run(market, () => offers.add(market, created.value, actor));
    return created.value.state.id;
  }

  const seller = () => uuid7() as Id<'Seller'>;
  const ask = (sellerIds: readonly string[], context = testCallContext(market, 'system')) =>
    query.execute(context, { sellerIds });

  it('answers sellers with a product or an Offer, drafts included, each once', async () => {
    const [withProduct, withOffer, withBoth, without, elsewhere] = [
      seller(),
      seller(),
      seller(),
      seller(),
      seller(),
    ];
    await product(market, withProduct);
    await offer(withOffer);
    await product(market, withBoth);
    await offer(withBoth);
    await product(other, elsewhere);
    expect(await ask([withProduct, withOffer, withBoth, without, elsewhere])).toEqual(
      ok(new Set([withOffer, withProduct, withBoth])),
    );
    expect(await ask([])).toEqual(ok(new Set()));
  });

  it('does not count a discarded product or a deleted Offer', async () => {
    const [discarded, deleted] = [seller(), seller()];
    const productId = await product(market, discarded);
    const offerId = await offer(deleted);
    await owner.query(
      `UPDATE catalog.products SET status = 'discarded', discarded_at = now()
         WHERE market_id = $1 AND id = $2`,
      [market.marketId, productId],
    );
    await owner.query(
      `UPDATE catalog.offers SET status = 'deleted', deleted_at = now()
         WHERE market_id = $1 AND id = $2`,
      [market.marketId, offerId],
    );
    expect(await ask([discarded, deleted])).toEqual(ok(new Set()));
  });

  it('answers when a seller first had a product on sale, also one deleted since (4.2)', async () => {
    const [two, draft] = [seller(), seller()];
    const [later, first] = [await offer(two), await offer(two)];
    await offer(draft);
    const published = (id: string, at: string, gone: boolean) =>
      owner.query(
        `UPDATE catalog.offers SET first_published_at = $3
           ${gone ? ", status = 'deleted', deleted_at = now()" : ''} WHERE market_id = $1 AND id = $2`,
        [market.marketId, id, at],
      );
    await published(later, '2026-11-02T00:00:00Z', false);
    await published(first, '2026-11-01T00:00:00Z', true);
    const read = (sellerIds: readonly string[], target = market) =>
      firstOnSale.execute(testCallContext(target, 'system'), { sellerIds });
    expect(await read([two, draft, seller()])).toEqual(
      ok(new Map([[two, Temporal.Instant.from('2026-11-01T00:00:00Z')]])),
    );
    expect(await read([two], other)).toEqual(ok(new Map()));
    expect(await read([])).toEqual(ok(new Map()));
    expect(await read(['nope'])).toMatchObject({ error: { code: 'validation.failed' } });
  });

  it('refuses a bad id, more than 200 ids and a human actor', async () => {
    expect(await ask(['nope'])).toMatchObject({ error: { code: 'validation.failed' } });
    expect(await ask(Array.from({ length: 201 }, () => uuid7()))).toMatchObject({
      error: { code: 'batch.too-large' },
    });
    const admin = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
    );
    expect(await ask([uuid7()], admin)).toMatchObject({ error: { code: 'access.denied' } });
  });
});
