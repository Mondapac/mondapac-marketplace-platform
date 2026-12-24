import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { MemoryCategoryImages } from '../../../../../test/support/catalog-category-image-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { MemoryObjectStore } from '../../../../platform/storage/disk-object-store';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { CategoryStatus } from '../../domain/platform-category';
import { categoryImageObjectKey } from '../ports/category-image.store';
import { PublicCategoryImageView } from './public-category-image.use-case';

// The public category picture (panel-site links PR 5): only the current picture of a category the
// site shows, by the rules of the live tree; every other case is one identical not-found.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
const cat = (n: number) =>
  `01990000-0000-7000-8000-${String(n).padStart(12, '0')}` as Id<'Category'>;
const IMAGE = '01990000-0000-7000-8000-0000000000aa' as Id<'CategoryImage'>;
const NOT_FOUND = { ok: false, error: { code: 'category-image.not-found' } };
const UNAVAILABLE = { ok: false, error: { code: 'access.unavailable' } };

describe.each(['AU', 'ZZ'] as const)('public category picture in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const anonymous = testCallContext(market, 'anonymous');
  const bytes = Buffer.from('jpeg bytes');
  let images: MemoryCategoryImages;
  let files: MemoryObjectStore;
  let failing: boolean;
  const unitOfWork = {
    run: <T, E>(_m: MarketContext, work: () => Promise<Result<T, E>>) =>
      failing ? Promise.reject(new Error('database down')) : work(),
  } as unknown as UnitOfWork;
  const view = (imageId: unknown = IMAGE, size: unknown = 'medium') =>
    new PublicCategoryImageView(gate, {
      unitOfWork,
      categoryImages: images,
      objectStore: files,
    }).execute(anonymous, { imageId, size });
  const place = (
    n: number,
    status: CategoryStatus,
    parent: number | null = null,
    mergedInto: number | null = null,
  ) =>
    images.rows.set(cat(n), {
      status,
      version: 1,
      image: images.rows.get(cat(n))?.image ?? null,
      parentId: parent === null ? null : cat(parent),
      mergedIntoId: mergedInto === null ? null : cat(mergedInto),
    });

  beforeEach(async () => {
    failing = false;
    images = new MemoryCategoryImages();
    files = new MemoryObjectStore();
    const key = categoryImageObjectKey(cat(1), IMAGE, 'medium');
    images.rows.set(cat(1), {
      status: 'active',
      version: 1,
      image: {
        id: IMAGE,
        categoryId: cat(1),
        uploaderAccountId: '01990000-0000-7000-8000-0000000000a1' as Id<'Account'>,
        width: 8,
        height: 8,
        uploadedBytes: 10,
        createdAt: Temporal.Instant.from('2026-12-24T00:00:00Z'),
        renditions: [
          {
            size: 'medium',
            objectKey: key,
            sha256: createHash('sha256').update(bytes).digest(),
            byteSize: bytes.length,
            width: 8,
            height: 8,
          },
        ],
      },
    });
    await files.put(key, bytes);
  });

  it('answers the JPEG of a live category to a visitor with no session', async () => {
    expect(await view()).toEqual(ok({ bytes, contentType: 'image/jpeg' }));
  });

  it('follows a merged ancestor and passes over an archived one, as the live tree does', async () => {
    place(1, 'active', 2);
    place(2, 'archived', 3);
    place(3, 'merged', null, 4);
    place(4, 'active');
    expect((await view()).ok).toBe(true);

    // The category the merged one went into is hidden: so is everything below.
    place(4, 'hidden');
    expect(await view()).toEqual(NOT_FOUND);
  });

  it.each(['hidden', 'archived', 'merged'] as const)(
    'does not serve the picture of a %s category',
    async (status) => {
      place(1, status, null, status === 'merged' ? 2 : null);
      place(2, 'active');
      expect(await view()).toEqual(NOT_FOUND);
    },
  );

  it('does not serve below a hidden ancestor, a missing one or a loop', async () => {
    place(1, 'active', 2);
    place(2, 'active', 3);
    place(3, 'hidden');
    expect(await view()).toEqual(NOT_FOUND);
    images.rows.delete(cat(3));
    expect(await view()).toEqual(NOT_FOUND);
    place(3, 'archived', 2);
    expect(await view()).toEqual(NOT_FOUND);
  });

  it('is not found for an unknown id or size, a replaced picture and a missing file', async () => {
    expect(await view('01990000-0000-7000-8000-0000000000ab')).toEqual(NOT_FOUND);
    expect(await view('../etc')).toEqual(NOT_FOUND);
    expect(await view(IMAGE, 'zoom')).toEqual(NOT_FOUND);
    expect(await view(IMAGE, null)).toEqual(NOT_FOUND);
    await files.delete(categoryImageObjectKey(cat(1), IMAGE, 'medium'));
    expect(await view()).toEqual(NOT_FOUND);
    images.rows.get(cat(1))!.image = null;
    expect(await view()).toEqual(NOT_FOUND);
  });

  it('is unavailable, never wrong bytes, on a changed file or a database fault', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const key = categoryImageObjectKey(cat(1), IMAGE, 'medium');
    await files.delete(key);
    await files.put(key, Buffer.from('other'));
    expect(await view()).toEqual(UNAVAILABLE);
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
    failing = true;
    expect(await view()).toEqual(UNAVAILABLE);
  });
});
