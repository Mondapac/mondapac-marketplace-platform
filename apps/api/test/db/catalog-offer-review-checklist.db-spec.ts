import { Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { Offer } from '../../src/modules/catalog/domain/offer';
import { Product } from '../../src/modules/catalog/domain/product';
import { simpleProductType } from '../../src/modules/catalog/domain/product-types/simple';
import { PrismaOfferRepository } from '../../src/modules/catalog/infrastructure/prisma-offer.repository';
import { PrismaOfferReviewChecklistStore } from '../../src/modules/catalog/infrastructure/prisma-offer-review-checklist.store';
import { PrismaProductRepository } from '../../src/modules/catalog/infrastructure/prisma-product.repository';
import { TEST_MARKETS } from '../support/test-config';
import { createPersistence, marketOf, type Persistence } from './persistence-support';
import { ownerTestDatabaseUrl } from './test-database';

// Business activities v2, phase 5: the review checklist ticks of a seller's first Offer on
// PostgreSQL, for both Market fixtures: the first-Offer question (an Offer ever published, not
// deleted, other than the one under review), insert-only ticks that keep a tick already stored,
// the Offer and seller foreign key, and the Market scope of every read.

const T0 = Temporal.Instant.from('2026-12-19T00:00:00Z');
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));
const ids = { next: <K extends string>() => uuid7() as Id<K> };

describe.each(TEST_MARKETS)(
  'catalog Offer review checklist store in market %s (database integration)',
  (code) => {
    const market = marketOf(code);
    let persistence: Persistence;
    let owner: Client;
    let products: PrismaProductRepository;
    let offers: PrismaOfferRepository;
    let store: PrismaOfferReviewChecklistStore;
    const seller = { kind: 'seller' as const, accountId: uuid7() as Id<'Account'> };
    const admin = uuid7() as Id<'Account'>;

    beforeAll(async () => {
      persistence = createPersistence();
      owner = new Client({ connectionString: ownerTestDatabaseUrl() });
      await owner.connect();
      products = new PrismaProductRepository(persistence.service);
      offers = new PrismaOfferRepository(persistence.service, ids);
      store = new PrismaOfferReviewChecklistStore(persistence.service);
    });
    afterAll(async () => {
      await owner.end();
      await persistence.close();
    });

    /** A draft Offer of the seller; `status` and `first_published_at` set straight in the table. */
    async function offerOf(
      sellerId: Id<'Seller'>,
      published: { status: string; firstPublished: boolean } | null = null,
    ): Promise<Id<'Offer'>> {
      const product = Product.create({
        id: uuid7() as Id<'Product'>,
        marketId: market.marketId,
        scope: 'PLATFORM',
        sellerId: null,
        handler: simpleProductType,
        familyCode: 'default',
        productCode: `K${uuid7().replaceAll('-', '').slice(-12).toUpperCase()}`,
        variantId: uuid7() as Id<'Variant'>,
        now: T0,
      });
      if (!product.ok) throw new Error(product.error.code);
      const created = Offer.create({
        id: uuid7() as Id<'Offer'>,
        marketId: market.marketId,
        sellerId,
        productId: product.value.state.id,
        sellerSku: `C-${uuid7().slice(-12)}`,
        conditionCode: 'new',
        description: { en: 'Lamb shoulder' },
        now: T0,
      });
      if (!created.ok) throw new Error(created.error.code);
      const added = await persistence.unitOfWork.run(market, async () => {
        await products.add(market, product.value);
        return { ok: true as const, value: await offers.add(market, created.value, seller) };
      });
      if (!added.ok || added.value !== null) throw new Error('add failed');
      const id = created.value.state.id;
      if (published !== null) {
        await owner.query(
          `UPDATE catalog.offers
              SET handling = 'SEALED_ORIGINAL', submitted_at = $3, status = $4,
                  listed = ($4 = 'published'),
                  first_published_at = CASE WHEN $5 THEN $3::timestamptz END,
                  deleted_at = CASE WHEN $4 = 'deleted' THEN $3::timestamptz END
            WHERE market_id = $1 AND id = $2`,
          [code, id, new Date(T0.epochMilliseconds), published.status, published.firstPublished],
        );
      }
      return id;
    }

    const inUnit = <T>(work: () => Promise<T>) =>
      persistence.unitOfWork.run(market, async () => ({ ok: true as const, value: await work() }));

    it('answers whether the seller has another Offer that was ever published', async () => {
      const sellerId = uuid7() as Id<'Seller'>;
      const first = await offerOf(sellerId);
      const has = () => inUnit(() => store.sellerHasPublishedOffer(market, sellerId, first));
      expect(await has()).toEqual({ ok: true, value: false });

      await offerOf(sellerId, { status: 'pending-first-publish', firstPublished: false });
      expect(await has()).toEqual({ ok: true, value: false });
      await offerOf(sellerId, { status: 'deleted', firstPublished: true });
      expect(await has()).toEqual({ ok: true, value: false });
      // The Offer under review itself never counts.
      await owner.query(
        `UPDATE catalog.offers SET handling = 'SEALED_ORIGINAL', submitted_at = $3,
                status = 'published', listed = true, first_published_at = $3
          WHERE market_id = $1 AND id = $2`,
        [code, first, new Date(T0.epochMilliseconds)],
      );
      expect(await has()).toEqual({ ok: true, value: false });

      await offerOf(sellerId, { status: 'published', firstPublished: true });
      expect(await has()).toEqual({ ok: true, value: true });
      // Another seller's published Offer says nothing about this seller.
      const other = uuid7() as Id<'Seller'>;
      const otherFirst = await offerOf(other);
      expect(await inUnit(() => store.sellerHasPublishedOffer(market, other, otherFirst))).toEqual({
        ok: true,
        value: false,
      });
    });

    it('stores ticks once, reads them back, and refuses a tick for another seller', async () => {
      const sellerId = uuid7() as Id<'Seller'>;
      const offerId = await offerOf(sellerId);
      const activityId = uuid7() as Id<'BusinessActivity'>;
      const a = uuid7() as Id<'ActivityChecklistItem'>;
      const b = uuid7() as Id<'ActivityChecklistItem'>;
      const record = (itemIds: readonly Id<'ActivityChecklistItem'>[], at: Temporal.Instant) =>
        inUnit(() =>
          store.recordTicks(market, {
            offerId,
            sellerId,
            ticks: itemIds.map((itemId) => ({ itemId, activityId })),
            by: admin,
            at,
          }),
        );
      await record([a, b], T0);
      await record([a], T0.add({ hours: 1 }));
      await record([], T0);
      const read = await inUnit(() => store.ticksOf(market, offerId));
      expect(read.ok && [...read.value].sort((x, y) => x.itemId.localeCompare(y.itemId))).toEqual(
        [a, b].sort().map((itemId) => ({ itemId, activityId, tickedBy: admin, tickedAt: T0 })),
      );

      await expect(
        inUnit(() =>
          store.recordTicks(market, {
            offerId,
            sellerId: uuid7() as Id<'Seller'>,
            ticks: [{ itemId: uuid7() as Id<'ActivityChecklistItem'>, activityId }],
            by: admin,
            at: T0,
          }),
        ),
      ).rejects.toThrow();
    });

    it("never reads another Market's ticks", async () => {
      const sellerId = uuid7() as Id<'Seller'>;
      const offerId = await offerOf(sellerId);
      await inUnit(() =>
        store.recordTicks(market, {
          offerId,
          sellerId,
          ticks: [
            {
              itemId: uuid7() as Id<'ActivityChecklistItem'>,
              activityId: uuid7() as Id<'BusinessActivity'>,
            },
          ],
          by: admin,
          at: T0,
        }),
      );
      const otherCode = TEST_MARKETS.find((m) => m !== code)!;
      const other = marketOf(otherCode);
      const read = await persistence.unitOfWork.run(other, async () => ({
        ok: true as const,
        value: await store.ticksOf(other, offerId),
      }));
      expect(read).toEqual({ ok: true, value: [] });
    });
  },
);
