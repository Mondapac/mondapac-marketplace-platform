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
import type { SeoImageProcessor } from '../ports/seo-image-processor';
import type { SeoImageDependencies } from '../storefront-dependencies';
import { MemorySeoImageStore } from './memory-seo-image-store';
import { SITE_ICON_SIZES, type SeoImageSize } from './seo-image';
import {
  chooseSiteIcon,
  readPreviewImage,
  readShareImage,
  readSiteIconFile,
  uploadShareImage,
  uploadSiteIcon,
  viewPublicSeoMedia,
  viewSiteIcon,
} from './seo-image-flow';

// The SEO tab pictures (SEO tab, phase 1) on both Market fixtures, with a fake picture processor.

const T0 = Temporal.Instant.from('2026-12-17T00:00:00Z');
const b64 = (text: string) => Buffer.from(text).toString('base64');

describe.each([
  ['AU', 'ZZ'],
  ['ZZ', 'AU'],
] as const)('SEO images in market %s (other market %s)', (code, otherCode) => {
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
      `seo-${target.marketId.toLowerCase()}-abcdef`,
    );

  let store: MemorySeoImageStore;
  let objects: MemoryObjectStore;
  let audit: string[];
  let refusal: 'file.too-small' | 'file.busy' | 'file.not-square' | null;
  let deps: SeoImageDependencies;

  const processor: SeoImageProcessor = {
    share: (bytes) =>
      Promise.resolve(
        refusal !== null
          ? err({ code: refusal })
          : ok([
              {
                size: 'share',
                bytes: Buffer.from(`share:${bytes.toString()}`),
                width: 1200,
                height: 630,
              },
            ]),
      ),
    icon: (bytes) =>
      Promise.resolve(
        refusal !== null
          ? err({ code: refusal })
          : ok(
              SITE_ICON_SIZES.map((size: SeoImageSize) => ({
                size,
                bytes: Buffer.from(`${size}:${bytes.toString()}`),
                width: 512,
                height: 512,
              })),
            ),
      ),
  };

  beforeEach(() => {
    store = new MemorySeoImageStore();
    objects = new MemoryObjectStore();
    audit = [];
    refusal = null;
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      seoImages: store,
      seoImageProcessor: processor,
      objectStore: objects,
      audit: {
        record: (_c: CallContext, entry: { action: string }) => {
          audit.push(entry.action);
          return Promise.resolve();
        },
      },
      ids: new SequenceIdGenerator(clock),
      clock,
    };
  });

  const anonymous = () => testCallContext(market, 'anonymous');

  describe('share image', () => {
    it('stores the file, the row and one audit entry', async () => {
      const result = await uploadShareImage(deps, contextIn(market), { image: b64('pic') });
      if (!result.ok) throw new Error('refused');
      expect(result.value).toMatchObject({ width: 1200, height: 630 });
      expect([...objects.objects.keys()]).toEqual([`seo-images/${result.value.imageId}/share`]);
      expect(store.images.size).toBe(1);
      expect(audit).toEqual(['storefront.seo-image.upload']);
    });

    it('refuses a caller who is not an admin', async () => {
      expect(
        await uploadShareImage(deps, contextIn(market, 'seller'), { image: b64('x') }),
      ).toEqual(err({ code: 'access.denied' }));
      expect(objects.objects.size).toBe(0);
    });

    it('refuses bad bodies without writing anything', async () => {
      for (const input of [
        null,
        [],
        {},
        { image: 5 },
        { image: '***' },
        { image: b64('a'), x: 1 },
      ]) {
        const result = await uploadShareImage(deps, contextIn(market), input);
        expect(result.ok ? 'allowed' : result.error.code).toBe('validation.failed');
      }
      expect(objects.objects.size).toBe(0);
    });

    it('passes picture refusals through and maps a busy pipeline to unavailable with a wait', async () => {
      refusal = 'file.too-small';
      expect(await uploadShareImage(deps, contextIn(market), { image: b64('x') })).toEqual(
        err({ code: 'file.too-small' }),
      );
      refusal = 'file.busy';
      expect(await uploadShareImage(deps, contextIn(market), { image: b64('x') })).toEqual(
        err({ code: 'access.unavailable', retryAfterSeconds: IMAGE_BUSY_RETRY_SECONDS }),
      );
    });

    it('removes the file when the row cannot be saved', async () => {
      store.insert = () => Promise.reject(new Error('db down'));
      expect(await uploadShareImage(deps, contextIn(market), { image: b64('x') })).toEqual(
        err({ code: 'access.unavailable' }),
      );
      expect(objects.objects.size).toBe(0);
    });

    it('is read anonymously in this Market only, and an icon id is not a share image', async () => {
      const result = await uploadShareImage(deps, contextIn(market), { image: b64('pic') });
      if (!result.ok) throw new Error('refused');
      const imageId = result.value.imageId;
      expect(await readShareImage(deps, anonymous(), { imageId })).toEqual(
        ok({ bytes: Buffer.from('share:pic'), contentType: 'image/jpeg' }),
      );
      const notFound = err({ code: 'storefront.seo-image-not-found' });
      expect(await readShareImage(deps, testCallContext(other, 'anonymous'), { imageId })).toEqual(
        notFound,
      );
      expect(await readShareImage(deps, anonymous(), { imageId: 'x' })).toEqual(notFound);
      const icon = await uploadSiteIcon(deps, contextIn(market), { image: b64('ic') });
      if (!icon.ok) throw new Error('refused');
      expect(await readShareImage(deps, anonymous(), { imageId: icon.value.imageId })).toEqual(
        notFound,
      );
    });

    it('refuses bytes that no longer match their hash', async () => {
      const result = await uploadShareImage(deps, contextIn(market), { image: b64('pic') });
      if (!result.ok) throw new Error('refused');
      objects.objects.set(`seo-images/${result.value.imageId}/share`, Buffer.from('tampered'));
      expect(await readShareImage(deps, anonymous(), { imageId: result.value.imageId })).toEqual(
        err({ code: 'access.unavailable' }),
      );
    });
  });

  describe('site icon', () => {
    it('stores every file and audits the upload, but does not choose the icon yet', async () => {
      const result = await uploadSiteIcon(deps, contextIn(market), { image: b64('ic') });
      if (!result.ok) throw new Error('refused');
      expect(objects.objects.size).toBe(SITE_ICON_SIZES.length);
      expect(audit).toEqual(['storefront.seo-image.upload']);
      expect(await store.currentSiteIcon(market)).toBeNull();
    });

    it('chooses an uploaded icon, audited once, and the same choice again changes nothing', async () => {
      const up = await uploadSiteIcon(deps, contextIn(market), { image: b64('ic') });
      if (!up.ok) throw new Error('refused');
      audit.length = 0;
      const chosen = await chooseSiteIcon(deps, contextIn(market), { imageId: up.value.imageId });
      if (!chosen.ok) throw new Error('refused');
      expect(chosen.value.version).toBe(up.value.imageId);
      expect(chosen.value.files['favicon.ico']).toBe(
        `/storefront/site-icons/${market.marketId}/${up.value.imageId}/favicon.ico`,
      );
      expect(audit).toEqual(['storefront.site-icon.change']);
      await chooseSiteIcon(deps, contextIn(market), { imageId: up.value.imageId });
      expect(audit).toEqual(['storefront.site-icon.change']);
      const view = await viewSiteIcon(deps, contextIn(market));
      expect(view.ok && view.value.version).toBe(up.value.imageId);
    });

    it("refuses to choose a share image, an unknown id, another Market's icon or a bad body", async () => {
      const share = await uploadShareImage(deps, contextIn(market), { image: b64('s') });
      const icon = await uploadSiteIcon(deps, contextIn(market), { image: b64('i') });
      if (!share.ok || !icon.ok) throw new Error('refused');
      const bad = (input: unknown, context = contextIn(market)) =>
        chooseSiteIcon(deps, context, input).then((r) => (r.ok ? 'allowed' : r.error.code));
      expect(await bad({ imageId: share.value.imageId })).toBe('validation.failed');
      expect(await bad({ imageId: '01990000-0000-7000-8000-0000000000aa' })).toBe(
        'validation.failed',
      );
      expect(await bad({ imageId: icon.value.imageId }, contextIn(other))).toBe(
        'validation.failed',
      );
      for (const input of [
        null,
        [],
        {},
        { imageId: 5 },
        { imageId: 'x' },
        { imageId: null, x: 1 },
      ]) {
        expect(await bad(input)).toBe('validation.failed');
      }
      expect(await bad({ imageId: icon.value.imageId }, contextIn(market, 'seller'))).toBe(
        'access.denied',
      );
      expect(await store.currentSiteIcon(market)).toBeNull();
    });

    it('a newer choice replaces the older one; another Market keeps its own', async () => {
      const first = await uploadSiteIcon(deps, contextIn(market), { image: b64('one') });
      const second = await uploadSiteIcon(deps, contextIn(market), { image: b64('two') });
      if (!first.ok || !second.ok) throw new Error('refused');
      await chooseSiteIcon(deps, contextIn(market), { imageId: first.value.imageId });
      await chooseSiteIcon(deps, contextIn(market), { imageId: second.value.imageId });
      expect(await store.currentSiteIcon(market)).toBe(second.value.imageId);
      expect(await store.currentSiteIcon(other)).toBeNull();
    });

    it('previews an uploaded file before it is chosen, for an admin of this Market only', async () => {
      const share = await uploadShareImage(deps, contextIn(market), { image: b64('s') });
      const icon = await uploadSiteIcon(deps, contextIn(market), { image: b64('i') });
      if (!share.ok || !icon.ok) throw new Error('refused');
      expect(
        await readPreviewImage(deps, contextIn(market), {
          imageId: share.value.imageId,
          size: 'share',
        }),
      ).toEqual(ok({ bytes: Buffer.from('share:s'), contentType: 'image/jpeg' }));
      expect(
        await readPreviewImage(deps, contextIn(market), {
          imageId: icon.value.imageId,
          size: 'icon-96',
        }),
      ).toEqual(ok({ bytes: Buffer.from('icon-96:i'), contentType: 'image/png' }));
      const notFound = err({ code: 'storefront.seo-image-not-found' });
      // A size that is not for previews, a size of the other kind, and another Market.
      for (const [imageId, size] of [
        [icon.value.imageId, 'favicon-ico'],
        [icon.value.imageId, 'share'],
        [share.value.imageId, 'icon-96'],
        [share.value.imageId, 'nope'],
        ['x', 'share'],
      ] as const) {
        expect(await readPreviewImage(deps, contextIn(market), { imageId, size })).toEqual(
          notFound,
        );
      }
      expect(
        await readPreviewImage(deps, contextIn(other), {
          imageId: share.value.imageId,
          size: 'share',
        }),
      ).toEqual(notFound);
      expect(
        await readPreviewImage(deps, contextIn(market, 'seller'), {
          imageId: share.value.imageId,
          size: 'share',
        }),
      ).toEqual(err({ code: 'access.denied' }));
    });

    it('refuses a picture that is not square and writes nothing', async () => {
      refusal = 'file.not-square';
      expect(await uploadSiteIcon(deps, contextIn(market), { image: b64('x') })).toEqual(
        err({ code: 'file.not-square' }),
      );
      expect(objects.objects.size).toBe(0);
      expect(store.choices).toHaveLength(0);
    });

    it('serves each named file, never an unknown name, a share id or another Market', async () => {
      const result = await uploadSiteIcon(deps, contextIn(market), { image: b64('ic') });
      if (!result.ok) throw new Error('refused');
      const version = result.value.imageId;
      expect(await readSiteIconFile(deps, anonymous(), { version, file: 'favicon.ico' })).toEqual(
        ok({ bytes: Buffer.from('favicon-ico:ic'), contentType: 'image/x-icon' }),
      );
      expect(await readSiteIconFile(deps, anonymous(), { version, file: 'apple-180.png' })).toEqual(
        ok({ bytes: Buffer.from('apple-180:ic'), contentType: 'image/png' }),
      );
      const notFound = err({ code: 'storefront.seo-image-not-found' });
      for (const file of ['share', 'icon-512', '../x', 'constructor', 'icon-48.gif']) {
        expect(await readSiteIconFile(deps, anonymous(), { version, file })).toEqual(notFound);
      }
      expect(
        await readSiteIconFile(deps, testCallContext(other, 'anonymous'), {
          version,
          file: 'favicon.ico',
        }),
      ).toEqual(notFound);
      const share = await uploadShareImage(deps, contextIn(market), { image: b64('s') });
      if (!share.ok) throw new Error('refused');
      expect(
        await readSiteIconFile(deps, anonymous(), {
          version: share.value.imageId,
          file: 'icon-48.png',
        }),
      ).toEqual(notFound);
    });

    it('removing it shows the leaf icon again, audited once, and twice changes nothing', async () => {
      const up = await uploadSiteIcon(deps, contextIn(market), { image: b64('ic') });
      if (!up.ok) throw new Error('refused');
      await chooseSiteIcon(deps, contextIn(market), { imageId: up.value.imageId });
      audit.length = 0;
      const removed = await chooseSiteIcon(deps, contextIn(market), { imageId: null });
      expect(removed).toEqual(ok({ version: null, files: {} }));
      expect(audit).toEqual(['storefront.site-icon.change']);
      await chooseSiteIcon(deps, contextIn(market), { imageId: null });
      expect(audit).toEqual(['storefront.site-icon.change']);
      expect(await store.currentSiteIcon(market)).toBeNull();
    });

    it('is refused for a caller who is not an admin', async () => {
      expect(await chooseSiteIcon(deps, contextIn(market, 'seller'), { imageId: null })).toEqual(
        err({ code: 'access.denied' }),
      );
      expect(await viewSiteIcon(deps, contextIn(market, 'seller'))).toEqual(
        err({ code: 'access.denied' }),
      );
    });
  });

  describe('public media', () => {
    it('gives the share URL only for an uploaded share image of this Market, and the icon version', async () => {
      const share = await uploadShareImage(deps, contextIn(market), { image: b64('s') });
      const icon = await uploadSiteIcon(deps, contextIn(market), { image: b64('i') });
      if (!share.ok || !icon.ok) throw new Error('refused');
      await chooseSiteIcon(deps, contextIn(market), { imageId: icon.value.imageId });
      const media = await viewPublicSeoMedia(deps, anonymous(), { shareRef: share.value.imageId });
      expect(media).toEqual(
        ok({
          shareImageUrl: `/storefront/seo-images/${market.marketId}/${share.value.imageId}/share`,
          siteIcon: { version: icon.value.imageId, hasIcon: true },
        }),
      );
      // A ready-made key, an icon id and another Market's id give no URL.
      for (const shareRef of ['hero-share', icon.value.imageId, null]) {
        const read = await viewPublicSeoMedia(deps, anonymous(), { shareRef });
        expect(read.ok && read.value.shareImageUrl).toBeNull();
      }
      const foreign = await viewPublicSeoMedia(deps, testCallContext(other, 'anonymous'), {
        shareRef: share.value.imageId,
      });
      expect(foreign).toEqual(ok({ shareImageUrl: null, siteIcon: null }));
    });

    it('still answers when the store fails', async () => {
      store.currentSiteIcon = () => Promise.reject(new Error('db down'));
      expect(await viewPublicSeoMedia(deps, anonymous(), { shareRef: null })).toEqual(
        ok({ shareImageUrl: null, siteIcon: null }),
      );
    });
  });
});
