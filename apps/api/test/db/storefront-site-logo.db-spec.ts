import { createHash } from 'node:crypto';
import { ok, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { PrismaSiteLogoStore } from '../../src/modules/storefront/infrastructure/prisma-site-logo.store';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The site logo tables (storefront settings, Logo tab) as the application role, in both Market
// fixtures: pictures and settings versions are written once, one Market never sees another's, a
// second save of one version is refused, and the table CHECKs hold.

let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));

describe.each(TEST_MARKETS)('site logo in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let persistence: Persistence;
  let sql: Client;
  let store: PrismaSiteLogoStore;

  beforeAll(async () => {
    persistence = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    store = new PrismaSiteLogoStore(persistence.service);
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

  const newImage = (id: string, slot: 'main' | 'mark' | 'footer') => ({
    id: id as Id<'SiteLogoImage'>,
    slot,
    uploaderAccountId: uuid7() as Id<'Account'>,
    width: 320,
    height: 80,
    uploadedBytes: 5000,
    createdAt: Temporal.Instant.from('2026-12-17T00:00:00Z'),
    renditions: (['png', 'webp', 'avif'] as const).map((format) => ({
      size: 'h80' as const,
      format,
      objectKey: `site-logos/${id}/h80${format === 'png' ? '' : `-${format}`}`,
      sha256: createHash('sha256').update(`${id}${format}`).digest(),
      byteSize: 1000,
      width: 320,
      height: 80,
    })),
  });

  it('stores a picture and reads its facts and renditions in its own Market only', async () => {
    const id = uuid7();
    await inUnit(market, () => store.insertImage(market, newImage(id, 'main')));
    const mine = await inUnit(market, () => store.images(market, [id, uuid7()]));
    expect([...mine.entries()]).toEqual([[id, { slot: 'main', width: 320, height: 80 }]]);
    expect((await inUnit(other, () => store.images(other, [id]))).size).toBe(0);
    const image = id as Id<'SiteLogoImage'>;
    const avif = await inUnit(market, () => store.rendition(market, image, 'h80', 'avif'));
    expect(avif).toMatchObject({ format: 'avif', objectKey: `site-logos/${id}/h80-avif` });
    const png = await inUnit(market, () => store.rendition(market, image, 'h80', 'png'));
    expect(png?.sha256.equals(createHash('sha256').update(`${id}png`).digest())).toBe(true);
    expect(await inUnit(market, () => store.rendition(market, image, 'h40', 'png'))).toBeNull();
    expect(await inUnit(other, () => store.rendition(other, image, 'h80', 'png'))).toBeNull();
  });

  it('keeps settings as insert-only versions, newest first, and refuses a repeated version', async () => {
    const before = await inUnit(market, () => store.latest(market));
    expect(before).toBeNull();
    const main = uuid7();
    const by = uuid7() as Id<'Account'>;
    const at = Temporal.Instant.from('2026-12-17T01:00:00Z');
    const settings = {
      mainImageId: main,
      markImageId: null,
      footerImageId: null,
      footerEnabled: false,
      altText: 'Mondapac',
    };
    expect(
      await inUnit(market, () =>
        store.append(market, { version: 1, settings, changedAt: at, changedBy: by }),
      ),
    ).toBe(true);
    // Another admin saving from the same version loses.
    expect(
      await inUnit(market, () =>
        store.append(market, {
          version: 1,
          settings: { ...settings, altText: 'Other' },
          changedAt: at,
          changedBy: by,
        }),
      ),
    ).toBe(false);
    expect(
      await inUnit(market, () =>
        store.append(market, {
          version: 2,
          settings: { ...settings, mainImageId: null, altText: null },
          changedAt: at,
          changedBy: by,
        }),
      ),
    ).toBe(true);
    const latest = await inUnit(market, () => store.latest(market));
    expect(latest).toMatchObject({ version: 2, settings: { mainImageId: null, altText: null } });
    // Another Market's history (the other fixture's run may have written one) is its own.
    const theirs = await inUnit(other, () => store.latest(other));
    expect(theirs?.settings.altText ?? null).toBeNull();
    expect(theirs?.version ?? 0).toBeLessThanOrEqual(2);
  });

  it('refuses rows that break a table CHECK', async () => {
    const id = uuid7();
    await inUnit(market, () => store.insertImage(market, newImage(id, 'footer')));
    const rendition = (size: string, format: string, key: string) =>
      sql.query(
        `INSERT INTO storefront.site_logo_renditions
           (market_id, tenant_id, image_id, size_code, format_code, object_key, sha256, byte_size, pixel_width, pixel_height)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 1, 1, 1)`,
        [
          market.marketId,
          market.tenantId,
          id,
          size,
          format,
          key,
          createHash('sha256').update('x').digest(),
        ],
      );
    // An unknown size, a JPEG, and a key that does not carry the format.
    await expect(rendition('h99', 'png', `site-logos/${id}/h99`)).rejects.toThrow();
    await expect(rendition('m32', 'jpeg', `site-logos/${id}/m32`)).rejects.toThrow();
    await expect(rendition('m32', 'webp', `site-logos/${id}/m32`)).rejects.toThrow();
    await expect(rendition('m32', 'png', `site-logos/${id}/m32-webp`)).rejects.toThrow();
    await expect(rendition('m32', 'png', `site-logos/${id}/m32`)).resolves.toBeDefined();
    await expect(
      sql.query(
        `INSERT INTO storefront.site_logo_images
           (market_id, tenant_id, id, slot, uploader_account_id, pixel_width, pixel_height, byte_size, created_at)
         VALUES ($1, $2, $3, 'banner', $4, 1, 1, 1, now())`,
        [market.marketId, market.tenantId, uuid7(), uuid7()],
      ),
    ).rejects.toThrow();
    // The footer switch needs a footer picture; a long alt text is refused.
    const settings = (footerEnabled: boolean, footerImage: string | null, alt: string | null) =>
      sql.query(
        `INSERT INTO storefront.site_logo_settings
           (market_id, tenant_id, version, footer_image_id, footer_enabled, alt_text, changed_at, changed_by)
         VALUES ($1, $2, 900, $3, $4, $5, now(), $6)`,
        [market.marketId, market.tenantId, footerImage, footerEnabled, alt, uuid7()],
      );
    await expect(settings(true, null, null)).rejects.toThrow();
    await expect(settings(false, null, 'a'.repeat(126))).rejects.toThrow();
    await expect(settings(false, null, '')).rejects.toThrow();
  });
});
