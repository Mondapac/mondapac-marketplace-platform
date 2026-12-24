import { createHash } from 'node:crypto';
import { Reflector } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import request from 'supertest';
import {
  CATEGORY_IMAGE_STORE,
  categoryImageObjectKey,
} from '../src/modules/catalog/application/ports/category-image.store';
import { PublicCategoryImageController } from '../src/modules/catalog/presentation/public-category-image.controller';
import { RATE_LIMIT_CLASS } from '../src/platform/rate-limit/rate-limit.decorator';
import { MemoryObjectStore } from '../src/platform/storage/disk-object-store';
import { OBJECT_STORE } from '../src/platform/storage/object-store';
import { MemoryCategoryImages } from './support/catalog-category-image-fakes';
import { createTestApp } from './support/test-app';
import { TEST_MARKETS } from './support/test-config';

// GET /catalog/category-images/:market/:imageId/:size over HTTP (panel-site links PR 5): the real
// guards, rate limiter, controller, gate and use case, with the store and the files in memory. The
// SQL is proved in test/db/catalog-category-image.db-spec.ts.

const CATEGORY = '01990000-0000-7000-8000-000000000d01' as Id<'Category'>;
const IMAGE = '01990000-0000-7000-8000-0000000000aa' as Id<'CategoryImage'>;
const UNATTACHED = '01990000-0000-7000-8000-0000000000ab';

describe.each(TEST_MARKETS)('public category pictures over HTTP in market %s', (code) => {
  const jpeg = Buffer.from('jpeg bytes');
  let app: NestExpressApplication;
  let images: MemoryCategoryImages;
  // An `<img>` sends no Market header: the path names it.
  const get = (imageId: string, size = 'medium', market: string = code) =>
    request(app.getHttpServer()).get(`/catalog/category-images/${market}/${imageId}/${size}`);

  beforeEach(async () => {
    images = new MemoryCategoryImages();
    const files = new MemoryObjectStore();
    const renditions = (['thumb', 'medium', 'large'] as const).map((size) => ({
      size,
      objectKey: categoryImageObjectKey(CATEGORY, IMAGE, size),
      sha256: createHash('sha256').update(jpeg).digest(),
      byteSize: jpeg.length,
      width: 8,
      height: 8,
    }));
    for (const { objectKey } of renditions) await files.put(objectKey, jpeg);
    images.rows.set(CATEGORY, {
      status: 'active',
      version: 1,
      image: {
        id: IMAGE,
        categoryId: CATEGORY,
        uploaderAccountId: '01990000-0000-7000-8000-0000000000a1' as Id<'Account'>,
        width: 8,
        height: 8,
        uploadedBytes: 10,
        createdAt: Temporal.Instant.from('2026-12-24T00:00:00Z'),
        renditions,
      },
    });
    ({ app } = await createTestApp({
      override: (builder) =>
        builder
          .overrideProvider(CATEGORY_IMAGE_STORE)
          .useValue(images)
          .overrideProvider(OBJECT_STORE)
          .useValue(files),
    }));
  });
  afterEach(async () => {
    await app.close();
  });

  it.each(['thumb', 'medium', 'large'])(
    'serves the %s size with no session, cached for a year',
    async (size) => {
      const response = await get(IMAGE, size);

      expect(response.status).toBe(200);
      expect(response.headers['content-type']).toBe('image/jpeg');
      expect(response.headers['cache-control']).toBe('public, max-age=31536000, immutable');
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.headers['content-security-policy']).toContain('sandbox');
      expect(response.headers['cross-origin-resource-policy']).toBe('cross-origin');
      expect(response.headers['set-cookie']).toBeUndefined();
      expect((response.body as Buffer).equals(jpeg)).toBe(true);
    },
  );

  it('answers one 404, never cached, for a picture no live category has', async () => {
    const unattached = await get(UNATTACHED);
    const size = await get(IMAGE, 'large.webp');
    images.rows.get(CATEGORY)!.status = 'hidden';
    const hidden = await get(IMAGE);

    for (const response of [unattached, size, hidden]) {
      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({ code: 'category-image.not-found' });
      expect(response.headers['cache-control']).toBe('no-store');
    }
  });

  it('is counted in the public-media rate-limit class, like the brand pictures', () => {
    expect(new Reflector().get(RATE_LIMIT_CLASS, PublicCategoryImageController)).toBe(
      'public-media',
    );
  });
});
