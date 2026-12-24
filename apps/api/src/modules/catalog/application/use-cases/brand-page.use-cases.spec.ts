import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  brandLocales,
  brandState,
  MemoryBrandImages,
  MemoryBrands,
} from '../../../../../test/support/catalog-brand-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { ContentFilter } from '../../../../platform/content-filter/content-filter';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { MemoryObjectStore } from '../../../../platform/storage/disk-object-store';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BRAND_EDIT, CATALOG_BRAND_READ } from '../../contracts/permissions';
import type { BrandImageSlot } from '../../domain/brand-image';
import type {
  BrandImageProcessor,
  BrandImageRefusalCode,
  ProcessedBrandRendition,
} from '../ports/brand-image-processor';
import type { SellerNamesReader } from '../ports/seller-names.reader';
import { BrandAliasesSet } from './brand-aliases-set.use-case';
import { BrandCreate } from './brand-create.use-case';
import { BrandEdit } from './brand-edit.use-case';
import { BrandGet } from './brand-get.use-case';
import { BrandImageUpload } from './brand-image-upload.use-case';
import { BrandImageView } from './brand-image-view.use-case';

// Brands v2 phase 2 (the brand page): uploading a logo or header picture, reading it back without a
// session, saving a brand that names pictures, the page's detail read, and the alias editor.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-19T10:00:00Z');
const SELLER = '01990000-0000-7000-8000-0000000000a3' as Id<'Seller'>;
const id = (n: number) =>
  `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}` as Id<'Brand'>;
const LOGO = '01990000-0000-7000-8000-00000000f001';
const HEADER = '01990000-0000-7000-8000-00000000f002';
const PIXEL = Buffer.from('fake picture bytes').toString('base64');

/** A processor that answers with fixed renditions of the slot, or the refusal it was given. */
class FakeProcessor implements BrandImageProcessor {
  refusal: BrandImageRefusalCode | null = null;
  readonly calls: BrandImageSlot[] = [];
  process(
    slot: BrandImageSlot,
  ): Promise<Result<readonly ProcessedBrandRendition[], { readonly code: BrandImageRefusalCode }>> {
    this.calls.push(slot);
    if (this.refusal !== null) return Promise.resolve(err({ code: this.refusal }));
    const sizes =
      slot === 'logo'
        ? ([
            ['l256', 256, 128],
            ['l128', 128, 64],
          ] as const)
        : ([
            ['h1600', 1600, 400],
            ['h800', 800, 200],
          ] as const);
    const formats =
      slot === 'logo' ? (['png', 'webp', 'avif'] as const) : (['jpeg', 'webp', 'avif'] as const);
    return Promise.resolve(
      ok(
        sizes.flatMap(([size, width, height]) =>
          formats.map((format) => ({
            size,
            format,
            bytes: Buffer.from(`${size}-${format}`),
            width,
            height,
          })),
        ),
      ),
    );
  }
}

describe.each(['AU', 'ZZ'] as const)('brand page in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const adminContext = (): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: '01990000-0000-7000-8000-0000000000a1' as never,
        sessionId: '01990000-0000-7000-8000-0000000000a2' as never,
        sellerId: null,
      }),
    );
  const sellerContext = (): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'seller',
        accountId: '01990000-0000-7000-8000-0000000000b1' as never,
        sessionId: '01990000-0000-7000-8000-0000000000b2' as never,
        sellerId: SELLER,
      }),
    );

  let brands: MemoryBrands;
  let images: MemoryBrandImages;
  let objects: MemoryObjectStore;
  let processor: FakeProcessor;
  let audits: AuditEntry[];
  let granted: string[];
  const check: AuthorisationCheck = {
    check: (_context, declaration) =>
      Promise.resolve(
        declaration.rule.kind === 'anonymous' ||
          (declaration.rule.kind === 'permissions' &&
            declaration.rule.allOf.every((key) => granted.includes(key)))
          ? { allowed: true }
          : { allowed: false, denial: { code: 'access.denied' } },
      ),
  };
  const unitOfWork = {
    run: <T, E>(_m: MarketContext, work: () => Promise<Result<T, E>>) => work(),
  } as unknown as UnitOfWork;
  const audit: AuditWriter = {
    record: (_c, entry) => {
      audits.push(entry);
      return Promise.resolve();
    },
  };
  const clock = new FixedClock(T0);
  const sellerNames: SellerNamesReader = {
    storeNames: (_c, sellerIds) =>
      Promise.resolve(new Map(sellerIds.map((sellerId) => [sellerId, 'Bondi Pantry']))),
  };

  const build = () => {
    const gate = createUseCaseGate(markets, check);
    const ids = new SequenceIdGenerator(clock);
    const base = {
      unitOfWork,
      brands,
      brandImages: images,
      clock,
      audit,
      contentFilter: new ContentFilter(markets),
      policy: brandLocales(),
    };
    return {
      upload: new BrandImageUpload(gate, {
        unitOfWork,
        brandImages: images,
        brandImageProcessor: processor,
        objectStore: objects,
        audit,
        clock,
        ids,
      }),
      view: new BrandImageView(gate, { unitOfWork, brandImages: images, objectStore: objects }),
      create: new BrandCreate(gate, { ...base, ids }),
      edit: new BrandEdit(gate, base),
      get: new BrandGet(gate, {
        unitOfWork,
        brandReader: brands,
        brands,
        brandImages: images,
        sellerNames,
        policy: brandLocales(),
      }),
      aliases: new BrandAliasesSet(gate, { unitOfWork, brands, clock, audit }),
    };
  };

  beforeEach(() => {
    brands = new MemoryBrands();
    images = new MemoryBrandImages();
    objects = new MemoryObjectStore();
    processor = new FakeProcessor();
    audits = [];
    granted = [CATALOG_BRAND_EDIT.key, CATALOG_BRAND_READ.key];
  });

  describe('upload', () => {
    it('stores every rendition under a key built from the id and answers the public paths', async () => {
      const result = await build().upload.execute(adminContext(), { slot: 'logo', image: PIXEL });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const { picture } = result.value;
      expect(result.value.slot).toBe('logo');
      expect(picture.width).toBe(256);
      expect(picture.height).toBe(128);
      expect(picture.sizes['l256']).toEqual({
        png: `/catalog/brand-images/${code}/${picture.imageId}/l256`,
        webp: `/catalog/brand-images/${code}/${picture.imageId}/l256.webp`,
        avif: `/catalog/brand-images/${code}/${picture.imageId}/l256.avif`,
      });
      expect([...objects.objects.keys()].sort()).toEqual(
        ['l128-avif', 'l128-png', 'l128-webp', 'l256-avif', 'l256-png', 'l256-webp'].map(
          (end) => `brand-images/${picture.imageId}/${end}`,
        ),
      );
      expect(images.images.get(picture.imageId)?.slot).toBe('logo');
      expect(audits.map((entry) => entry.action)).toEqual(['catalog.brand-image.uploaded']);
    });

    it('writes a header as JPEG, WebP and AVIF and names the JPEG path without an ending', async () => {
      const result = await build().upload.execute(adminContext(), { slot: 'header', image: PIXEL });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const { picture } = result.value;
      expect(picture.sizes['h1600']?.['jpeg']).toBe(
        `/catalog/brand-images/${code}/${picture.imageId}/h1600`,
      );
      expect(Object.keys(picture.sizes).sort()).toEqual(['h1600', 'h800']);
    });

    it('refuses a closed body, a bad slot and bad base64 before decoding', async () => {
      const { upload } = build();
      const unknownKey = await upload.execute(adminContext(), {
        slot: 'logo',
        image: PIXEL,
        extra: 1,
      } as never);
      expect(unknownKey).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'extra', code: 'unknown' }] }),
      );
      const badSlot = await upload.execute(adminContext(), { slot: 'banner', image: PIXEL });
      expect(badSlot).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'slot', code: 'value' }] }),
      );
      const badImage = await upload.execute(adminContext(), { slot: 'logo', image: 'abc$' });
      expect(badImage).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'image', code: 'format' }] }),
      );
      const tooLarge = await upload.execute(adminContext(), {
        slot: 'logo',
        image: 'A'.repeat(3_000_000),
      });
      expect(tooLarge).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'image', code: 'too-large' }] }),
      );
      expect(processor.calls).toEqual([]);
    });

    it('passes on a refusal of the pipeline and stores nothing', async () => {
      processor.refusal = 'file.bad-shape';
      const result = await build().upload.execute(adminContext(), { slot: 'logo', image: PIXEL });
      expect(result).toEqual(err({ code: 'file.bad-shape' }));
      processor.refusal = 'file.busy';
      const busy = await build().upload.execute(adminContext(), { slot: 'logo', image: PIXEL });
      expect(busy).toEqual(err({ code: 'access.unavailable', retryAfterSeconds: 2 }));
      expect(objects.objects.size).toBe(0);
      expect(images.images.size).toBe(0);
    });

    it('removes the written files when the row cannot be stored', async () => {
      images.failInsert = true;
      const result = await build().upload.execute(adminContext(), { slot: 'logo', image: PIXEL });
      expect(result).toEqual(err({ code: 'access.unavailable' }));
      expect(objects.objects.size).toBe(0);
    });

    it('needs catalog.brand.edit and an admin', async () => {
      granted = [CATALOG_BRAND_READ.key];
      const denied = await build().upload.execute(adminContext(), { slot: 'logo', image: PIXEL });
      expect(denied.ok).toBe(false);
      granted = [CATALOG_BRAND_EDIT.key];
      const seller = await build().upload.execute(sellerContext(), { slot: 'logo', image: PIXEL });
      expect(seller).toEqual(err({ code: 'access.denied' }));
      expect(processor.calls).toEqual([]);
    });
  });

  describe('public view', () => {
    const anonymous = (): CallContext => testCallContext(market, 'anonymous');

    it('serves each format of an uploaded picture with no session', async () => {
      const uploaded = await build().upload.execute(adminContext(), { slot: 'logo', image: PIXEL });
      if (!uploaded.ok) throw new Error('upload failed');
      const imageId = uploaded.value.picture.imageId;
      const { view } = build();
      const png = await view.execute(anonymous(), { imageId, size: 'l128' });
      expect(png).toEqual(ok({ bytes: Buffer.from('l128-png'), contentType: 'image/png' }));
      const avif = await view.execute(anonymous(), { imageId, size: 'l256.avif' });
      expect(avif).toEqual(ok({ bytes: Buffer.from('l256-avif'), contentType: 'image/avif' }));
    });

    it('answers one not-found for anything unknown, never another slot format', async () => {
      const uploaded = await build().upload.execute(adminContext(), { slot: 'logo', image: PIXEL });
      if (!uploaded.ok) throw new Error('upload failed');
      const imageId = uploaded.value.picture.imageId;
      const { view } = build();
      const notFound = err({ code: 'brand-image.not-found' });
      expect(await view.execute(anonymous(), { imageId, size: 'h800' })).toEqual(notFound);
      expect(await view.execute(anonymous(), { imageId, size: 'l128.gif' })).toEqual(notFound);
      expect(await view.execute(anonymous(), { imageId, size: '../l128' })).toEqual(notFound);
      expect(await view.execute(anonymous(), { imageId: 'not-an-id', size: 'l128' })).toEqual(
        notFound,
      );
      expect(await view.execute(anonymous(), { imageId: LOGO, size: 'l128' })).toEqual(notFound);
    });

    it('refuses bytes that do not match the stored hash', async () => {
      const uploaded = await build().upload.execute(adminContext(), { slot: 'logo', image: PIXEL });
      if (!uploaded.ok) throw new Error('upload failed');
      const imageId = uploaded.value.picture.imageId;
      objects.objects.set(`brand-images/${imageId}/l128-png`, Buffer.from('changed'));
      const result = await build().view.execute(anonymous(), { imageId, size: 'l128' });
      expect(result).toEqual(err({ code: 'access.unavailable' }));
    });
  });

  describe('saving a brand with pictures', () => {
    it('accepts uploaded pictures of the right slots on create', async () => {
      images.seed(LOGO, 'logo');
      images.seed(HEADER, 'header', 1600, 400);
      const result = await build().create.execute(adminContext(), {
        name: 'Bondi Foods',
        logoImageId: LOGO,
        logoAlt: 'Bondi Foods logo',
        headerImageId: HEADER,
      });
      expect(result.ok).toBe(true);
    });

    it('refuses an unknown picture and one of the other slot', async () => {
      images.seed(HEADER, 'header', 1600, 400);
      const result = await build().create.execute(adminContext(), {
        name: 'Bondi Foods',
        logoImageId: HEADER,
        logoAlt: 'Bondi Foods logo',
        headerImageId: LOGO,
      });
      expect(result).toEqual(
        err({
          code: 'validation.failed',
          fields: [
            { path: 'logoImageId', code: 'not-found' },
            { path: 'headerImageId', code: 'not-found' },
          ],
        }),
      );
    });

    it('checks only a picture the edit changes', async () => {
      // A picture id the brand already had (as an older row may) is kept as it is.
      brands.seed(
        brandState(id(1), 'Bondi Foods', { logoImageId: LOGO, logoAlt: 'Bondi Foods logo' }),
      );
      const kept = await build().edit.execute(adminContext(), {
        brandId: id(1),
        version: 1,
        name: 'Bondi Foods',
        logoImageId: LOGO,
        logoAlt: 'Bondi Foods logo',
        summary: 'Fresh from Bondi',
      });
      expect(kept.ok).toBe(true);
      const changed = await build().edit.execute(adminContext(), {
        brandId: id(1),
        version: 2,
        name: 'Bondi Foods',
        logoImageId: LOGO,
        logoAlt: 'Bondi Foods logo',
        headerImageId: HEADER,
      });
      expect(changed).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'headerImageId', code: 'not-found' }] }),
      );
    });
  });

  describe('the page read', () => {
    it('adds the pictures with their paths, the counts and the names', async () => {
      images.seed(LOGO, 'logo', 256, 128);
      brands.seed(brandState(id(9), 'Nestlé'));
      brands.seed(
        brandState(id(1), 'Nestle Co', {
          status: 'archived',
          logoImageId: LOGO,
          logoAlt: 'Nestle logo',
          headerImageId: HEADER,
          proposedBySellerId: SELLER,
          mergedIntoId: id(9),
        }),
      );
      brands.seedAlias(id(1), 'NESTLE CO');
      brands.productCounts.set(`${code}:${id(1)}`, 7);
      brands.sellerCounts.set(`${code}:${id(1)}`, 3);
      const result = await build().get.execute(adminContext(), { brandId: id(1) });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.logo?.sizes['l128']?.['webp']).toBe(
        `/catalog/brand-images/${code}/${LOGO}/l128.webp`,
      );
      // The header id names no uploaded picture: no paths are made up for it.
      expect(result.value.header).toBeNull();
      expect(result.value.publishedProductCount).toBe(7);
      expect(result.value.sellerCount).toBe(3);
      expect(result.value.proposedBySellerName).toBe('Bondi Pantry');
      expect(result.value.mergedIntoName).toBe('Nestlé');
      expect(result.value.aliases).toEqual(['NESTLE CO']);
      expect(result.value.unlinkedNames).toEqual([]);
      expect(result.value.unbrandedProductCount).toBeNull();
    });

    it('counts the products of each spelling and names the similar unlinked names', async () => {
      brands.seed(brandState(id(1), 'Nestlé'));
      brands.seedAlias(id(1), 'Nestle Oz');
      brands.seedAlias(id(1), 'Nst');
      brands.typedTexts.set(`${code}:${id(1)}`, [
        { text: 'Nestlé', count: 5 },
        { text: 'nestle oz', count: 2 },
        { text: 'NESTLE OZ', count: 1 },
      ]);
      brands.unbranded.set(`${code}:nestle-oz`, 4);
      brands.unbranded.set(`${code}:nestle.oz`, 1);
      brands.unbranded.set(`${code}:n.s.t`, 9);
      brands.unbranded.set(`${code}:other`, 9);
      const result = await build().get.execute(adminContext(), { brandId: id(1) });
      if (!result.ok) throw new Error(result.error.code);
      expect(result.value.aliasProducts).toEqual([
        { alias: 'Nestle Oz', productCount: 3 },
        { alias: 'Nst', productCount: 0 },
      ]);
      expect(result.value.unlinkedNames).toEqual([
        { name: 'n.s.t', productCount: 9 },
        { name: 'nestle-oz', productCount: 5 },
      ]);
      expect(result.value.unbrandedProductCount).toBeNull();
    });

    it('says how many products use the name of a proposal', async () => {
      brands.seed(brandState(id(1), 'Nestlé', { status: 'draft', proposedBySellerId: SELLER }));
      brands.unbranded.set(`${code}:nestlé`, 6);
      const result = await build().get.execute(adminContext(), { brandId: id(1) });
      expect(result.ok && result.value).toMatchObject({
        unbrandedProductCount: 6,
        unlinkedNames: [],
      });
    });
  });

  describe('the alias editor', () => {
    beforeEach(() => {
      brands.seed(brandState(id(1), 'Nestlé'));
      brands.seed(brandState(id(2), 'Arnott’s'));
      brands.seedAlias(id(1), 'Nestle');
      brands.seedAlias(id(2), 'Arnotts');
    });

    it('adds and removes spellings, links waiting products and gets a new version', async () => {
      brands.unbranded.set(`${code}:nestle australia`, 4);
      const result = await build().aliases.execute(adminContext(), {
        brandId: id(1),
        version: 1,
        aliases: ['  Nestle   Australia ', 'NESTLE AUSTRALIA'],
      });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value).toMatchObject({
        aliases: ['Nestle Australia'],
        added: 1,
        removed: 1,
        productsLinked: 4,
        moreToLink: false,
      });
      expect(result.value.brand.version).toBe(2);
      expect(audits.map((entry) => [entry.action, entry.after])).toEqual([
        ['catalog.brand.aliases-changed', { added: 1, removed: 1, productsLinked: 4 }],
      ]);
    });

    it('changes nothing and keeps the version when the list is the same apart from case', async () => {
      const result = await build().aliases.execute(adminContext(), {
        brandId: id(1),
        version: 1,
        aliases: ['NESTLE'],
      });
      expect(result.ok && result.value.brand.version).toBe(1);
      expect(audits).toEqual([]);
    });

    it('names the brand that holds a spelling, as alias or as name', async () => {
      const { aliases } = build();
      const asAlias = await aliases.execute(adminContext(), {
        brandId: id(1),
        version: 1,
        aliases: ['Nestle', 'arnotts'],
      });
      expect(asAlias).toEqual(
        err({
          code: 'brand.alias-taken',
          alias: 'arnotts',
          brands: [
            { id: id(2), slug: expect.any(String) as unknown, name: 'Arnott’s', status: 'active' },
          ],
        }),
      );
      const asName = await aliases.execute(adminContext(), {
        brandId: id(1),
        version: 1,
        aliases: ['ARNOTT’S'],
      });
      expect(asName.ok).toBe(false);
      expect(!asName.ok && asName.error.code).toBe('brand.alias-taken');
    });

    it('keeps nothing and asks for a retry when another save took a spelling meanwhile', async () => {
      // The unique index skipped the insert: the check saw the spelling free, the insert did not.
      brands.addAliases = () => Promise.resolve([]);
      const result = await build().aliases.execute(adminContext(), {
        brandId: id(1),
        version: 1,
        aliases: ['Nestle', 'Nestle Australia'],
      });
      expect(result).toEqual(err({ code: 'conflict.retry' }));
    });

    it('refuses the own name, a stale version, an archived brand and more than 20', async () => {
      const { aliases } = build();
      expect(
        await aliases.execute(adminContext(), { brandId: id(1), version: 1, aliases: ['nestlé'] }),
      ).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'aliases.0', code: 'same-as-name' }] }),
      );
      expect(
        await aliases.execute(adminContext(), { brandId: id(1), version: 3, aliases: [] }),
      ).toEqual(err({ code: 'conflict.stale' }));
      const many = Array.from({ length: 21 }, (_, n) => `Nestle ${n + 1}`);
      expect(
        await aliases.execute(adminContext(), { brandId: id(1), version: 1, aliases: many }),
      ).toEqual(err({ code: 'brand.alias-limit', max: 20 }));
      brands.seed(brandState(id(3), 'Old Brand', { status: 'archived' }));
      expect(
        await aliases.execute(adminContext(), { brandId: id(3), version: 1, aliases: ['x1'] }),
      ).toEqual(err({ code: 'brand.archived' }));
    });

    it('links no product to a draft brand', async () => {
      brands.seed(brandState(id(4), 'Zaytoon Farm', { status: 'draft' }));
      brands.unbranded.set(`${code}:zaytoon`, 2);
      const result = await build().aliases.execute(adminContext(), {
        brandId: id(4),
        version: 1,
        aliases: ['Zaytoon'],
      });
      expect(result.ok && result.value.productsLinked).toBe(0);
      expect(brands.unbranded.get(`${code}:zaytoon`)).toBe(2);
    });

    it('reads the list strictly', async () => {
      const { aliases } = build();
      expect(
        await aliases.execute(adminContext(), { brandId: id(1), version: 1, aliases: 'Nestle' }),
      ).toEqual(err({ code: 'validation.failed', fields: [{ path: 'aliases', code: 'type' }] }));
      expect(
        await aliases.execute(adminContext(), { brandId: id(1), version: 1, aliases: ['--'] }),
      ).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'aliases.0', code: 'no-letters' }] }),
      );
      expect(
        await aliases.execute(adminContext(), { brandId: id(1), version: 1, aliases: [1] }),
      ).toEqual(err({ code: 'validation.failed', fields: [{ path: 'aliases.0', code: 'type' }] }));
    });
  });
});
