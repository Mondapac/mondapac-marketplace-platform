import { createHash } from 'node:crypto';
import { ok, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { PrismaSlideImageStore } from '../../src/modules/storefront/infrastructure/prisma-slide-image.store';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The slide image library tables (F9) as the application role, in both Market fixtures: an image
// and its renditions are written once, one Market never sees another's, and the table CHECKs hold
// (object keys built from id and size, closed size codes).

let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));

describe.each(TEST_MARKETS)('slide image library in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let persistence: Persistence;
  let sql: Client;
  let store: PrismaSlideImageStore;

  beforeAll(async () => {
    persistence = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    store = new PrismaSlideImageStore(persistence.service);
  });
  afterAll(async () => {
    await sql.end();
    await persistence.close();
  });

  const inUnit = <T>(target: typeof market, work: () => Promise<T>) =>
    persistence.unitOfWork
      .run(target, async () => ok(await work()))
      .then((r) => {
        if (!r.ok) throw new Error('refused');
        return r.value;
      });

  const newImage = (id: string, hasMobile: boolean) => ({
    id: id as Id<'SlideImage'>,
    uploaderAccountId: uuid7() as Id<'Account'>,
    hasMobile,
    width: 1920,
    height: 720,
    uploadedBytes: 5000,
    createdAt: Temporal.Instant.from('2026-11-06T00:00:00Z'),
    renditions: (hasMobile
      ? (['desktop', 'desktop-small', 'mobile', 'mobile-small'] as const)
      : (['desktop', 'desktop-small'] as const)
    ).map((size) => ({
      size,
      format: 'jpeg' as const,
      objectKey: `slide-images/${id}/${size}`,
      sha256: createHash('sha256').update(`${id}${size}`).digest(),
      byteSize: 1000,
      width: 960,
      height: 360,
    })),
  });

  it('stores an image with its renditions and reads it back in its own Market only', async () => {
    const id = uuid7();
    await inUnit(market, () => store.insert(market, newImage(id, true)));
    const mine = await inUnit(market, () => store.existing(market, [id, uuid7()]));
    expect([...mine.entries()]).toEqual([[id, { hasMobile: true, popup: null }]]);
    const theirs = await inUnit(other, () => store.existing(other, [id]));
    expect(theirs.size).toBe(0);
    const rendition = await inUnit(market, () =>
      store.rendition(market, id as Id<'SlideImage'>, 'mobile'),
    );
    expect(rendition).toMatchObject({
      size: 'mobile',
      objectKey: `slide-images/${id}/mobile`,
      byteSize: 1000,
    });
    expect(rendition?.sha256.equals(createHash('sha256').update(`${id}mobile`).digest())).toBe(
      true,
    );
    expect(
      await inUnit(other, () => store.rendition(other, id as Id<'SlideImage'>, 'mobile')),
    ).toBeNull();
    expect(
      await inUnit(market, () => store.rendition(market, id as Id<'SlideImage'>, 'desktop-small')),
    ).not.toBeNull();
  });

  it('stores a WebP and an AVIF beside the JPEG, and answers the JPEG when a format is missing', async () => {
    const id = uuid7();
    const base = newImage(id, false);
    const extra = (['webp', 'avif'] as const).flatMap((format) =>
      base.renditions
        .filter((r) => r.size === 'desktop')
        .map((r) => ({ ...r, format, objectKey: `slide-images/${id}/${r.size}-${format}` })),
    );
    await inUnit(market, () =>
      store.insert(market, { ...base, renditions: [...base.renditions, ...extra] }),
    );
    const image = id as Id<'SlideImage'>;
    const webp = await inUnit(market, () => store.rendition(market, image, 'desktop', 'webp'));
    expect(webp).toMatchObject({ format: 'webp', objectKey: `slide-images/${id}/desktop-webp` });
    const avif = await inUnit(market, () => store.rendition(market, image, 'desktop', 'avif'));
    expect(avif?.format).toBe('avif');
    // desktop-small has no WebP: the JPEG of that size comes back.
    const fallback = await inUnit(market, () =>
      store.rendition(market, image, 'desktop-small', 'webp'),
    );
    expect(fallback).toMatchObject({
      format: 'jpeg',
      objectKey: `slide-images/${id}/desktop-small`,
    });
    // The key must carry the format: a WebP row under the JPEG key is refused.
    await expect(
      sql.query(
        `INSERT INTO storefront.slide_image_renditions
           (market_id, tenant_id, image_id, size_code, format_code, object_key, sha256, byte_size, pixel_width, pixel_height)
         VALUES ($1, $2, $3, 'desktop-small', 'webp', $4, $5, 1, 1, 1)`,
        [
          market.marketId,
          market.tenantId,
          id,
          `slide-images/${id}/desktop-small`,
          createHash('sha256').update('x').digest(),
        ],
      ),
    ).rejects.toThrow();
    await expect(
      sql.query(
        `INSERT INTO storefront.slide_image_renditions
           (market_id, tenant_id, image_id, size_code, format_code, object_key, sha256, byte_size, pixel_width, pixel_height)
         VALUES ($1, $2, $3, 'desktop-small', 'gif', $4, $5, 1, 1, 1)`,
        [
          market.marketId,
          market.tenantId,
          id,
          `slide-images/${id}/desktop-small-gif`,
          createHash('sha256').update('x').digest(),
        ],
      ),
    ).rejects.toThrow();
  });

  it('lists the images of its own Market, newest first, from a cursor', async () => {
    const ids = [uuid7(), uuid7(), uuid7()];
    for (const id of ids) {
      await inUnit(market, () => store.insert(market, newImage(id, id === ids[1])));
    }
    await inUnit(other, () => store.insert(other, newImage(uuid7(), false)));
    const list = (target: typeof market, before: string | null, limit: number) =>
      inUnit(target, () =>
        store.list(target, { before: before as Id<'SlideImage'> | null, limit, shape: null }),
      );
    const newest = await list(market, null, 2);
    expect(newest.map(({ id }) => id)).toEqual([ids[2], ids[1]]);
    expect(newest[1]).toMatchObject({ hasMobile: true, width: 1920, height: 720 });
    expect(newest[1]?.createdAt.toString()).toBe('2026-11-06T00:00:00Z');
    expect((await list(market, ids[1]!, 1)).map(({ id }) => id)).toEqual([ids[0]]);
    expect((await list(other, null, 50)).some(({ id }) => ids.includes(id))).toBe(false);
  });

  it('keeps the size of a popup picture, and lists the pictures of one shape', async () => {
    const ids = [uuid7(), uuid7(), uuid7()];
    const [plain, tall, whole] = ids as [string, string, string];
    await inUnit(market, () => store.insert(market, newImage(plain, false)));
    await inUnit(market, () => store.insert(market, newImage(tall, true)));
    const base = newImage(whole, false);
    const size = { width: 1200, height: 900 };
    await inUnit(market, () =>
      store.insert(market, {
        ...base,
        popup: size,
        renditions: [
          ...base.renditions,
          ...(['popup', 'popup-small'] as const).map((name) => ({
            ...base.renditions[0]!,
            size: name,
            objectKey: `slide-images/${whole}/${name}`,
          })),
        ],
      }),
    );
    const facts = await inUnit(market, () => store.existing(market, ids));
    expect(facts.get(whole)).toEqual({ hasMobile: false, popup: size });
    expect(facts.get(tall)).toEqual({ hasMobile: true, popup: null });
    expect(
      await inUnit(market, () =>
        store.rendition(market, whole as Id<'SlideImage'>, 'popup-small', 'webp'),
      ),
    ).toMatchObject({ size: 'popup-small', format: 'jpeg' });
    const listed = async (shape: 'popup' | 'mobile' | 'wide') =>
      (await inUnit(market, () => store.list(market, { before: null, limit: 50, shape })))
        .map(({ id }) => id)
        .filter((id) => ids.includes(id));
    expect(await listed('popup')).toEqual([whole]);
    expect(await listed('mobile')).toEqual([tall]);
    expect(await listed('wide')).toEqual(
      ids
        .filter((each) => each !== whole && each !== tall)
        .sort()
        .reverse(),
    );
    // Both sides of the size or neither.
    await expect(
      sql.query(
        `INSERT INTO storefront.slide_images
           (market_id, tenant_id, id, uploader_account_id, has_mobile, pixel_width, pixel_height, popup_width, byte_size, created_at)
         VALUES ($1, $2, $3, $3, false, 1, 1, 1200, 1, now())`,
        [market.marketId, market.tenantId, uuid7()],
      ),
    ).rejects.toThrow('slide_images_popup_size_check');
  });

  it('answers an empty map for no ids', async () => {
    expect((await inUnit(market, () => store.existing(market, []))).size).toBe(0);
  });

  it('refuses an object key that is not built from the image id and size', async () => {
    const id = uuid7();
    await inUnit(market, () => store.insert(market, newImage(id, false)));
    await expect(
      sql.query(
        `INSERT INTO storefront.slide_image_renditions
           (market_id, tenant_id, image_id, size_code, object_key, sha256, byte_size, pixel_width, pixel_height)
         VALUES ($1, $2, $3, 'mobile', 'slide-images/other/mobile', $4, 1, 1, 1)`,
        [market.marketId, market.tenantId, id, createHash('sha256').update('x').digest()],
      ),
    ).rejects.toThrow();
    await expect(
      sql.query(
        `INSERT INTO storefront.slide_image_renditions
           (market_id, tenant_id, image_id, size_code, object_key, sha256, byte_size, pixel_width, pixel_height)
         VALUES ($1, $2, $3, 'huge', $4, $5, 1, 1, 1)`,
        [
          market.marketId,
          market.tenantId,
          id,
          `slide-images/${id}/huge`,
          createHash('sha256').update('x').digest(),
        ],
      ),
    ).rejects.toThrow();
  });
});
