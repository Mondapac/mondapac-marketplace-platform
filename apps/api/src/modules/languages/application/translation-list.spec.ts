import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { buildManifest, type Manifest } from '@mondapac/translation-kit';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { FakeStepUp } from '../../../../test/support/step-up-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { ConfigMarketDefaultLanguage } from '../infrastructure/config-market-default-language';
import { InMemoryMarketLanguages } from './testing/in-memory-market-languages';
import { InMemoryTranslations } from './testing/in-memory-translations';
import { fullTranslatorAccess } from './testing/in-memory-translator-scopes';
import { ExceljsSheetWriter } from '../../../platform/list-export';
import { createXlsxParser } from '../../../platform/xlsx-import/xlsx-import-parser';
import { ExceljsTranslationWorkbook } from '../infrastructure/exceljs-translation-workbook';
import type { TranslationListDependencies } from './translation-list-flow';
import { CountTranslationGroups } from './use-cases/count-translation-groups.use-case';
import { ExportTranslationGroups } from './use-cases/export-translation-groups.use-case';
import { ListTranslatableLanguages } from './use-cases/list-translatable-languages.use-case';
import { ListTranslationGroups } from './use-cases/list-translation-groups.use-case';
import { SaveTranslation } from './use-cases/save-translation.use-case';
import { SyncPageTexts } from './use-cases/sync-page-texts.use-case';
import { SyncTranslationKeys } from './use-cases/sync-translation-keys.use-case';

// The Translations super list in memory on both Market fixtures (language module build phase 7).

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-06T02:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);
const OTHER = id<'Account'>(0xae);

const NO_PANELS = { admin: {}, seller: {} };
const manifestOf = (
  release: number,
  site: Record<string, unknown>,
  panels: { readonly admin: unknown; readonly seller: unknown } = NO_PANELS,
): Manifest => buildManifest({ site, identityMail: {}, notifications: new Map(), panels, release });

const SITE = {
  header: { cart: 'Cart', search: 'Search' },
  home: { search: 'Search', browse: 'Browse products' },
  checkout: { pay: 'Pay {amount}', browse: 'Browse products' },
  product: { badge: 'Certified halal' },
};

async function drain(chunks: AsyncIterable<string | Uint8Array>): Promise<string> {
  let out = '';
  for await (const chunk of chunks) out += typeof chunk === 'string' ? chunk : '';
  return out;
}

describe.each([['AU'], ['ZZ']] as const)('translation list of market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const admin = (account: Id<'Account'> = ADMIN) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: account,
        sessionId: id<'Session'>(0x61),
        sellerId: null,
      }),
      `tl-${account.slice(-2)}-abcdefgh`,
    );
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });

  let store: InMemoryTranslations;
  let deps: TranslationListDependencies;
  let manifest: Manifest;
  const ok = <T, E>(result: { ok: true; value: T } | { ok: false; error: E }): T => {
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const failure = <T, E>(result: { ok: true; value: T } | { ok: false; error: E }): E => {
    if (result.ok) throw new Error('expected a refusal');
    return result.error;
  };
  const list = (input: Record<string, unknown>, context = admin()) =>
    new ListTranslationGroups(gate, deps).execute(context, { language: 'fa', ...input });
  const save = (key: string, text: string, expectedVersion = 0, context = admin()) =>
    new SaveTranslation(gate, deps).execute(context, {
      language: 'fa',
      key,
      text,
      expectedVersion,
    });

  beforeEach(async () => {
    const clock = new FixedClock(T0);
    manifest = manifestOf(100, SITE);
    store = new InMemoryTranslations();
    const languages = new InMemoryMarketLanguages();
    languages.rows.set(market.marketId, [
      {
        id: id<'MarketLanguage'>(0x700),
        language: 'fa',
        state: 'published',
        version: 1,
        firstPublishedAt: T0,
        addedAt: T0,
        updatedAt: T0,
      },
    ]);
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      translations: store,
      languages,
      defaults: new ConfigMarketDefaultLanguage(markets),
      manifest: { current: () => manifest },
      audit: { record: () => Promise.resolve() },
      ids: new SequenceIdGenerator(clock),
      clock,
      sheetWriter: new ExceljsSheetWriter(),
      workbook: new ExceljsTranslationWorkbook(),
      fileParser: createXlsxParser(),
      translators: fullTranslatorAccess,
      stepUp: new FakeStepUp(),
    };
    ok(await new SyncTranslationKeys(gate, deps).execute(testCallContext(market, 'system'), {}));
  });

  it('groups keys with the same English into one row with their uses', async () => {
    const page = ok(await list({ view: 'all' }));
    const search = page.items.find((row) => row.english === 'Search');
    expect(search?.uses).toBe(2);
    expect(search?.keys.map((k) => k.key)).toEqual(['header.search', 'home.search']);
    expect(search?.areas).toEqual(['header', 'home']);
    expect(page.total).toBe(5);
    expect(page.counts).toMatchObject({ all: 5, 'to-translate': 5, 'needs-approval': 0 });
  });

  it('filters by where the text is shown, with the counts', async () => {
    ok(
      await new SyncPageTexts(gate, deps).execute(testCallContext(market, 'system'), {
        prefix: 'page.help.',
        texts: [{ key: 'page.help.p1.b0', english: 'Search' }],
      }),
    );
    const pages = ok(await list({ view: 'all', kind: 'page' }));
    // The same English on a page is a row of its own.
    expect(pages.items.map((row) => row.id)).toEqual(['page.help.p1.b0']);
    expect(pages.counts.all).toBe(1);
    expect(ok(await list({ view: 'all', kind: 'site' })).total).toBe(5);
    expect(ok(await list({ view: 'all', kind: 'email' })).total).toBe(0);
    const counts = await new CountTranslationGroups(gate, deps).execute(admin(), {
      language: 'fa',
      kind: 'page',
    });
    expect(ok(counts).counts['to-translate']).toBe(1);
    expect(failure(await list({ kind: 'sms' }))).toMatchObject({
      code: 'validation.failed',
      fields: [{ path: 'kind', code: 'value' }],
    });
  });

  describe('the texts of the panels', () => {
    beforeEach(async () => {
      manifest = manifestOf(101, SITE, {
        admin: { header: { search: 'Search' }, payouts: { approve: { title: 'Pay the seller' } } },
        seller: { header: { search: 'Search' }, shop: { steps: ['Open', 'Close'] } },
      });
      ok(await new SyncTranslationKeys(gate, deps).execute(testCallContext(market, 'system'), {}));
    });

    it('are rows of their own, found by Where and by the area behind the prefix', async () => {
      const admin = ok(await list({ view: 'all', kind: 'admin' }));
      expect(admin.items.map((row) => [row.id, row.kind, row.areas])).toEqual([
        ['admin-panel.header.search', 'admin', ['header']],
        ['admin-panel.payouts.approve.title', 'admin', ['payouts']],
      ]);
      expect(ok(await list({ view: 'all', kind: 'seller' })).items.map((row) => row.id)).toEqual([
        'seller-panel.header.search',
        'seller-panel.shop.steps.0',
        'seller-panel.shop.steps.1',
      ]);
      expect(ok(await list({ view: 'all', kind: 'site' })).total).toBe(5);
      // One area for the site and the panels: Where tells them apart.
      expect(ok(await list({ view: 'all', area: 'header' })).total).toBe(4);
      expect(ok(await list({ view: 'all' })).areas).toEqual([
        'checkout',
        'header',
        'home',
        'payouts',
        'product',
        'shop',
      ]);
    });

    it('do not count in the percent done of a language', async () => {
      const percent = async () =>
        ok(await new ListTranslatableLanguages(gate, deps).execute(admin(), {}))[0]?.percent;
      ok(await save('header.cart', 'سبد'));
      expect(await percent()).toBe(14);
      ok(await save('admin-panel.header.search', 'جستجو'));
      expect(await percent()).toBe(14);
    });

    it('carry a warning when the translation makes a claim that the English does not', async () => {
      const saved = ok(await save('admin-panel.header.search', 'جستجوی حلال'));
      expect(saved.row).toMatchObject({ status: 'reviewed', sensitive: false, newClaim: true });
      ok(await save('admin-panel.payouts.approve.title', 'پرداخت حلال'));
      ok(await save('seller-panel.header.search', 'جستجو'));
      const rows = ok(await list({ view: 'all' }, admin(OTHER))).items;
      expect(rows.filter((row) => row.newClaim).map((row) => [row.id, row.status])).toEqual([
        ['admin-panel.header.search', 'reviewed'],
        ['admin-panel.payouts.approve.title', 'needs-approval'],
      ]);
      expect(failure(await save('header.search', 'جستجوی حلال'))).toMatchObject({
        code: 'translations.rejected',
        problems: [{ code: 'claim.new-claim' }],
      });
    });
  });

  it('keeps a key that was translated differently out of the group', async () => {
    ok(await save('home.search', 'جستجو'));
    const page = ok(await list({ view: 'all' }));
    const rows = page.items.filter((row) => row.english === 'Search');
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.status === 'reviewed')?.keys).toEqual([
      { key: 'home.search', version: 1 },
    ]);
    expect(ok(await list({})).counts['to-translate']).toBe(5);
  });

  it('puts a claim-word text under Needs second approval and filters on claim words', async () => {
    ok(await save('product.badge', 'حلال تأییدشده'));
    const waiting = ok(await list({ view: 'needs-approval' }, admin(OTHER)));
    expect(waiting.items.map((row) => row.id)).toEqual(['product.badge']);
    expect(waiting.items[0]?.approvableByYou).toBe(true);
    expect(ok(await list({ view: 'needs-approval' })).items[0]?.approvableByYou).toBe(false);
    expect(ok(await list({ view: 'all', claim: 'yes' })).items.map((r) => r.id)).toEqual([
      'product.badge',
    ]);
    expect(ok(await list({ view: 'my-edits' })).total).toBe(1);
    expect(ok(await list({ view: 'my-edits' }, admin(OTHER))).total).toBe(0);
  });

  it('filters by placeholders, area, status and search; sorts by uses', async () => {
    expect(ok(await list({ view: 'all', placeholders: 'yes' })).items.map((r) => r.id)).toEqual([
      'checkout.pay',
    ]);
    expect(ok(await list({ view: 'all', area: 'header' })).total).toBe(2);
    expect(ok(await list({ view: 'all', status: 'draft' })).total).toBe(0);
    expect(ok(await list({ view: 'all', q: 'BROWSE' })).total).toBe(1);
    const byUses = ok(await list({ view: 'all', sort: 'uses' }));
    expect(byUses.items[0]?.uses).toBe(2);
  });

  it('pages with and without a total, and counts follow the filters, not the page', async () => {
    const first = ok(await list({ view: 'all', pageSize: 2, page: 2 }));
    expect(first).toMatchObject({ page: 2, total: 5, hasNext: true });
    const prevNext = ok(await list({ view: 'all', pageSize: 2, paging: 'prev-next' }));
    expect(prevNext).toMatchObject({ total: null, hasNext: true });
    expect(prevNext.items).toHaveLength(2);
    const counts = ok(
      await new CountTranslationGroups(gate, deps).execute(admin(), {
        language: 'fa',
        area: 'checkout',
      }),
    );
    expect(counts.counts).toMatchObject({ all: 2, 'to-translate': 2 });
  });

  it('refuses the default language, unknown names and values, and a non-admin', async () => {
    expect(failure(await list({ language: code === 'AU' ? 'en' : 'ja' }))).toMatchObject({
      code: 'validation.failed',
    });
    expect(failure(await list({ nope: 1 }))).toMatchObject({
      code: 'validation.failed',
      fields: [{ path: 'nope', code: 'unknown' }],
    });
    expect(failure(await list({ view: 'x' }))).toMatchObject({ code: 'validation.failed' });
    expect(failure(await list({ claim: 'no' }))).toMatchObject({ code: 'validation.failed' });
    expect(failure(await list({ page: 0 }))).toMatchObject({ code: 'validation.failed' });
    const customer = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'customer',
        accountId: ADMIN,
        sessionId: id<'Session'>(0x62),
        sellerId: null,
      }),
      'tl-cust-abcdefgh',
    );
    expect(failure(await list({}, customer)).code).not.toBe('ok');
  });

  it('lists the added languages a translator can work on, with their percent done', async () => {
    ok(await save('header.cart', 'سبد'));
    const languages = ok(await new ListTranslatableLanguages(gate, deps).execute(admin(), {}));
    expect(languages).toEqual([
      {
        code: 'fa',
        englishName: 'Persian',
        nativeName: 'فارسی',
        direction: 'rtl',
        state: 'published',
        percent: 14,
        humanReview: 0,
      },
    ]);
  });

  it('exports the list, or the chosen rows, as CSV with the formula guard', async () => {
    ok(await save('header.cart', '=SUM(1)'));
    const file = ok(
      await new ExportTranslationGroups(gate, deps).execute(admin(), {
        language: 'fa',
        view: 'all',
        columns: 'key',
      }),
    );
    expect(file.filename).toMatch(/^translations-fa-\d{4}-\d{2}-\d{2}\.csv$/);
    const text = await drain(file.chunks);
    expect(text).toContain('Area,English,Translation,Uses,Status,Needs human review,Keys');
    expect(text).toContain("'=SUM(1)");
    expect(text).toContain('Browse products');
    const chosen = ok(
      await new ExportTranslationGroups(gate, deps).execute(admin(), {
        language: 'fa',
        ids: 'product.badge',
      }),
    );
    const chosenText = await drain(chosen.chunks);
    expect(chosenText).toContain('Certified halal');
    expect(chosenText).not.toContain('Browse products');
    expect(
      failure(
        await new ExportTranslationGroups(gate, deps).execute(admin(), {
          language: 'fa',
          ids: 'nope.key',
        }),
      ),
    ).toMatchObject({ code: 'translations.key-not-found' });
  });
});
