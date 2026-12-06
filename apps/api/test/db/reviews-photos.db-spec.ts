import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { reviewPhotoObjectKey } from '../../src/modules/reviews/domain/review-photos';
import { PrismaReviewPhotoRepository } from '../../src/modules/reviews/infrastructure/prisma-review-photo.repository';
import { PrismaReviewRepository } from '../../src/modules/reviews/infrastructure/prisma-review.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// Reviews v2 phase 6 photos on the real tables, in both Market fixtures: the table refuses what the
// application never writes (a key it did not build, a status out of step with its time, a photo of
// a review that is not there), the app role may change only the status, and the repository serves
// only active photos, of published reviews to the public, marks photos leaving by photo, review or
// account, and lets the sweep delete only leaving rows. All rows are synthetic mock data made here.

const NO_PRIVILEGE = '42501';

describe.each(TEST_MARKETS)('reviews photos in market %s (database)', (code) => {
  const market = marketOf(code);
  const clock = new FixedClock(Temporal.Instant.from('2026-12-07T02:00:00Z'));
  const ids = new UuidV7IdGenerator(clock);

  let db: Persistence;
  let sql: Client;
  let owner: Client;
  let repo: PrismaReviewPhotoRepository;
  let reviews: PrismaReviewRepository;

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await sql.connect();
    await owner.connect();
    repo = new PrismaReviewPhotoRepository(db.service);
    reviews = new PrismaReviewRepository(db.service);
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
    await owner.end();
  });

  const rows = async (text: string, values: unknown[] = []) =>
    (await owner.query(text, values)).rows as Record<string, unknown>[];
  const unit = <T>(work: () => Promise<T>) =>
    db.unitOfWork.run(market, async () => ok(await work()));

  /** A review made straight in the table (mock data). */
  async function review(
    over: { productId?: Id<'Product'>; accountId?: Id<'Account'>; status?: string } = {},
  ): Promise<{ id: Id<'ProductReview'>; publicId: string }> {
    const status = over.status ?? 'published';
    const inserted = await rows(
      `INSERT INTO reviews.product_reviews
         (id, market_id, tenant_id, account_id, product_id, offer_id, seller_id, last_seller_order_id,
          rating, title, body, locale, anonymous, status, created_at, published_at, last_purchase_at)
       VALUES ($1, $2, 'default', $3, $4, $5, $6, $7, 5, 'Mock', 'Mock review text', 'en', false,
               $8, $9, CASE WHEN $8 = 'published' THEN $9::timestamptz END, $9)
       RETURNING id, public_id`,
      [
        ids.next<'ProductReview'>(),
        market.marketId,
        over.accountId ?? ids.next<'Account'>(),
        over.productId ?? ids.next<'Product'>(),
        ids.next<'Offer'>(),
        ids.next<'Seller'>(),
        ids.next<'SellerOrder'>(),
        status,
        // Long ago: the dashboard count of reviews-core compares the reviews published around now.
        new Date('2020-01-15T10:00:00Z'),
      ],
    );
    return {
      id: inserted[0]!.id as Id<'ProductReview'>,
      publicId: inserted[0]!.public_id as string,
    };
  }

  async function photo(reviewId: Id<'ProductReview'>) {
    clock.advance(Temporal.Duration.from({ seconds: 1 }));
    const id = ids.next<'ReviewPhoto'>();
    const result = await unit(() =>
      repo.insert(market, {
        id,
        reviewId,
        width: 1280,
        height: 960,
        largeKey: reviewPhotoObjectKey(market.marketId, id, 'large'),
        thumbKey: reviewPhotoObjectKey(market.marketId, id, 'thumb'),
        largeBytes: 120_000,
        createdAt: clock.now(),
      }),
    );
    if (!result.ok) throw new Error('insert failed');
    return result.value;
  }

  const rawInsert = (client: Client, values: Record<string, unknown>) => {
    const id = (values.id as string | undefined) ?? ids.next<'ReviewPhoto'>();
    const marketId = (values.market_id as string | undefined) ?? market.marketId;
    return client.query(
      `INSERT INTO reviews.review_photos
         (id, market_id, tenant_id, review_id, status, width, height, large_key, thumb_key,
          large_bytes, created_at, deleting_at)
       VALUES ($1, $2, 'default', $3, $4, 1280, 960, $5, $6, 1000, now(), $7)`,
      [
        id,
        marketId,
        values.review_id,
        values.status ?? 'active',
        values.large_key ?? `review-photos/${marketId}/${id}/large`,
        values.thumb_key ?? `review-photos/${marketId}/${id}/thumb`,
        values.deleting_at ?? null,
      ],
    );
  };

  it('refuses a key the code did not build, a status out of step with its time, and an orphan', async () => {
    const parent = await review();
    const other = ids.next<'ReviewPhoto'>();
    await expect(
      rawInsert(sql, { review_id: parent.id, large_key: '../etc/passwd' }),
    ).rejects.toThrow(/review_photos_large_key_check/);
    await expect(
      rawInsert(sql, {
        review_id: parent.id,
        thumb_key: `review-photos/${market.marketId}/${other}/thumb`,
      }),
    ).rejects.toThrow(/review_photos_thumb_key_check/);
    await expect(rawInsert(sql, { review_id: parent.id, status: 'deleting' })).rejects.toThrow(
      /review_photos_status_check/,
    );
    await expect(
      rawInsert(sql, { review_id: parent.id, status: 'active', deleting_at: new Date() }),
    ).rejects.toThrow(/review_photos_status_check/);
    await expect(rawInsert(sql, { review_id: parent.id, status: 'gone' })).rejects.toThrow(
      /review_photos_status_check/,
    );
    // A photo of a review that is not there, or of another Market's review, has no parent.
    await expect(rawInsert(sql, { review_id: ids.next<'ProductReview'>() })).rejects.toMatchObject({
      code: '23503',
    });
    await expect(
      rawInsert(sql, { review_id: parent.id, market_id: otherMarketOf(code) }),
    ).rejects.toMatchObject({ code: '23503' });
  });

  it('lets the app change only the status, and keeps a review that still has photos', async () => {
    const parent = await review();
    const added = await photo(parent.id);
    expect(added.status).toBe('active');
    expect(added.publicId).toMatch(/^[0-9a-f-]{36}$/);
    await expect(
      sql.query('UPDATE reviews.review_photos SET large_key = large_key WHERE id = $1', [added.id]),
    ).rejects.toMatchObject({ code: NO_PRIVILEGE });
    await expect(
      sql.query('UPDATE reviews.review_photos SET review_id = review_id WHERE id = $1', [added.id]),
    ).rejects.toMatchObject({ code: NO_PRIVILEGE });
    await expect(
      sql.query('UPDATE reviews.review_photos SET public_id = gen_random_uuid() WHERE id = $1', [
        added.id,
      ]),
    ).rejects.toMatchObject({ code: NO_PRIVILEGE });
    await expect(
      owner.query('DELETE FROM reviews.product_reviews WHERE id = $1', [parent.id]),
    ).rejects.toMatchObject({ code: '23001' });
  });

  it('serves only active photos, and to the public only those of published reviews', async () => {
    const productId = ids.next<'Product'>();
    const shown = await review({ productId });
    const held = await review({ productId, status: 'held' });
    const plain = await review({ productId });
    const first = await photo(shown.id);
    const second = await photo(shown.id);
    const heldPhoto = await photo(held.id);

    const listed = await unit(() =>
      repo.listActiveForReviews(market, [shown.id, held.id, plain.id]),
    );
    if (!listed.ok) throw new Error('list failed');
    expect(listed.value.get(shown.id)!.map((p) => p.id)).toEqual([first.id, second.id]);
    expect(listed.value.get(held.id)!.map((p) => p.id)).toEqual([heldPhoto.id]);
    expect(listed.value.get(plain.id) ?? []).toEqual([]);

    const found = await unit(() => repo.findActiveByPublicId(market, heldPhoto.publicId));
    expect(found).toMatchObject({
      ok: true,
      value: { reviewStatus: 'held', productId, photo: { id: heldPhoto.id } },
    });
    const elsewhere = await db.unitOfWork.run(marketOf(otherMarketOf(code)), async () =>
      ok(await repo.findActiveByPublicId(marketOf(otherMarketOf(code)), first.publicId)),
    );
    expect(elsewhere).toEqual(ok(null));

    expect(await unit(() => repo.countPublishedReviewsWithPhotos(market, productId))).toEqual(
      ok(1),
    );
    const strip = await unit(() => repo.listStrip(market, productId, 12));
    expect(strip).toEqual(
      ok([
        { publicId: second.publicId, reviewPublicId: shown.publicId, width: 1280, height: 960 },
        { publicId: first.publicId, reviewPublicId: shown.publicId, width: 1280, height: 960 },
      ]),
    );
    expect(await unit(() => repo.listStrip(market, productId, 1))).toMatchObject({
      ok: true,
      value: [{ publicId: second.publicId }],
    });

    // The "With photos" filter of the public list.
    const withPhotos = await unit(() =>
      reviews.listPublishedProductReviews(market, productId, {
        sort: 'recent',
        stars: null,
        withPhotos: true,
        after: null,
        limit: 10,
      }),
    );
    if (!withPhotos.ok) throw new Error('list failed');
    expect(withPhotos.value.map((r) => r.id)).toEqual([shown.id]);
  });

  it('marks photos leaving by photo, review or account, and the sweep deletes only those', async () => {
    const author = ids.next<'Account'>();
    const productId = ids.next<'Product'>();
    const a = await review({ productId, accountId: author });
    const b = await review({ accountId: author });
    const c = await review({ productId });
    const a1 = await photo(a.id);
    const a2 = await photo(a.id);
    const b1 = await photo(b.id);
    const c1 = await photo(c.id);

    expect(await unit(() => repo.markDeleting(market, { photoId: a1.id }, clock.now()))).toEqual(
      ok(1),
    );
    expect(await unit(() => repo.markDeleting(market, { photoId: a1.id }, clock.now()))).toEqual(
      ok(0),
    );
    expect(await unit(() => repo.findActiveByPublicId(market, a1.publicId))).toEqual(ok(null));
    expect(await unit(() => repo.markDeleting(market, { reviewId: a.id }, clock.now()))).toEqual(
      ok(1),
    );
    expect(await unit(() => repo.markDeleting(market, { accountId: author }, clock.now()))).toEqual(
      ok(1),
    );
    // Only the other buyer's review still shows a photo on the product.
    expect(await unit(() => repo.countPublishedReviewsWithPhotos(market, productId))).toEqual(
      ok(1),
    );

    const leaving = await unit(() => repo.listLeaving(market, 200));
    if (!leaving.ok) throw new Error('leaving failed');
    const mine = leaving.value.filter((p) => [a1.id, a2.id, b1.id].includes(p.id));
    expect(mine.map((p) => p.id).sort()).toEqual([a1.id, a2.id, b1.id].sort());
    expect(mine.find((p) => p.id === a1.id)!.keys).toEqual([a1.largeKey, a1.thumbKey]);
    expect(leaving.value.some((p) => p.id === c1.id)).toBe(false);

    // The sweep deletes only leaving rows: an active id passed by mistake stays.
    expect(await unit(() => repo.deleteLeaving(market, [a1.id, a2.id, c1.id]))).toEqual(ok(2));
    const left = await rows('SELECT id, status FROM reviews.review_photos WHERE id = ANY($1)', [
      [a1.id, a2.id, b1.id, c1.id],
    ]);
    expect(left.map((r) => `${String(r.id)}:${String(r.status)}`).sort()).toEqual(
      [`${b1.id}:deleting`, `${c1.id}:active`].sort(),
    );
  });
});
