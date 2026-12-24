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
  brandState,
  MemoryBrandMerges,
  MemoryBrands,
} from '../../../../../test/support/catalog-brand-fakes';
import { RecordingOutbox } from '../../../../../test/support/catalog-tag-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { BrandMergeUndo } from './brand-merge-undo.use-case';
import { BrandMerge } from './brand-merge.use-case';
import { PublicBrandQuery } from './public-brand.use-case';

// Brands upgrade PR 2.4 (design admin/brands-upgrade v3 section 9): the slug of a merged brand
// answers the active brand at the end of its merges, temporary while an Undo may still bring the
// address back and permanent after that, at most 5 merges deep; everything else is not-found.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-24T10:00:00Z');
const DAY = 24;
const id = (n: number) =>
  `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}` as Id<'Brand'>;
const SELLER = '01990000-0000-7000-8000-0000000000a3' as Id<'Seller'>;

describe.each(['AU', 'ZZ'] as const)('the public address of a merged brand in %s', (code) => {
  const market = testMarketContext(code, 'default');
  const otherMarket = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  const admin = (m: MarketContext): CallContext =>
    testCallContext(
      m,
      testAuthenticatedActor(m, {
        population: 'admin',
        accountId: '01990000-0000-7000-8000-0000000000a1' as never,
        sessionId: '01990000-0000-7000-8000-0000000000a2' as never,
        sellerId: null,
      }),
    );

  let brands: MemoryBrands;
  let merges: MemoryBrandMerges;
  let ids: SequenceIdGenerator;
  let published: readonly string[];
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const unitOfWork = {
    run: <T, E>(_m: MarketContext, work: () => Promise<Result<T, E>>) => work(),
  } as unknown as UnitOfWork;
  const audit = { record: () => Promise.resolve() };
  const at = (hours: number) => new FixedClock(T0.add({ hours }));

  const read = async (slug: string, hours = 0, m: MarketContext = market) => {
    const result = await new PublicBrandQuery(gate, {
      unitOfWork,
      brandReader: brands,
      merges,
      marketLocales: { published: () => published, writable: () => ['en', 'fa', 'ar'] },
      clock: at(hours),
    }).execute(testCallContext(m, 'anonymous', 'public-brand-0001'), { slug });
    return result.ok ? result.value : result.error.code;
  };
  const merge = async (source: number, target: number, hours = 0, m: MarketContext = market) => {
    const result = await new BrandMerge(gate, {
      unitOfWork,
      brands,
      merges,
      clock: at(hours),
      audit,
      outbox: new RecordingOutbox(),
      ids,
    }).execute(admin(m), { brandId: id(target), sourceBrandIds: [id(source)] });
    if (!result.ok) throw new Error(result.error.code);
    return result.value.merged[0]!.mergeId!;
  };
  const undo = async (mergeId: string, hours: number, m: MarketContext = market) => {
    const result = await new BrandMergeUndo(gate, {
      unitOfWork,
      brands,
      merges,
      clock: at(hours),
      audit,
      outbox: new RecordingOutbox(),
    }).execute(admin(m), { mergeId });
    if (!result.ok) throw new Error(result.error.code);
  };

  beforeEach(() => {
    brands = new MemoryBrands();
    merges = new MemoryBrandMerges(brands);
    ids = new SequenceIdGenerator(new FixedClock(T0));
    published = ['en', 'fa'];
    for (let n = 1; n <= 7; n += 1) brands.seed(brandState(id(n), `Brand ${n}`));
  });

  it('is temporary for the 30 days of Undo and permanent after them', async () => {
    await merge(1, 2);
    const temporary = { redirectTo: 'brand-2', permanent: false };
    expect(await read('brand-1')).toEqual(temporary);
    // The last moment Undo is still allowed.
    expect(await read('brand-1', 30 * DAY)).toEqual(temporary);
    expect(await read('brand-1', 30 * DAY + 1)).toEqual({ ...temporary, permanent: true });
    expect(await read('brand-2')).toMatchObject({ slug: 'brand-2', name: 'Brand 2' });
  });

  it('ends with an Undo: the brand has its own page again', async () => {
    const mergeId = await merge(1, 2);
    await undo(mergeId, 5);
    expect(await read('brand-1', 6)).toMatchObject({ slug: 'brand-1' });
  });

  it('is temporary while any merge of a chain can be undone', async () => {
    await merge(1, 2);
    await merge(2, 3, 20 * DAY);
    expect(await read('brand-1', 31 * DAY)).toEqual({ redirectTo: 'brand-3', permanent: false });
    expect(await read('brand-1', 51 * DAY)).toEqual({ redirectTo: 'brand-3', permanent: true });
  });

  it('follows 5 merges and no more', async () => {
    for (let n = 1; n <= 5; n += 1) await merge(n, n + 1);
    expect(await read('brand-1')).toMatchObject({ redirectTo: 'brand-6' });
    await merge(6, 7);
    expect(await read('brand-1')).toBe('brand.not-found');
    expect(await read('brand-2')).toMatchObject({ redirectTo: 'brand-7' });
  });

  it('is not-found when the last brand was archived, and for a loop in the data', async () => {
    await merge(1, 2);
    brands.seed(brandState(id(2), 'Brand 2', { status: 'archived' }));
    expect(await read('brand-1')).toBe('brand.not-found');
    brands.seed(brandState(id(2), 'Brand 2', { status: 'archived', mergedIntoId: id(1) }));
    expect(await read('brand-1')).toBe('brand.not-found');
  });

  it('never tells of a proposal merged before it was approved, but keeps an approved one', async () => {
    const proposal = { status: 'draft', proposedBySellerId: SELLER, approvedBy: null } as const;
    brands.seed(brandState(id(1), 'Brand 1', proposal));
    await merge(1, 2);
    expect(await read('brand-1')).toBe('brand.not-found');

    brands.seed(
      brandState(id(3), 'Brand 3', {
        ...proposal,
        status: 'active',
        approvedBy: '01990000-0000-7000-8000-0000000000a1' as Id<'Account'>,
      }),
    );
    await merge(3, 2);
    expect(await read('brand-3')).toMatchObject({ redirectTo: 'brand-2' });
  });

  it('is permanent at once for a merge made before merges had records: it has no Undo', async () => {
    brands.seed(brandState(id(1), 'Brand 1', { status: 'archived', mergedIntoId: id(2) }));
    expect(await read('brand-1')).toEqual({ redirectTo: 'brand-2', permanent: true });
  });

  // Brands upgrade PR 3.3: what the page shows per language, to search engines and in the header.
  describe('the texts of the page', () => {
    const text = (locale: string, summary: string) => brands.seedText(id(1), locale, summary);

    it('gives the source text and the translations of the published languages only', async () => {
      brands.seed(brandState(id(1), 'Brand 1', { summary: 'Fine tea.' }));
      text('fa', 'چای\u200cهای خوب');
      text('ar', 'شاي');
      expect(await read('brand-1')).toMatchObject({
        summary: 'Fine tea.',
        summaryLocale: 'en',
        texts: [{ locale: 'fa', summary: 'چای\u200cهای خوب' }],
      });
      // Turned off, or a store that could not be read: the source text alone.
      published = ['en'];
      expect(await read('brand-1')).toMatchObject({ summary: 'Fine tea.', texts: [] });
    });

    it('gives a brand written in another language than the default as that language', async () => {
      brands.seed(brandState(id(1), 'Brand 1', { summary: 'شاي', summaryLocale: 'ar' }));
      text('en', 'Fine tea.');
      expect(await read('brand-1')).toMatchObject({
        summary: 'شاي',
        summaryLocale: 'ar',
        texts: [{ locale: 'en', summary: 'Fine tea.' }],
      });
    });

    it('gives the search texts and the focus point, and nothing else of the brand', async () => {
      brands.seed(
        brandState(id(1), 'Brand 1', {
          seo: { title: 'Tea', description: 'All about tea', noindex: true },
          headerFocus: { x: 0, y: 100 },
        }),
      );
      const page = await read('brand-1');
      expect(page).toMatchObject({
        seo: { title: 'Tea', description: 'All about tea', noindex: true },
        headerFocus: { x: 0, y: 100 },
      });
      expect(Object.keys(page as object).sort()).toEqual([
        'headerFocus',
        'headerImageId',
        'logoAlt',
        'logoImageId',
        'name',
        'originCountry',
        'productCount',
        'seo',
        'slug',
        'summary',
        'summaryLocale',
        'texts',
      ]);
    });
  });

  describe('with the merge run in more than one Market', () => {
    it('a Market without a run follows the one merge there is', async () => {
      await merge(1, 2);
      expect(await read('brand-1', 30 * DAY, otherMarket)).toMatchObject({ permanent: false });
      expect(await read('brand-1', 31 * DAY, otherMarket)).toMatchObject({ permanent: true });
    });

    it('stays temporary where this Market undid it and the other still may', async () => {
      const mergeId = await merge(1, 2);
      await merge(1, 2, 20 * DAY, otherMarket);
      await undo(mergeId, 25 * DAY);
      // The other Market may undo until day 50, which brings the brand back for everybody.
      expect(await read('brand-1', 40 * DAY)).toEqual({ redirectTo: 'brand-2', permanent: false });
      await undo(mergeId, 45 * DAY, otherMarket);
      expect(await read('brand-1', 46 * DAY)).toMatchObject({ slug: 'brand-1' });
    });
  });
});
