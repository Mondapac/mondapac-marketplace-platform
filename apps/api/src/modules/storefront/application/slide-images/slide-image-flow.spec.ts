import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../../test/support/pricing-fakes';
import { IMAGE_BUSY_RETRY_SECONDS } from '../../../../platform/images/image-pipeline';
import { MemoryObjectStore } from '../../../../platform/storage/disk-object-store';
import type { SlideImageProcessor } from '../ports/slide-image-processor';
import type { StorefrontDependencies } from '../storefront-dependencies';
import { MemorySlideImageStore } from './memory-slide-image-store';
import {
  listSlideImages,
  readSlideImage,
  SLIDE_IMAGES_PER_PAGE,
  uploadSlideImage,
} from './slide-image-flow';

// The slide image library flow (F9) on both Market fixtures, with a fake picture processor.

const T0 = Temporal.Instant.from('2026-11-06T00:00:00Z');
const b64 = (text: string) => Buffer.from(text).toString('base64');

describe.each([
  ['AU', 'ZZ'],
  ['ZZ', 'AU'],
] as const)('slide images in market %s (other market %s)', (code, otherCode) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(otherCode, 'default');
  const clock = new FixedClock(T0);
  const account = (() => {
    const parsed = parseId(`01990000-0000-7000-8000-0000000000ed`);
    if (!parsed.ok) throw new Error('bad id');
    return parsed.value as Id<'Account'>;
  })();
  const contextIn = (target: MarketContext, population: 'admin' | 'seller' = 'admin') =>
    testCallContext(
      target,
      testAuthenticatedActor(target, {
        population,
        accountId: account,
        sessionId: account as unknown as Id<'Session'>,
        sellerId:
          population === 'seller' ? ('01990000-0000-7000-8000-000000000051' as Id<'Seller'>) : null,
      }),
      `img-${target.marketId.toLowerCase()}-abcdef`,
    );

  let store: MemorySlideImageStore;
  let objects: MemoryObjectStore;
  let audit: string[];
  let refusal: 'file.too-small' | 'file.busy' | null;
  let popupSize: { width: number; height: number };
  let forms: string[];
  let deps: StorefrontDependencies;

  const processor: SlideImageProcessor = {
    process: (form, bytes) => {
      if (refusal !== null) return Promise.resolve(err({ code: refusal }));
      forms.push(form);
      const sizes =
        form === 'popup'
          ? (['popup', 'popup-small'] as const)
          : form === 'desktop' || form === 'cover'
            ? (['desktop', 'desktop-small'] as const)
            : (['mobile', 'mobile-small'] as const);
      const { width, height } = form === 'popup' ? popupSize : { width: 1920, height: 720 };
      return Promise.resolve(
        ok(
          // As the pipeline writes them: the JPEG of a size first, then its WebP and AVIF.
          sizes.flatMap((size, index) =>
            (['jpeg', 'webp', 'avif'] as const).map((format) => ({
              size,
              format,
              bytes: Buffer.from(
                `${size}${format === 'jpeg' ? '' : `.${format}`}:${bytes.toString()}`,
              ),
              width: width / (index + 1),
              height: height / (index + 1),
            })),
          ),
        ),
      );
    },
  };

  beforeEach(() => {
    store = new MemorySlideImageStore();
    objects = new MemoryObjectStore();
    audit = [];
    refusal = null;
    popupSize = { width: 1200, height: 900 };
    forms = [];
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      pages: undefined as never,
      stepUp: undefined as never,
      outbox: undefined as never,
      pageTranslations: undefined as never,
      popups: undefined as never,
      showcases: undefined as never,
      sliders: undefined as never,
      siteTargets: undefined as never,
      brands: undefined as never,
      claimTerms: undefined as never,
      offers: undefined as never,
      terms: undefined as never,
      blockedWords: { termsFor: () => [] },
      slides: undefined as never,
      targets: undefined as never,
      areas: undefined as never,
      links: undefined as never,
      slideImages: store,
      imageProcessor: processor,
      objectStore: objects,
      audit: {
        record: (_c: CallContext, entry: { action: string }) => {
          audit.push(entry.action);
          return Promise.resolve();
        },
      },
      ids: new SequenceIdGenerator(clock),
      siteOffers: { describeMany: () => Promise.resolve(new Map()) },
      clock,
    };
  });

  const upload = (input: unknown, context = contextIn(market)) =>
    uploadSlideImage(deps, context, input);

  it('stores every size, the row and one audit entry', async () => {
    const result = await upload({ desktop: b64('wide'), mobile: b64('tall') });
    if (!result.ok) throw new Error('refused');
    expect(result.value).toMatchObject({ hasMobile: true, width: 1920, height: 720 });
    expect([...objects.objects.keys()].sort()).toEqual(
      ['desktop', 'desktop-small', 'mobile', 'mobile-small']
        .flatMap((size) => [size, `${size}-webp`, `${size}-avif`])
        .map((name) => `slide-images/${result.value.imageId}/${name}`)
        .sort(),
    );
    expect(store.images.size).toBe(1);
    expect(audit).toEqual(['storefront.slide-image.upload']);
  });

  it('works with a desktop picture alone', async () => {
    const result = await upload({ desktop: b64('wide') });
    if (!result.ok) throw new Error('refused');
    expect(result.value.hasMobile).toBe(false);
    expect(objects.objects.size).toBe(6);
  });

  it('makes a popup picture whole and cuts the wide one the library shows it by', async () => {
    const result = await upload({ popup: b64('art') });
    if (!result.ok) throw new Error('refused');
    expect(result.value).toMatchObject({ hasPopup: true, hasMobile: false, width: 1920 });
    expect(forms).toEqual(['popup', 'cover']);
    const row = store.images.get(`${market.marketId}:${result.value.imageId}`);
    expect(row).toMatchObject({ popup: { width: 1200, height: 900 }, uploadedBytes: 3 });
    expect(objects.objects.size).toBe(12);
  });

  it('takes a phone picture alone', async () => {
    const result = await upload({ mobile: b64('tall') });
    if (!result.ok) throw new Error('refused');
    expect(result.value).toMatchObject({ hasPopup: false, hasMobile: true });
    expect(forms).toEqual(['phone', 'cover']);
  });

  it.each([
    [1000, 1000, true],
    [1200, 900, true],
    [899, 900, true],
    [1200, 1500, false],
    [1200, 700, false],
  ])('takes a popup picture of %i x %i: %s', async (width, height, taken) => {
    popupSize = { width, height };
    const result = await upload({ popup: b64('art') });
    expect(result.ok ? null : result.error).toEqual(
      taken ? null : { code: 'validation.failed', fields: [{ path: 'popup', code: 'shape' }] },
    );
    expect(store.images.size).toBe(taken ? 1 : 0);
    expect(objects.objects.size).toBe(taken ? 12 : 0);
  });

  it('refuses a popup picture beside another one', async () => {
    expect(await upload({ popup: b64('art'), desktop: b64('wide') })).toEqual(
      err({ code: 'validation.failed', fields: [{ path: 'desktop', code: 'not-allowed' }] }),
    );
  });

  it('refuses a caller who is not an admin', async () => {
    expect(await upload({ desktop: b64('wide') }, contextIn(market, 'seller'))).toEqual(
      err({ code: 'access.denied' }),
    );
    expect(objects.objects.size).toBe(0);
  });

  it('refuses bad bodies without writing anything', async () => {
    for (const input of [
      null,
      [],
      {},
      { desktop: 5 },
      { desktop: '***' },
      { desktop: b64('a'), x: 1 },
    ]) {
      const result = await upload(input);
      expect(result.ok ? 'allowed' : result.error.code).toBe('validation.failed');
    }
    expect(objects.objects.size).toBe(0);
    expect(store.images.size).toBe(0);
  });

  it('passes the picture refusals through and maps a busy pipeline to unavailable with a wait', async () => {
    refusal = 'file.too-small';
    expect(await upload({ desktop: b64('wide') })).toEqual(err({ code: 'file.too-small' }));
    refusal = 'file.busy';
    expect(await upload({ desktop: b64('wide') })).toEqual(
      err({ code: 'access.unavailable', retryAfterSeconds: IMAGE_BUSY_RETRY_SECONDS }),
    );
    expect(objects.objects.size).toBe(0);
  });

  it('removes the files when the row cannot be saved', async () => {
    store.insert = () => Promise.reject(new Error('db down'));
    expect(await upload({ desktop: b64('wide') })).toEqual(err({ code: 'access.unavailable' }));
    expect(objects.objects.size).toBe(0);
  });

  it('reads a rendition in this Market only, and anonymously', async () => {
    const result = await upload({ desktop: b64('wide') });
    if (!result.ok) throw new Error('refused');
    const imageId = result.value.imageId;
    const read = await readSlideImage(deps, testCallContext(market, 'anonymous'), {
      imageId,
      size: 'desktop',
    });
    expect(read).toEqual(ok({ bytes: Buffer.from('desktop:wide'), contentType: 'image/jpeg' }));
    const foreign = await readSlideImage(deps, testCallContext(other, 'anonymous'), {
      imageId,
      size: 'desktop',
    });
    expect(foreign).toEqual(err({ code: 'storefront.slide-image-not-found' }));
  });

  it('reads the WebP and AVIF of a size by the name after a dot', async () => {
    const result = await upload({ desktop: b64('wide') });
    if (!result.ok) throw new Error('refused');
    const imageId = result.value.imageId;
    const anonymous = testCallContext(market, 'anonymous');
    expect(await readSlideImage(deps, anonymous, { imageId, size: 'desktop-small.webp' })).toEqual(
      ok({ bytes: Buffer.from('desktop-small.webp:wide'), contentType: 'image/webp' }),
    );
    expect(await readSlideImage(deps, anonymous, { imageId, size: 'desktop.avif' })).toEqual(
      ok({ bytes: Buffer.from('desktop.avif:wide'), contentType: 'image/avif' }),
    );
    // Only a known format follows the dot.
    const notFound = err({ code: 'storefront.slide-image-not-found' });
    for (const size of ['desktop.gif', 'desktop.', 'desktop.webp.avif', '.webp']) {
      expect(await readSlideImage(deps, anonymous, { imageId, size })).toEqual(notFound);
    }
  });

  it('answers the JPEG for a WebP of an image made before those formats existed', async () => {
    const result = await upload({ desktop: b64('wide') });
    if (!result.ok) throw new Error('refused');
    const imageId = result.value.imageId;
    const image = store.images.get(`${market.marketId}:${imageId}`)!;
    store.images.set(`${market.marketId}:${imageId}`, {
      ...image,
      renditions: image.renditions.filter((r) => r.format === 'jpeg'),
    });
    expect(
      await readSlideImage(deps, testCallContext(market, 'anonymous'), {
        imageId,
        size: 'desktop.webp',
      }),
    ).toEqual(ok({ bytes: Buffer.from('desktop:wide'), contentType: 'image/jpeg' }));
  });

  it('answers not found for a bad id, a bad size or a size that was not made', async () => {
    const result = await upload({ desktop: b64('wide') });
    if (!result.ok) throw new Error('refused');
    const anonymous = testCallContext(market, 'anonymous');
    const notFound = err({ code: 'storefront.slide-image-not-found' });
    expect(await readSlideImage(deps, anonymous, { imageId: 'x', size: 'desktop' })).toEqual(
      notFound,
    );
    expect(
      await readSlideImage(deps, anonymous, { imageId: result.value.imageId, size: 'huge' }),
    ).toEqual(notFound);
    expect(
      await readSlideImage(deps, anonymous, { imageId: result.value.imageId, size: 'mobile' }),
    ).toEqual(notFound);
  });

  it('lists the pictures of this Market, newest first, a page at a time', async () => {
    const ids: string[] = [];
    for (let n = 0; n < SLIDE_IMAGES_PER_PAGE + 1; n += 1) {
      const sent = await upload({ desktop: b64('wide') });
      if (!sent.ok) throw new Error('refused');
      ids.unshift(sent.value.imageId);
    }
    await upload({ desktop: b64('wide') }, contextIn(other));
    const first = await listSlideImages(deps, contextIn(market), { query: {} });
    if (!first.ok) throw new Error('refused');
    expect(first.value.items.map(({ imageId }) => imageId)).toEqual(ids.slice(0, -1));
    expect(first.value.items[0]).toMatchObject({ hasMobile: false, width: 1920, createdAt: T0 });
    expect(first.value.nextBefore).toBe(ids.at(-2));
    const rest = await listSlideImages(deps, contextIn(market), {
      query: { before: first.value.nextBefore },
    });
    if (!rest.ok) throw new Error('refused');
    expect(rest.value.items.map(({ imageId }) => imageId)).toEqual(ids.slice(-1));
    expect(rest.value.nextBefore).toBeNull();
  });

  it('lists the pictures of one shape', async () => {
    const wide = await upload({ desktop: b64('wide') });
    const tall = await upload({ mobile: b64('tall') });
    const whole = await upload({ popup: b64('art') });
    if (!wide.ok || !tall.ok || !whole.ok) throw new Error('refused');
    for (const [shape, id] of [
      ['popup', whole.value.imageId],
      ['mobile', tall.value.imageId],
      // The other two have a wide cut as well, which nobody chose.
      ['wide', wide.value.imageId],
    ]) {
      const list = await listSlideImages(deps, contextIn(market), { query: { shape } });
      expect(list.ok && list.value.items.map(({ imageId }) => imageId)).toEqual([id]);
    }
  });

  it('refuses a bad cursor, an unknown key and a caller who is not an admin', async () => {
    for (const [query, path, code] of [
      [{ before: 'x' }, 'before', 'format'],
      [{ before: ['a', 'b'] }, 'before', 'format'],
      [{ page: '2' }, 'page', 'unknown'],
      [{ shape: 'desktop' }, 'shape', 'enum'],
    ] as const) {
      expect(await listSlideImages(deps, contextIn(market), { query })).toEqual(
        err({ code: 'validation.failed', fields: [{ path, code }] }),
      );
    }
    expect(await listSlideImages(deps, contextIn(market, 'seller'), { query: {} })).toEqual(
      err({ code: 'access.denied' }),
    );
  });

  it('refuses bytes that no longer match their hash', async () => {
    const result = await upload({ desktop: b64('wide') });
    if (!result.ok) throw new Error('refused');
    const key = `slide-images/${result.value.imageId}/desktop`;
    objects.objects.set(key, Buffer.from('tampered'));
    const read = await readSlideImage(deps, testCallContext(market, 'anonymous'), {
      imageId: result.value.imageId,
      size: 'desktop',
    });
    expect(read).toEqual(err({ code: 'access.unavailable' }));
  });
});
