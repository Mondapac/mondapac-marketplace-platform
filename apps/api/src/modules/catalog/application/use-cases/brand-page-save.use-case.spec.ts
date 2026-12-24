import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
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
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { ContentFilter } from '../../../../platform/content-filter/content-filter';
import type { ContentLanguage } from '../../../../platform/languages/content-languages';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BRAND_EDIT, CATALOG_BRAND_READ } from '../../contracts/permissions';
import type { BrandState } from '../../domain/brand';
import { brandSourceFingerprint } from '../brands/brand-texts';
import { BrandLanguages } from './brand-languages.use-case';
import {
  BrandPageSave,
  type BrandPageSaveInput,
  type BrandPageSaveOutput,
} from './brand-page-save.use-case';

// The brand page's one Save (brands upgrade PR 3.1) in memory, on both Market fixtures: every part
// in one version, a part left out untouched, translations that never go by accident and know the
// source text they were made from, and nothing written when any part is refused. The unit is a
// fake; that a refusal rolls the database back is proved in test/db/catalog-brand-texts.db-spec.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-24T01:00:00Z');
const ACME = '01990000-0000-7000-8000-00000000c801' as Id<'Brand'>;
const OTHER = '01990000-0000-7000-8000-00000000c802' as Id<'Brand'>;
const HEADER = '01990000-0000-7000-8000-00000000d001';
const LOGO = '01990000-0000-7000-8000-00000000d002';
const BLOCKED = 'zzblockedzz';

describe.each(['AU', 'ZZ'] as const)('brand page save in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const contextOf = (population: 'admin' | 'seller'): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: '01990000-0000-7000-8000-0000000000a1' as never,
        sessionId: '01990000-0000-7000-8000-0000000000a2' as never,
        sellerId:
          population === 'seller' ? ('01990000-0000-7000-8000-0000000000b9' as never) : null,
      }),
    );
  let brands: MemoryBrands;
  let images: MemoryBrandImages;
  let audits: AuditEntry[];
  let granted: string[];

  const check: AuthorisationCheck = {
    check: (_context, declaration) =>
      Promise.resolve(
        declaration.rule.kind === 'permissions' &&
          declaration.rule.allOf.every((key) => granted.includes(key))
          ? { allowed: true }
          : { allowed: false, denial: { code: 'access.denied' } },
      ),
  };
  const unitOfWork = {
    run: <T, E>(_m: MarketContext, work: () => Promise<Result<T, E>>) => work(),
  } as unknown as UnitOfWork;
  const save = (
    input: Omit<BrandPageSaveInput, 'brandId'> & { brandId?: unknown },
    {
      locales = ['en', 'fa', 'ar'],
      population = 'admin',
    }: { locales?: string[]; population?: 'admin' | 'seller' } = {},
  ) => {
    const filter = new ContentFilter(markets);
    return new BrandPageSave(createUseCaseGate(markets, check), {
      unitOfWork,
      brands,
      brandImages: images,
      clock: new FixedClock(T0),
      audit: {
        record: (_c, entry) => {
          audits.push(entry);
          return Promise.resolve();
        },
      },
      contentFilter: {
        isBlocked: (m: MarketContext, text: string) =>
          text.includes(BLOCKED) || filter.isBlocked(m, text),
      } as ContentFilter,
      policy: brandLocales(locales),
    }).execute(contextOf(population), { brandId: ACME, ...input });
  };
  const saved = async (...args: Parameters<typeof save>): Promise<BrandPageSaveOutput> => {
    const result = await save(...args);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const problemsOf = async (...args: Parameters<typeof save>) => {
    const result = await save(...args);
    return !result.ok && result.error.code === 'validation.failed' ? result.error.fields : result;
  };
  const stored = (): BrandState => brands.brands.get(ACME)!;
  const seedText = (locale: string, summary: string, source: BrandState = stored()) =>
    brands.saveText(market, ACME, {
      locale,
      summary,
      sourceFingerprint: brandSourceFingerprint(source),
      updatedAt: Temporal.Instant.from('2026-12-01T00:00:00Z'),
      updatedBy: '01990000-0000-7000-8000-0000000000a9' as Id<'Account'>,
    });

  beforeEach(() => {
    brands = new MemoryBrands();
    images = new MemoryBrandImages();
    images.seed(HEADER, 'header');
    images.seed(LOGO, 'logo');
    audits = [];
    granted = [CATALOG_BRAND_EDIT.key];
    brands.seed(brandState(ACME, 'Acme Tea', { summary: 'Fine tea.' }));
    brands.seed(brandState(OTHER, 'Fuji Foods'));
    brands.seedAlias(OTHER, 'Fuji Co');
  });

  it('saves every part in one version, with one row of each audit action', async () => {
    brands.unbranded.set(`${market.marketId}:acme leaf`, 3);
    const answer = await saved({
      version: 1,
      content: { name: 'Acme Tea House', summary: 'New tea.', headerImageId: HEADER },
      texts: [{ locale: 'fa', summary: 'چای تازه' }],
      seo: { title: 'Acme', description: null, noindex: true },
      headerFocus: { x: 20, y: 80 },
      aliases: ['Acme Leaf'],
    });
    expect(answer).toMatchObject({
      brand: {
        version: 2,
        name: 'Acme Tea House',
        summary: 'New tea.',
        summaryLocale: 'en',
        summaryChangedAt: T0.toString(),
        seo: { title: 'Acme', description: null, noindex: true },
        headerFocus: { x: 20, y: 80 },
      },
      texts: [{ locale: 'fa', summary: 'چای تازه', status: 'translated' }],
      translations: { done: 1, total: 2 },
      aliases: ['Acme Leaf'],
      added: 1,
      removed: 0,
      productsLinked: 3,
      moreToLink: false,
    });
    expect(answer.texts[0]!.sourceFingerprint).toBe(answer.brand.sourceFingerprint);
    expect(audits.map((entry) => [entry.action, entry.after])).toEqual([
      [
        'catalog.brand.edited',
        {
          status: 'active',
          nameChanged: true,
          slugChanged: false,
          summaryChanged: true,
          originCountryChanged: false,
          imagesChanged: true,
          seoChanged: true,
          focusChanged: true,
          textsChanged: true,
        },
      ],
      ['catalog.brand.aliases-changed', { added: 1, removed: 0, productsLinked: 3 }],
    ]);
  });

  it('leaves every part that is not sent as it is', async () => {
    await saved({
      version: 1,
      seo: { title: 'Acme', description: 'Tea from Sydney', noindex: true },
      headerFocus: { x: 1, y: 2 },
      texts: [{ locale: 'ar', summary: 'شاي' }],
      aliases: ['Acme Co'],
    });
    const answer = await saved({ version: 2, texts: [{ locale: 'fa', summary: 'چای' }] });
    expect(answer).toMatchObject({
      brand: {
        version: 3,
        name: 'Acme Tea',
        summary: 'Fine tea.',
        summaryChangedAt: null,
        seo: { title: 'Acme', description: 'Tea from Sydney', noindex: true },
        headerFocus: { x: 1, y: 2 },
      },
      aliases: ['Acme Co'],
      translations: { done: 2, total: 2 },
    });
    expect(answer.texts.map((text) => text.locale)).toEqual(['ar', 'fa']);
  });

  it('removes a translation only when it is sent as null', async () => {
    await seedText('fa', 'چای');
    await seedText('ar', 'شاي');
    const answer = await saved({ version: 1, texts: [{ locale: 'fa', summary: null }] });
    expect(answer.texts.map((text) => text.locale)).toEqual(['ar']);
    expect(await problemsOf({ version: 2, texts: [{ locale: 'ar' }] })).toEqual([
      { path: 'texts.ar.summary', code: 'required' },
    ]);
  });

  it('marks the translations of an older source text and settles them one by one', async () => {
    await seedText('fa', 'چای');
    await seedText('ar', 'شاي');
    const changed = await saved({
      version: 1,
      content: { name: 'Acme Tea', summary: 'Best tea.' },
    });
    expect(changed.texts.map((text) => text.status)).toEqual(['needs-update', 'needs-update']);
    expect(changed.translations).toEqual({ done: 0, total: 2 });

    // The same text sent again without a fingerprint says nothing about the new source.
    const again = await saved({ version: 2, texts: [{ locale: 'fa', summary: 'چای' }] });
    expect(again.brand.version).toBe(2);
    expect(again.translations.done).toBe(0);

    // "Still correct": the same text with the present source's fingerprint. A new text needs none.
    const settled = await saved({
      version: 2,
      texts: [
        { locale: 'fa', summary: 'چای', sourceFingerprint: changed.brand.sourceFingerprint },
        { locale: 'ar', summary: 'أفضل شاي' },
      ],
    });
    expect(settled.translations).toEqual({ done: 2, total: 2 });
  });

  it('keeps a text made from the source shown on the page behind when the source changes too', async () => {
    const shown = brandSourceFingerprint(stored());
    const answer = await saved({
      version: 1,
      content: { name: 'Acme Tea', summary: 'Best tea.' },
      texts: [{ locale: 'fa', summary: 'چای', sourceFingerprint: shown }],
    });
    expect(answer.texts).toMatchObject([{ status: 'needs-update', sourceFingerprint: shown }]);
    expect(
      await problemsOf({
        version: 2,
        texts: [{ locale: 'fa', summary: 'x', sourceFingerprint: 'f'.repeat(64) }],
      }),
    ).toEqual([{ path: 'texts.fa.sourceFingerprint', code: 'unknown' }]);
  });

  it('keeps a turned-off language’s text, counts it nowhere and refuses to change it', async () => {
    await seedText('fa', 'چای');
    const only = { locales: ['en', 'ar'] };
    const answer = await saved({ version: 1, headerFocus: { x: 1, y: 1 } }, only);
    expect(answer.texts.map((text) => text.locale)).toEqual(['fa']);
    expect(answer.translations).toEqual({ done: 0, total: 1 });
    expect(
      await problemsOf({ version: 2, texts: [{ locale: 'fa', summary: null }] }, only),
    ).toEqual([{ path: 'texts.0.locale', code: 'not-writable' }]);
  });

  it('names the problems of every part at once and writes nothing', async () => {
    expect(
      await problemsOf({
        version: 1,
        content: { name: '', slug: 'Bad Slug', extra: 1 },
        texts: [
          { locale: 'en', summary: 'x' },
          { locale: 'fa', summary: `چای ${BLOCKED}` },
        ],
        seo: { title: BLOCKED, noindex: false },
        headerFocus: { x: 200, y: 0 },
        aliases: ['!!'],
      }),
    ).toEqual([
      { path: 'content.extra', code: 'unknown' },
      { path: 'seo.title', code: 'blocked-term' },
      { path: 'headerFocus.x', code: 'range' },
      { path: 'aliases.0', code: 'no-letters' },
      { path: 'texts.0.locale', code: 'source-language' },
      { path: 'texts.fa.summary', code: 'blocked-term' },
    ]);
    expect(await problemsOf({ version: 1, content: { name: '', slug: 'Bad Slug' } })).toEqual([
      { path: 'content.name', code: 'required' },
      { path: 'content.slug', code: 'format' },
    ]);
    expect(
      await problemsOf({ version: 1, content: { name: 'Acme', headerImageId: LOGO } }),
    ).toEqual([{ path: 'content.headerImageId', code: 'not-found' }]);
    expect(await problemsOf({ version: 1, content: 'x' })).toEqual([
      { path: 'content', code: 'type' },
    ]);
    expect(await problemsOf({ version: 1 })).toEqual([{ path: 'body', code: 'required' }]);
    expect(stored().version).toBe(1);
    expect(audits).toEqual([]);
  });

  it('follows the rules of the edit and of the spellings', async () => {
    expect(await save({ version: 1, content: { name: 'FUJI foods' } })).toMatchObject(
      err({ code: 'brand.near-duplicate', brands: [{ id: OTHER }] }),
    );
    expect(await save({ version: 1, content: { name: 'Acme', slug: 'new-slug' } })).toEqual(
      err({ code: 'brand.slug-locked' }),
    );
    expect(await save({ version: 1, aliases: ['fuji co'] })).toMatchObject(
      err({ code: 'brand.alias-taken', alias: 'fuji co', brands: [{ id: OTHER }] }),
    );
    expect(
      await save({ version: 1, aliases: Array.from({ length: 21 }, (_, n) => `Acme ${n}`) }),
    ).toEqual(err({ code: 'brand.alias-limit', max: 20 }));
    // A spelling is checked against the name of this same save, not the old one.
    expect(
      await problemsOf({ version: 1, content: { name: 'Acme Leaf' }, aliases: ['acme leaf'] }),
    ).toEqual([{ path: 'aliases.0', code: 'same-as-name' }]);
    expect(
      (await saved({ version: 1, content: { name: 'Acme Leaf' }, aliases: ['Acme Tea'] })).aliases,
    ).toEqual(['Acme Tea']);
  });

  it('answers a stale version, an archived brand and an unknown one, and keeps an equal save', async () => {
    const same = await saved({
      version: 1,
      content: { name: 'Acme Tea', summary: 'Fine tea.' },
      headerFocus: { x: 50, y: 50 },
      texts: [{ locale: 'fa', summary: null }],
      aliases: [],
    });
    expect(same.brand.version).toBe(1);
    expect(audits).toEqual([]);
    expect(await save({ version: 9, aliases: [] })).toEqual(err({ code: 'conflict.stale' }));
    expect(await save({ version: 1, aliases: [], brandId: 'nope' })).toEqual(
      err({ code: 'brand.not-found' }),
    );
    brands.seed({ ...stored(), status: 'archived' });
    expect(await save({ version: 1, headerFocus: { x: 1, y: 1 } })).toEqual(
      err({ code: 'brand.archived' }),
    );
  });

  it('needs the edit key and an admin', async () => {
    const input = { version: 1, headerFocus: { x: 1, y: 1 } };
    expect(await save(input, { population: 'seller' })).toEqual(err({ code: 'access.denied' }));
    granted = [CATALOG_BRAND_READ.key];
    expect(await save(input)).toEqual(err({ code: 'access.denied' }));
    expect(stored().version).toBe(1);
  });

  it('lists the languages of the Market, and says when they cannot be read', async () => {
    granted = [CATALOG_BRAND_READ.key];
    const english: ContentLanguage = {
      code: 'en',
      nativeName: 'English',
      englishName: 'English',
      direction: 'ltr',
      state: 'published',
      isDefault: true,
      writable: true,
    };
    const read = (languages: readonly ContentLanguage[] | null, population: 'admin' | 'seller') =>
      new BrandLanguages(createUseCaseGate(markets, check), {
        contentLanguages: { contentLanguages: () => Promise.resolve(languages) },
      }).execute(contextOf(population));
    expect(await read([english], 'admin')).toEqual(ok({ languages: [english] }));
    expect(await read(null, 'admin')).toEqual(err({ code: 'brand.languages-unavailable' }));
    expect(await read([english], 'seller')).toEqual(err({ code: 'access.denied' }));
  });
});
