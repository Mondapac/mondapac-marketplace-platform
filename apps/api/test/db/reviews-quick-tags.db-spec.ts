import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { PrismaReviewRepository } from '../../src/modules/reviews/infrastructure/prisma-review.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { TEST_MARKETS } from '../support/test-config';
import { createPersistence, marketOf, type Persistence } from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// Reviews v2 phase 3 quick tags on the real tables, in both Market fixtures: the column refuses
// what the application never writes (more than eight tags, a null, a malformed code), the app role
// may change only the tags, the summary rebuild counts the published tags of a product into
// `tag_counts` (and empties them when the last tag goes), and the public list filters by a tag.
// All rows are synthetic mock data made here.

describe.each(TEST_MARKETS)('reviews quick tags in market %s (database)', (code) => {
  const market = marketOf(code);
  const clock = new FixedClock(Temporal.Instant.from('2026-12-06T10:00:00Z'));
  const ids = new UuidV7IdGenerator(clock);

  let db: Persistence;
  let sql: Client;
  let owner: Client;
  let repo: PrismaReviewRepository;

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await sql.connect();
    await owner.connect();
    repo = new PrismaReviewRepository(db.service);
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
    await owner.end();
  });

  const rows = async (text: string, values: unknown[] = []) =>
    (await owner.query(text, values)).rows as Record<string, unknown>[];

  /** A review made straight in the table (mock data), returning its id. */
  async function review(productId: Id<'Product'>, tags: string[], status = 'published') {
    const inserted = await rows(
      `INSERT INTO reviews.product_reviews
         (id, market_id, tenant_id, account_id, product_id, offer_id, seller_id, last_seller_order_id,
          rating, title, body, locale, anonymous, status, created_at, published_at, last_purchase_at,
          tags)
       VALUES ($1, $2, 'default', $3, $4, $5, $6, $7, 5, 'Mock', 'Mock review text', 'en', false,
               $8, now(), CASE WHEN $8 = 'published' THEN now() END, now(), $9)
       RETURNING id`,
      [
        ids.next<'ProductReview'>(),
        market.marketId,
        ids.next<'Account'>(),
        productId,
        ids.next<'Offer'>(),
        ids.next<'Seller'>(),
        ids.next<'SellerOrder'>(),
        status,
        tags,
      ],
    );
    return inserted[0]!.id as string;
  }
  const rebuild = (productId: Id<'Product'>) =>
    db.unitOfWork.run(market, async () =>
      ok(await repo.rebuildSummaries(market, { products: [productId], sellers: [] }, clock.now())),
    );
  const counts = async (productId: Id<'Product'>) =>
    db.unitOfWork.run(market, async () => ok(await repo.readTagCounts(market, productId)));

  it('refuses more than eight tags, a null and a malformed code', async () => {
    const productId = ids.next<'Product'>();
    await expect(
      review(productId, ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9']),
    ).rejects.toThrow(/product_reviews_tags_check/);
    await expect(review(productId, ['fresh', null as unknown as string])).rejects.toThrow(
      /product_reviews_tags_check/,
    );
    await expect(review(productId, ['Fresh tag'])).rejects.toThrow(/product_reviews_tags_check/);
    expect(await review(productId, [])).toBeTruthy();
  });

  it('lets the app role change only the tags, and only rebuild the counts', async () => {
    const productId = ids.next<'Product'>();
    const id = await review(productId, ['fresh']);
    await sql.query('UPDATE reviews.product_reviews SET tags = $1 WHERE id = $2', [
      ['damaged'],
      id,
    ]);
    await expect(
      sql.query(
        `UPDATE reviews.tag_counts SET count = 9 WHERE market_id = $1 AND product_id = $2`,
        [market.marketId, productId],
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it('counts the published tags of a product and empties them with the last tag', async () => {
    const productId = ids.next<'Product'>();
    const first = await review(productId, ['fresh', 'damaged']);
    await review(productId, ['fresh']);
    await review(productId, ['fresh'], 'held');
    await rebuild(productId);
    const counted = await counts(productId);
    expect(counted.ok && [...counted.value].sort((a, b) => a.tag.localeCompare(b.tag))).toEqual([
      { tag: 'damaged', count: 1 },
      { tag: 'fresh', count: 2 },
    ]);
    // A second rebuild with nothing changed writes nothing.
    const again = await rebuild(productId);
    expect(again).toEqual({ ok: true, value: 0 });
    await rows("UPDATE reviews.product_reviews SET tags = '{}' WHERE product_id = $1", [productId]);
    await rebuild(productId);
    expect(await counts(productId)).toEqual({ ok: true, value: [] });
    expect(first).toBeTruthy();
  });

  it('lists only the reviews carrying a tag', async () => {
    const productId = ids.next<'Product'>();
    await review(productId, ['fresh', 'damaged']);
    await review(productId, ['fresh']);
    await review(productId, []);
    const page = (tag: string | null) =>
      db.unitOfWork.run(market, async () =>
        ok(
          await repo.listPublishedProductReviews(market, productId, {
            sort: 'recent',
            stars: null,
            tag,
            after: null,
            limit: 10,
          }),
        ),
      );
    const damaged = await page('damaged');
    expect(damaged.ok && damaged.value.map((r) => r.tags)).toEqual([['fresh', 'damaged']]);
    const fresh = await page('fresh');
    expect(fresh.ok && fresh.value).toHaveLength(2);
    const all = await page(null);
    expect(all.ok && all.value).toHaveLength(3);
  });
});
