import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { Temporal } from '@mondapac/shared-kernel';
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
  MemoryBrands,
} from '../../../../../test/support/catalog-brand-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { BrandListQuery, BrandPageFilter, BrandPageQuery } from '../ports/brand.reader';
import { brandSourceFingerprint } from '../brands/brand-texts';
import { BrandList, type BrandListInput } from './brand-list.use-case';

// `brand.list` filters in memory, on both Market fixtures: origin country (exact), the creation
// window (from inclusive, to exclusive) and status, applied the same way to the count, the page and
// the older cursor read; malformed values are refused before any read.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-11-19T03:00:00Z');
const at = (iso: string) => Temporal.Instant.from(iso);

const brandId = (n: number): Id<'Brand'> =>
  `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}` as Id<'Brand'>;

describe.each(['AU', 'ZZ'] as const)('brand list filters in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const ids = new SequenceIdGenerator(new FixedClock(T0));

  const admin = (): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
    );

  function setup() {
    const brands = new MemoryBrands();
    brands.seed(
      brandState(brandId(1), 'Acme Tea', {
        originCountry: 'AU',
        createdAt: at('2026-10-01T00:00:00Z'),
      }),
    );
    brands.seed(
      brandState(brandId(2), 'Bondi Foods', {
        originCountry: 'AU',
        createdAt: at('2026-11-01T00:00:00Z'),
      }),
    );
    brands.seed(
      brandState(brandId(3), 'Kiwi Kitchen', {
        originCountry: 'NZ',
        createdAt: at('2026-11-10T00:00:00Z'),
      }),
    );
    brands.seed(
      brandState(brandId(4), 'Draft Brand', {
        status: 'draft',
        originCountry: 'AU',
        createdAt: at('2026-11-05T00:00:00Z'),
      }),
    );
    const check: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
    let units = 0;
    const unitOfWork = {
      run: <T, E>(_m: MarketContext, work: () => Promise<Result<T, E>>) => {
        units += 1;
        return work();
      },
    } as unknown as UnitOfWork;
    const seen: { counts: BrandPageFilter[]; pages: BrandPageQuery[]; lists: BrandListQuery[] } = {
      counts: [],
      pages: [],
      lists: [],
    };
    const [count, page, list] = [
      brands.count.bind(brands),
      brands.page.bind(brands),
      brands.list.bind(brands),
    ];
    brands.count = (m, filter) => (seen.counts.push(filter), count(m, filter));
    brands.page = (m, query) => (seen.pages.push(query), page(m, query));
    brands.list = (m, query) => (seen.lists.push(query), list(m, query));
    const useCase = new BrandList(createUseCaseGate(markets, check), {
      unitOfWork,
      brandReader: brands,
      policy: brandLocales(),
      brandEditProbe: { execute: () => Promise.resolve({ ok: true }) },
      sellerNames: {
        storeNames: (_context, ids) =>
          Promise.resolve(new Map(ids.map((id) => [id, `Store ${id.slice(-4)}`]))),
      },
    });
    return { useCase, seen, brands, units: () => units };
  }

  const namesOf = (result: Result<{ items: readonly { name: string }[] }, unknown>) => {
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value.items.map((item) => item.name);
  };

  it('filters by origin country, exactly, in the count and the page', async () => {
    const { useCase, seen } = setup();
    const result = await useCase.execute(admin(), { originCountry: 'NZ' });
    expect(namesOf(result)).toEqual(['Kiwi Kitchen']);
    expect(result.ok && result.value.total).toBe(1);
    expect(seen.counts[0]).toMatchObject({
      originCountry: 'NZ',
      createdFrom: null,
      createdTo: null,
    });
    expect(seen.pages[0]).toMatchObject({ originCountry: 'NZ' });
  });

  it('counts the translations of each brand and filters by a missing language', async () => {
    const { useCase, brands, seen } = setup();
    const brand = [...brands.brands.values()].find((row) => row.name === 'Acme Tea')!;
    const text = {
      summary: 'x',
      updatedAt: at('2026-12-01T00:00:00Z'),
      updatedBy: brandId(90) as unknown as Id<'Account'>,
    };
    await brands.saveText(market, brand.id, {
      ...text,
      locale: 'fa',
      sourceFingerprint: brandSourceFingerprint(brand),
    });
    await brands.saveText(market, brand.id, {
      ...text,
      locale: 'ar',
      sourceFingerprint: 'an older source text',
    });
    const all = await useCase.execute(admin(), {});
    if (!all.ok) throw new Error(all.error.code);
    expect(
      Object.fromEntries(all.value.items.map((item) => [item.name, item.translations])),
    ).toMatchObject({ 'Acme Tea': { done: 1, total: 2 }, 'Kiwi Kitchen': { done: 0, total: 2 } });
    // One that needs an update is not missing.
    for (const missingLocale of ['fa', 'ar']) {
      expect(namesOf(await useCase.execute(admin(), { missingLocale }))).not.toContain('Acme Tea');
    }
    expect(seen.counts.at(-1)).toMatchObject({ missingLocale: 'ar' });
    expect(await useCase.execute(admin(), { missingLocale: 'Farsi!' })).toMatchObject({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'missingLocale', code: 'format' }] },
    });
  });

  it('looks brands up by their ids, whatever their status, on both reads', async () => {
    const { useCase } = setup();
    const ids = [brandId(4), brandId(1), brandId(99)].join(',');
    const paged = await useCase.execute(admin(), { ids });
    expect(namesOf(paged)).toEqual(['Acme Tea', 'Draft Brand']);
    expect(paged.ok && paged.value.total).toBe(2);
    expect(namesOf(await useCase.execute(admin(), { ids, limit: 10 }))).toEqual([
      'Acme Tea',
      'Draft Brand',
    ]);
  });

  it('refuses ids that are not 1 to 100 brand ids, before any read', async () => {
    const { useCase, units } = setup();
    const many = Array.from({ length: 101 }, (_, n) => brandId(n + 1)).join(',');
    for (const [ids, code] of [
      ['nope', 'format'],
      [`${brandId(1)},`, 'format'],
      [many, 'length'],
      [[brandId(1)], 'type'],
    ] as const) {
      expect(await useCase.execute(admin(), { ids })).toMatchObject({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'ids', code }] },
      });
    }
    expect(units()).toBe(0);
  });

  it('filters by the creation window: createdFrom inclusive, createdTo exclusive', async () => {
    const { useCase, seen } = setup();
    const result = await useCase.execute(admin(), {
      createdFrom: '2026-11-01T10:00:00+10:00',
      createdTo: '2026-11-10T00:00:00Z',
    });
    // Bondi Foods is created exactly at createdFrom (in), Kiwi Kitchen exactly at createdTo (out).
    expect(namesOf(result)).toEqual(['Bondi Foods', 'Draft Brand']);
    expect(seen.pages[0]).toMatchObject({
      createdFrom: at('2026-11-01T00:00:00Z'),
      createdTo: at('2026-11-10T00:00:00Z'),
    });
  });

  it('combines the filters with status and the search, on the cursor read too', async () => {
    const { useCase, seen } = setup();
    const paged = await useCase.execute(admin(), {
      status: 'active',
      originCountry: 'AU',
      createdFrom: '2026-10-15T00:00:00Z',
    });
    expect(namesOf(paged)).toEqual(['Bondi Foods']);
    const cursor = await useCase.execute(admin(), { originCountry: 'AU', q: 'n', limit: 10 });
    expect(namesOf(cursor)).toEqual(['Bondi Foods', 'Draft Brand']);
    expect(seen.lists[0]).toMatchObject({ originCountry: 'AU', search: 'n', afterId: null });
  });

  it('shows product, seller and alias counts, the proposing store and the merge target', async () => {
    const { useCase, brands } = setup();
    brands.productCounts.set(`${market.marketId}:${brandId(1)}`, 7);
    brands.sellerCounts.set(`${market.marketId}:${brandId(1)}`, 3);
    brands.seedAlias(brandId(1), 'Acme');
    brands.seedAlias(brandId(1), 'ACME Tea Co');
    const seller = '01990000-0000-7000-8000-0000000000aa' as Id<'Seller'>;
    brands.seed(
      brandState(brandId(4), 'Draft Brand', { status: 'draft', proposedBySellerId: seller }),
    );
    brands.seed(
      brandState(brandId(5), 'Old Acme', { status: 'archived', mergedIntoId: brandId(1) }),
    );
    const result = await useCase.execute(admin(), { pageSize: 10 });
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    const row = (name: string) => result.value.items.find((item) => item.name === name)!;
    expect(row('Acme Tea')).toMatchObject({ productCount: 7, sellerCount: 3, aliasCount: 2 });
    expect(row('Bondi Foods')).toMatchObject({ productCount: 0, sellerCount: 0, aliasCount: 0 });
    expect(row('Draft Brand').proposedBySellerName).toBe('Store 00aa');
    expect(row('Acme Tea').proposedBySellerName).toBeNull();
    expect(row('Old Acme').mergedIntoName).toBe('Acme Tea');
    expect(row('Acme Tea').mergedIntoName).toBeNull();
  });

  it('filters by the three switches and sorts by product count', async () => {
    const { useCase, brands, seen } = setup();
    brands.productCounts.set(`${market.marketId}:${brandId(1)}`, 2);
    brands.productCounts.set(`${market.marketId}:${brandId(3)}`, 9);
    brands.seed(brandState(brandId(2), 'Bondi Foods', { logoImageId: crypto.randomUUID() }));
    brands.seed(
      brandState(brandId(4), 'Draft Brand', {
        status: 'draft',
        proposedBySellerId: '01990000-0000-7000-8000-0000000000aa' as Id<'Seller'>,
      }),
    );
    expect(namesOf(await useCase.execute(admin(), { onlyWithoutLogo: 'true' }))).toEqual([
      'Acme Tea',
      'Draft Brand',
      'Kiwi Kitchen',
    ]);
    expect(namesOf(await useCase.execute(admin(), { onlyWithoutProducts: 'true' }))).toEqual([
      'Bondi Foods',
      'Draft Brand',
    ]);
    expect(namesOf(await useCase.execute(admin(), { onlyProposedBySellers: true }))).toEqual([
      'Draft Brand',
    ]);
    expect(
      namesOf(await useCase.execute(admin(), { sort: 'products', direction: 'desc' })),
    ).toEqual(['Kiwi Kitchen', 'Acme Tea', 'Bondi Foods', 'Draft Brand']);
    expect(seen.pages.at(-1)).toMatchObject({ sort: 'products', direction: 'desc' });
    // "false" and "0" switch a filter off; anything else is refused.
    expect(namesOf(await useCase.execute(admin(), { onlyWithoutLogo: 'false' }))).toHaveLength(4);
    expect(await useCase.execute(admin(), { onlyWithoutLogo: 'maybe' })).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'onlyWithoutLogo', code: 'type' }] },
    });
  });

  it('names the nearest active brand of each proposal, from one read for the page', async () => {
    const { useCase, brands } = setup();
    const spellings = jest.spyOn(brands, 'activeSpellings');
    brands.seed(brandState(brandId(5), 'Draft Brands'));
    brands.seed(brandState(brandId(6), 'Draft Brand Foods'));
    brands.seed(brandState(brandId(7), 'Draft Brando', { status: 'archived' }));
    brands.seed(brandState(brandId(8), 'Bondi Food', { status: 'draft' }));
    brands.seed(brandState(brandId(9), 'Zebra', { status: 'draft' }));

    for (const input of [{}, { limit: 50 }]) {
      spellings.mockClear();
      const result = await useCase.execute(admin(), input);
      if (!result.ok) throw new Error(JSON.stringify(result.error));
      const similar = Object.fromEntries(
        result.value.items.map((item) => [item.name, item.similar]),
      );
      expect(similar).toMatchObject({
        'Draft Brand': { id: brandId(5), name: 'Draft Brands', others: 1 },
        'Bondi Food': { id: brandId(2), name: 'Bondi Foods', others: 0 },
        Zebra: null,
        // Only a proposal is compared.
        'Draft Brands': null,
        'Draft Brando': null,
      });
      expect(spellings).toHaveBeenCalledTimes(1);
    }
    spellings.mockClear();
    await useCase.execute(admin(), { status: 'active' });
    expect(spellings).not.toHaveBeenCalled();
  });

  it('treats empty values as no filter', async () => {
    const { useCase } = setup();
    const result = await useCase.execute(admin(), {
      originCountry: '',
      createdFrom: '',
      createdTo: '',
    });
    expect(namesOf(result)).toHaveLength(4);
  });

  it.each([
    [{ status: 'gone' }, 'status', 'unknown'],
    [{ originCountry: 'au' }, 'originCountry', 'format'],
    [{ originCountry: 'AUS' }, 'originCountry', 'format'],
    [{ originCountry: 'A\u0007' }, 'originCountry', 'format'],
    [{ originCountry: ['AU'] }, 'originCountry', 'type'],
    [{ createdFrom: '2026-11-01' }, 'createdFrom', 'format'],
    [{ createdFrom: '2026-11-01T00:00:00' }, 'createdFrom', 'format'],
    [{ createdTo: '2026-11-01T00:00:00Z\u0000' }, 'createdTo', 'format'],
    [{ createdTo: 7 }, 'createdTo', 'format'],
    [
      { createdFrom: '2026-11-02T00:00:00Z', createdTo: '2026-11-01T00:00:00Z' },
      'createdTo',
      'range',
    ],
    [{ createdAt: '2026-11-01T00:00:00Z' }, 'createdAt', 'unknown'],
  ])('refuses %j as validation.failed before any read', async (input, path, reason) => {
    const { useCase, units } = setup();
    expect(await useCase.execute(admin(), input as BrandListInput)).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path, code: reason }] },
    });
    expect(units()).toBe(0);
  });
});
