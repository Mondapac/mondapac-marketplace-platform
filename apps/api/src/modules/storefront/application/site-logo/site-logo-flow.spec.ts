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
import { MemoryObjectStore } from '../../../../platform/storage/disk-object-store';
import type { SiteLogoProcessor } from '../ports/site-logo-processor';
import type { SiteLogoDependencies } from '../storefront-dependencies';
import { MemorySiteLogoStore } from './memory-site-logo-store';
import {
  readLogoImage,
  saveSiteLogo,
  uploadLogoImage,
  viewAdminSiteLogo,
  viewPublicSiteLogo,
} from './site-logo-flow';

// The site logo flow on both Market fixtures, with a fake picture processor.

const T0 = Temporal.Instant.from('2026-12-17T00:00:00Z');
const b64 = (text: string) => Buffer.from(text).toString('base64');

describe.each([
  ['AU', 'ZZ'],
  ['ZZ', 'AU'],
] as const)('site logo in market %s (other market %s)', (code, otherCode) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(otherCode, 'default');
  const clock = new FixedClock(T0);
  const account = (() => {
    const parsed = parseId(`01990000-0000-7000-8000-0000000000ed`);
    if (!parsed.ok) throw new Error('bad id');
    return parsed.value as Id<'Account'>;
  })();
  const contextIn = (
    target: MarketContext,
    population: 'admin' | 'seller' | 'customer' = 'admin',
  ): CallContext =>
    testCallContext(
      target,
      testAuthenticatedActor(target, {
        population,
        accountId: account,
        sessionId: account as unknown as Id<'Session'>,
        sellerId:
          population === 'seller' ? ('01990000-0000-7000-8000-000000000051' as Id<'Seller'>) : null,
      }),
      `logo-${target.marketId.toLowerCase()}-abcdef`,
    );

  let store: MemorySiteLogoStore;
  let objects: MemoryObjectStore;
  let audit: string[];
  let refusal: 'file.too-small' | 'file.bad-shape' | 'file.busy' | null;
  let deps: SiteLogoDependencies;

  const processor: SiteLogoProcessor = {
    process: (slot, bytes) => {
      if (refusal !== null) return Promise.resolve(err({ code: refusal }));
      const sizes = slot === 'mark' ? (['m64', 'm32'] as const) : (['h80', 'h40'] as const);
      return Promise.resolve(
        ok(
          sizes.flatMap((size, index) =>
            (['png', 'webp', 'avif'] as const).map((format) => ({
              size,
              format,
              bytes: Buffer.from(`${size}.${format}:${bytes.toString()}`),
              width: slot === 'mark' ? 64 / (index + 1) : 320 / (index + 1),
              height: slot === 'mark' ? 64 / (index + 1) : 80 / (index + 1),
            })),
          ),
        ),
      );
    },
  };

  beforeEach(() => {
    store = new MemorySiteLogoStore();
    objects = new MemoryObjectStore();
    audit = [];
    refusal = null;
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      siteLogos: store,
      logoProcessor: processor,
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

  const upload = async (slot: string, target: MarketContext = market) => {
    const result = await uploadLogoImage(deps, contextIn(target), { slot, image: b64('pic') });
    if (!result.ok) throw new Error(`upload refused: ${result.error.code}`);
    return result.value.imageId;
  };

  const save = (body: Record<string, unknown>, target: MarketContext = market) =>
    saveSiteLogo(deps, contextIn(target), {
      expectedVersion: 0,
      mainImageId: null,
      markImageId: null,
      footerImageId: null,
      footerEnabled: false,
      altText: null,
      ...body,
    });

  it('shows no logo before the first save', async () => {
    const result = await viewPublicSiteLogo(deps, contextIn(market, 'customer'));
    expect(result).toEqual({
      ok: true,
      value: {
        version: 0,
        main: null,
        mark: null,
        footer: null,
        footerEnabled: false,
        altText: null,
      },
    });
  });

  it('uploads a picture, stores every size and format and audits it', async () => {
    const id = await upload('main');
    expect(audit).toEqual(['storefront.site-logo.upload']);
    expect(objects.objects.size).toBe(6);
    const png = await readLogoImage(deps, contextIn(market, 'customer'), {
      imageId: id,
      size: 'h80',
    });
    expect(png.ok && png.value.contentType).toBe('image/png');
    const webp = await readLogoImage(deps, contextIn(market, 'customer'), {
      imageId: id,
      size: 'h40.webp',
    });
    expect(webp.ok && webp.value.contentType).toBe('image/webp');
  });

  it('refuses an unknown slot, a bad picture and unknown keys', async () => {
    const ctx = contextIn(market);
    const slot = await uploadLogoImage(deps, ctx, { slot: 'banner', image: b64('x') });
    expect(slot.ok).toBe(false);
    const bad = await uploadLogoImage(deps, ctx, { slot: 'main', image: '###' });
    expect(bad).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    const extra = await uploadLogoImage(deps, ctx, { slot: 'main', image: b64('x'), a: 1 });
    expect(extra).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    expect(objects.objects.size).toBe(0);
  });

  it('passes the processor refusals on and stores nothing', async () => {
    refusal = 'file.bad-shape';
    const shape = await uploadLogoImage(deps, contextIn(market), { slot: 'main', image: b64('x') });
    expect(shape).toEqual({ ok: false, error: { code: 'file.bad-shape' } });
    refusal = 'file.busy';
    const busy = await uploadLogoImage(deps, contextIn(market), { slot: 'main', image: b64('x') });
    expect(busy).toMatchObject({ ok: false, error: { code: 'access.unavailable' } });
    expect(objects.objects.size).toBe(0);
    expect(audit).toEqual([]);
  });

  it('refuses a non-admin caller', async () => {
    const result = await uploadLogoImage(deps, contextIn(market, 'seller'), {
      slot: 'main',
      image: b64('x'),
    });
    expect(result).toEqual({ ok: false, error: { code: 'access.denied' } });
    expect((await saveSiteLogo(deps, contextIn(market, 'seller'), {})).ok).toBe(false);
    expect((await viewAdminSiteLogo(deps, contextIn(market, 'seller'))).ok).toBe(false);
  });

  it('saves, publishes at once and audits which slots changed', async () => {
    const main = await upload('main');
    const mark = await upload('mark');
    const saved = await save({ mainImageId: main, markImageId: mark, altText: '  Mondapac  ' });
    expect(saved).toMatchObject({ ok: true, value: { version: 1, altText: 'Mondapac' } });
    const view = await viewPublicSiteLogo(deps, contextIn(market, 'customer'));
    expect(view).toMatchObject({
      ok: true,
      value: {
        version: 1,
        main: { imageId: main, width: 320, height: 80 },
        mark: { imageId: mark, width: 64, height: 64 },
        footer: null,
      },
    });
    expect(audit).toContain('storefront.site-logo.changed');
  });

  it('paths carry the market and the picture id', async () => {
    const main = await upload('main');
    await save({ mainImageId: main });
    const view = await viewPublicSiteLogo(deps, contextIn(market, 'customer'));
    expect(view.ok && view.value.main?.sizes['h40']).toEqual({
      png: `/storefront/site-logo-images/${code}/${main}/h40`,
      webp: `/storefront/site-logo-images/${code}/${main}/h40.webp`,
      avif: `/storefront/site-logo-images/${code}/${main}/h40.avif`,
    });
  });

  it('shows the footer picture to buyers only while the footer switch is on', async () => {
    const main = await upload('main');
    const footer = await upload('footer');
    await save({ mainImageId: main, footerImageId: footer, footerEnabled: false });
    let view = await viewPublicSiteLogo(deps, contextIn(market, 'customer'));
    expect(view.ok && view.value.footer).toBeNull();
    const admin = await viewAdminSiteLogo(deps, contextIn(market));
    expect(admin.ok && admin.value.footer?.imageId).toBe(footer);
    await save({
      expectedVersion: 1,
      mainImageId: main,
      footerImageId: footer,
      footerEnabled: true,
    });
    view = await viewPublicSiteLogo(deps, contextIn(market, 'customer'));
    expect(view.ok && view.value.footer?.imageId).toBe(footer);
  });

  it('refuses a footer switch without a footer picture', async () => {
    const result = await save({ footerEnabled: true });
    expect(result).toMatchObject({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'footerImageId', code: 'required' }] },
    });
  });

  it('refuses a picture made for another slot, an unknown one and one of another Market', async () => {
    const mark = await upload('mark');
    const foreign = await upload('main', other);
    const wrongSlot = await save({ mainImageId: mark });
    expect(wrongSlot).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    const otherMarket = await save({ mainImageId: foreign });
    expect(otherMarket).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    const unknown = await save({ mainImageId: '01990000-0000-7000-8000-0000000000ff' });
    expect(unknown).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    const notId = await save({ mainImageId: 'not-an-id' });
    expect(notId).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
  });

  it('refuses an alt text that is too long or holds control characters', async () => {
    expect(await save({ altText: 'a'.repeat(126) })).toMatchObject({
      ok: false,
      error: { code: 'validation.failed' },
    });
    expect(await save({ altText: 'a\u0000b' })).toMatchObject({
      ok: false,
      error: { code: 'validation.failed' },
    });
    expect(await save({ altText: '   ' })).toMatchObject({ ok: true, value: { altText: null } });
  });

  it('refuses a save from an old version and a saved nothing leaves the version alone', async () => {
    const main = await upload('main');
    expect(await save({ mainImageId: main })).toMatchObject({ ok: true, value: { version: 1 } });
    expect(await save({ expectedVersion: 0, mainImageId: null })).toEqual({
      ok: false,
      error: { code: 'storefront.conflict' },
    });
    expect(await save({ expectedVersion: 1, mainImageId: main })).toMatchObject({
      ok: true,
      value: { version: 1 },
    });
    expect(audit.filter((a) => a === 'storefront.site-logo.changed')).toHaveLength(1);
  });

  it('keeps each Market apart', async () => {
    const main = await upload('main');
    await save({ mainImageId: main, altText: 'Here' });
    const view = await viewPublicSiteLogo(deps, contextIn(other, 'customer'));
    expect(view).toMatchObject({ ok: true, value: { version: 0, main: null, altText: null } });
    const bytes = await readLogoImage(deps, contextIn(other, 'customer'), {
      imageId: main,
      size: 'h80',
    });
    expect(bytes).toEqual({ ok: false, error: { code: 'storefront.site-logo-image-not-found' } });
  });

  it.each(['h80.jpeg', 'h80.gif', 'x80', 'h80.', '../h80', 123])(
    'answers not-found for the size %s',
    async (size) => {
      const main = await upload('main');
      const result = await readLogoImage(deps, contextIn(market, 'customer'), {
        imageId: main,
        size,
      });
      expect(result).toEqual({
        ok: false,
        error: { code: 'storefront.site-logo-image-not-found' },
      });
    },
  );

  it('refuses a stored file whose hash no longer matches', async () => {
    const main = await upload('main');
    const image = [...store.imageRows.values()][0];
    const key = image?.renditions[0]?.objectKey ?? '';
    objects.objects.set(key, Buffer.from('tampered'));
    const result = await readLogoImage(deps, contextIn(market, 'customer'), {
      imageId: main,
      size: 'h80',
    });
    expect(result).toMatchObject({ ok: false, error: { code: 'access.unavailable' } });
  });
});
