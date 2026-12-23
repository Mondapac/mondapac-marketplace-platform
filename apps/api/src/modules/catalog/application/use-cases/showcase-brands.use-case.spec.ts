import type { Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork, UnitOfWorkOptions } from '../../../../platform/unit-of-work/unit-of-work';
import {
  MAX_BRAND_NAMES,
  MAX_BRAND_PRODUCT_IDS,
  MAX_SHOWCASE_BRAND_CARDS,
  MAX_SHOWCASE_BRAND_PRODUCTS,
} from '../../contracts/catalog.facade';
import type { BrandReader } from '../ports/brand.reader';

type BrandState = Awaited<ReturnType<BrandReader['liveBrandsByIds']>>[number];
import { ShowcaseBrandsSystemQuery } from './showcase-brands-system.use-case';
import { ShowcaseBrandsQuery } from './showcase-brands.use-case';

// `showcaseBrands` (showcases phase 1) on both Market fixtures: the anonymous query and its
// `-system` twin (the health job) share one read; each refuses the other actor. Cards keep the
// asked order and only what the reader calls active with a live product; product brands and a
// brand's products are ids only; a list over its cap is refused whole. The live rule itself is in
// the reader (test/db).

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const uuid = (n: number) => `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const brand = (n: number) => uuid(0xb00 + n) as Id<'Brand'>;
const product = (n: number) => uuid(0x900 + n) as Id<'Product'>;

describe.each(TEST_MARKETS)('showcaseBrands in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const gate = createUseCaseGate(markets, null);
  const units: { market: string; options: UnitOfWorkOptions | undefined }[] = [];
  const unitOfWork = {
    run: <T, E>(
      unitMarket: MarketContext,
      work: () => Promise<Result<T, E>>,
      options?: UnitOfWorkOptions,
    ) => {
      units.push({ market: unitMarket.marketId, options });
      return work();
    },
  } as unknown as UnitOfWork;
  let active: Map<Id<'Brand'>, string>;
  let brandOf: Map<Id<'Product'>, Id<'Brand'>>;
  let productsOf: Map<Id<'Brand'>, Id<'Product'>[]>;
  const asked: unknown[] = [];
  const brandReader = {
    liveBrandsByIds: (readMarket: MarketContext, ids: readonly Id<'Brand'>[]) => {
      asked.push({ market: readMarket.marketId, ids });
      // In no particular order, like the database.
      return Promise.resolve(
        [...ids].reverse().flatMap((id): BrandState[] =>
          active.has(id)
            ? [
                {
                  id,
                  slug: active.get(id)!,
                  name: `Name of ${active.get(id)!}`,
                  logoImageId: 'logo-1',
                  logoAlt: 'Logo',
                } as unknown as BrandState,
              ]
            : [],
        ),
      );
    },
    byIds: (_m: MarketContext, ids: readonly Id<'Brand'>[]) =>
      Promise.resolve(
        ids.map((id) => ({
          id,
          slug: `slug-${id.slice(-1)}`,
          name: 'Named',
          status: active.has(id) ? 'active' : 'draft',
          logoImageId: 'logo-1',
        })),
      ),
    publicBySlug: (_m: MarketContext, slug: string) =>
      Promise.resolve(slug === 'zaytoun' ? { brand: { id: brand(1) }, liveProductCount: 0 } : null),
    brandIdsOfLiveProducts: (_m: MarketContext, ids: readonly Id<'Product'>[]) =>
      Promise.resolve(
        new Map(ids.flatMap((id) => (brandOf.has(id) ? [[id, brandOf.get(id)!] as const] : []))),
      ),
    liveProductIdsById: (_m: MarketContext, id: Id<'Brand'>, limit: number) =>
      Promise.resolve((productsOf.get(id) ?? []).slice(0, limit)),
  } as unknown as BrandReader;
  const query = new ShowcaseBrandsQuery(gate, { unitOfWork, brandReader });
  const system = new ShowcaseBrandsSystemQuery(gate, { unitOfWork, brandReader });
  const anonymous = testCallContext(market, 'anonymous', 'brands-anon-0001');
  const systemContext = testCallContext(market, 'system', 'brands-system-0001');

  beforeEach(() => {
    units.length = 0;
    asked.length = 0;
    active = new Map();
    brandOf = new Map();
    productsOf = new Map();
  });

  it('declares the anonymous rule and a system twin; each refuses the other actor', async () => {
    expect(ShowcaseBrandsQuery.access).toEqual({
      name: 'catalog.showcase-brands',
      rule: { kind: 'anonymous' },
    });
    expect(ShowcaseBrandsSystemQuery.access).toEqual({
      name: 'catalog.showcase-brands-system',
      rule: { kind: 'system' },
    });
    const input = { kind: 'cards', brandIds: [] } as const;
    expect((await query.execute(systemContext, input)).ok).toBe(false);
    expect((await system.execute(anonymous, input)).ok).toBe(false);
    expect((await query.execute(anonymous, input)).ok).toBe(true);
    expect((await system.execute(systemContext, input)).ok).toBe(true);
  });

  it('answers cards in the asked order, only active brands with a live product, once each', async () => {
    active.set(brand(1), 'one');
    active.set(brand(3), 'three');

    const result = await query.execute(anonymous, {
      kind: 'cards',
      brandIds: [brand(3), brand(2), 'not-an-id', brand(1), brand(3)],
    });

    expect(result).toEqual({
      ok: true,
      value: {
        kind: 'cards',
        brands: [
          {
            id: brand(3),
            slug: 'three',
            name: 'Name of three',
            logoImageId: 'logo-1',
            logoAlt: 'Logo',
          },
          {
            id: brand(1),
            slug: 'one',
            name: 'Name of one',
            logoImageId: 'logo-1',
            logoAlt: 'Logo',
          },
        ],
      },
    });
    expect(asked).toEqual([{ market: code, ids: [brand(3), brand(2), brand(1)] }]);
    expect(units).toEqual([{ market: code, options: { readOnly: true } }]);
  });

  it('names active brands without asking for a live product, never a draft one', async () => {
    active.set(brand(1), 'one');
    expect(
      await query.execute(anonymous, { kind: 'names', brandIds: [brand(1), brand(2), 'x'] }),
    ).toEqual({
      ok: true,
      value: { kind: 'names', brands: [{ id: brand(1), slug: 'slug-1', name: 'Named' }] },
    });
    // The live-product read is not asked.
    expect(asked).toEqual([]);
    const tooMany = Array.from({ length: MAX_BRAND_NAMES + 1 }, (_, i) => brand(i));
    expect((await query.execute(anonymous, { kind: 'names', brandIds: tooMany })).ok).toBe(false);
  });

  it('answers the id of the active brand with a slug, and null for any other text', async () => {
    const idOf = async (slug: unknown) => {
      const answer = await query.execute(anonymous, { kind: 'by-slug', slug: slug as string });
      return answer.ok && answer.value.kind === 'by-slug' ? answer.value.brandId : 'refused';
    };
    expect(await idOf('zaytoun')).toBe(brand(1));
    expect(await idOf('unknown')).toBeNull();
    units.length = 0;
    expect(await idOf('Not a slug')).toBeNull();
    expect(await idOf(7)).toBe('refused');
    expect(units).toEqual([]);
  });

  it('answers the brand of each live product, and a brand’s live products (cut, said so)', async () => {
    brandOf.set(product(1), brand(1));
    productsOf.set(
      brand(1),
      Array.from({ length: MAX_BRAND_PRODUCT_IDS + 1 }, (_, i) => product(i + 1)),
    );

    const brands = await system.execute(systemContext, {
      kind: 'product-brands',
      productIds: [product(1), product(2)],
    });
    expect(brands.ok && brands.value.kind === 'product-brands' && [...brands.value.brands]).toEqual(
      [[product(1), brand(1)]],
    );

    const products = await system.execute(systemContext, {
      kind: 'brand-products',
      brandId: brand(1),
    });
    expect(
      products.ok && products.value.kind === 'brand-products' && products.value.products.truncated,
    ).toBe(true);
    expect(
      products.ok && products.value.kind === 'brand-products' && products.value.products.productIds,
    ).toHaveLength(MAX_BRAND_PRODUCT_IDS);
    expect(
      await query.execute(anonymous, { kind: 'brand-products', brandId: 'drop table' }),
    ).toEqual({
      ok: true,
      value: { kind: 'brand-products', products: { productIds: [], truncated: false } },
    });
  });

  it('refuses a list over its cap whole, without reading', async () => {
    const tooManyBrands = Array.from({ length: MAX_SHOWCASE_BRAND_CARDS + 1 }, (_, i) => brand(i));
    const tooManyProducts = Array.from({ length: MAX_SHOWCASE_BRAND_PRODUCTS + 1 }, (_, i) =>
      product(i),
    );

    expect(await query.execute(anonymous, { kind: 'cards', brandIds: tooManyBrands })).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'brandIds', code: 'count' }] },
    });
    expect(
      await query.execute(anonymous, { kind: 'product-brands', productIds: tooManyProducts }),
    ).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'productIds', code: 'count' }] },
    });
    expect(units).toEqual([]);
  });
});
