import { createHash } from 'node:crypto';
import { ok, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { PrismaSeoImageStore } from '../../src/modules/storefront/infrastructure/prisma-seo-image.store';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The SEO image tables (SEO tab, phase 1) as the application role, in both Market fixtures: an
// image and its files are written once, one Market never sees another's, the newest icon choice
// wins, and the table CHECKs hold (kind, object key built from id and size, closed size codes).

let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));

describe.each(TEST_MARKETS)('SEO images in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let persistence: Persistence;
  let sql: Client;
  let store: PrismaSeoImageStore;

  beforeAll(async () => {
    persistence = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    store = new PrismaSeoImageStore(persistence.service);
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

  const newImage = (id: string, kind: 'share' | 'icon') => ({
    id: id as Id<'SeoImage'>,
    kind,
    uploaderAccountId: uuid7() as Id<'Account'>,
    width: kind === 'share' ? 1200 : 512,
    height: kind === 'share' ? 630 : 512,
    uploadedBytes: 5000,
    createdAt: Temporal.Instant.from('2026-12-17T00:00:00Z'),
    renditions: (kind === 'share'
      ? (['share'] as const)
      : (['favicon-ico', 'icon-512'] as const)
    ).map((size) => ({
      size,
      objectKey: `seo-images/${id}/${size}`,
      sha256: createHash('sha256').update(`${id}${size}`).digest(),
      byteSize: 1000,
      width: 512,
      height: 512,
    })),
  });

  it('stores an image with its files and reads it back in its own Market only', async () => {
    const id = uuid7();
    await inUnit(market, () => store.insert(market, newImage(id, 'icon')));
    expect(await inUnit(market, () => store.kindOf(market, id))).toBe('icon');
    expect(await inUnit(other, () => store.kindOf(other, id))).toBeNull();
    const file = await inUnit(market, () =>
      store.rendition(market, id as Id<'SeoImage'>, 'favicon-ico'),
    );
    expect(file).toMatchObject({ size: 'favicon-ico', objectKey: `seo-images/${id}/favicon-ico` });
    expect(file?.sha256.equals(createHash('sha256').update(`${id}favicon-ico`).digest())).toBe(
      true,
    );
    expect(
      await inUnit(other, () => store.rendition(other, id as Id<'SeoImage'>, 'favicon-ico')),
    ).toBeNull();
    expect(
      await inUnit(market, () => store.rendition(market, id as Id<'SeoImage'>, 'share')),
    ).toBeNull();
  });

  it('keeps the newest icon choice per Market, and a choice without an image means no icon', async () => {
    expect(await inUnit(market, () => store.currentSiteIcon(market))).toBeNull();
    const first = uuid7();
    const second = uuid7();
    for (const id of [first, second]) {
      await inUnit(market, () => store.insert(market, newImage(id, 'icon')));
    }
    const choose = (imageId: string | null, at: string) =>
      inUnit(market, () =>
        store.chooseSiteIcon(market, {
          id: uuid7() as Id<'SiteIconChoice'>,
          imageId: imageId as Id<'SeoImage'> | null,
          chosenByAccountId: uuid7() as Id<'Account'>,
          chosenAt: Temporal.Instant.from(at),
        }),
      );
    await choose(first, '2026-12-17T00:00:01Z');
    expect(await inUnit(market, () => store.currentSiteIcon(market))).toBe(first);
    await choose(second, '2026-12-17T00:00:02Z');
    expect(await inUnit(market, () => store.currentSiteIcon(market))).toBe(second);
    expect(await inUnit(other, () => store.currentSiteIcon(other))).toBeNull();
    await choose(null, '2026-12-17T00:00:03Z');
    expect(await inUnit(market, () => store.currentSiteIcon(market))).toBeNull();
  });

  it('refuses an unknown kind, a bad object key and an unknown size code', async () => {
    const id = uuid7();
    await expect(
      sql.query(
        `INSERT INTO storefront.seo_images
           (market_id, tenant_id, id, kind, uploader_account_id, pixel_width, pixel_height, byte_size, created_at)
         VALUES ($1, $2, $3, 'banner', $4, 1, 1, 1, now())`,
        [market.marketId, market.tenantId, id, uuid7()],
      ),
    ).rejects.toThrow();
    await inUnit(market, () => store.insert(market, newImage(id, 'share')));
    const insert = (size: string, key: string) =>
      sql.query(
        `INSERT INTO storefront.seo_image_renditions
           (market_id, tenant_id, image_id, size_code, object_key, sha256, byte_size, pixel_width, pixel_height)
         VALUES ($1, $2, $3, $4, $5, $6, 1, 1, 1)`,
        [
          market.marketId,
          market.tenantId,
          id,
          size,
          key,
          createHash('sha256').update('x').digest(),
        ],
      );
    await expect(insert('icon-48', 'seo-images/other/icon-48')).rejects.toThrow();
    await expect(insert('huge', `seo-images/${id}/huge`)).rejects.toThrow();
  });
});
