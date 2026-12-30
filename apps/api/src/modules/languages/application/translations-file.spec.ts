import { encodeAuditFields, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { buildManifest, fingerprintOf, type Manifest } from '@mondapac/translation-kit';
import { IMPORT_LIMITS, readImportFile } from '@mondapac/platform-import';
import ExcelJS from 'exceljs';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { FakeStepUp } from '../../../../test/support/step-up-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { createXlsxParser } from '../../../platform/xlsx-import/xlsx-import-parser';
import { LANGUAGES_AUDIT_ACTIONS } from '../domain/audit';
import { SUPPORTED_LANGUAGES } from '../domain/supported-languages';
import { ConfigMarketDefaultLanguage } from '../infrastructure/config-market-default-language';
import { ExceljsTranslationWorkbook } from '../infrastructure/exceljs-translation-workbook';
import { InMemoryMarketLanguages } from './testing/in-memory-market-languages';
import { InMemoryTranslations } from './testing/in-memory-translations';
import { fullTranslatorAccess } from './testing/in-memory-translator-scopes';
import type { TranslationsDependencies } from './translations-dependencies';
import { ApproveAiDrafts } from './use-cases/approve-ai-drafts.use-case';
import { ListAiDraftParts } from './use-cases/list-ai-draft-parts.use-case';
import { SampleAiDrafts } from './use-cases/sample-ai-drafts.use-case';
import { ListTranslatableLanguages } from './use-cases/list-translatable-languages.use-case';
import { MarkHumanReviewed } from './use-cases/mark-human-reviewed.use-case';
import { ApproveTranslation } from './use-cases/approve-translation.use-case';
import { ExportTranslations } from './use-cases/export-translations.use-case';
import { ListTranslationFileParts } from './use-cases/list-translation-file-parts.use-case';
import { ImportTranslations } from './use-cases/import-translations.use-case';
import { ReadTranslationCatalogue } from './use-cases/read-translation-catalogue.use-case';
import { SaveTranslation } from './use-cases/save-translation.use-case';
import { SyncTranslationKeys } from './use-cases/sync-translation-keys.use-case';

// The translator's XLSX file (language module build phase 6) on both Market fixtures: what the
// export holds and how it is guarded, and what the import does with each row of the file.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-06T04:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);
const SECOND = id<'Account'>(0xae);

class RecordingAudit implements AuditWriter {
  readonly rows: AuditEntry[] = [];
  record(_context: CallContext, entry: AuditEntry): Promise<void> {
    const definition = LANGUAGES_AUDIT_ACTIONS.find((d) => d.action === entry.action);
    if (definition === undefined) throw new Error(`audit: unknown action ${entry.action}`);
    if (definition.after !== null) {
      const checked = encodeAuditFields(definition.after, entry.after, {
        isKnownPermissionKey: () => false,
      });
      if (!checked.ok) throw new Error(`audit: ${JSON.stringify(checked.error)}`);
    }
    this.rows.push(entry);
    return Promise.resolve();
  }
}

const NO_PANELS = { admin: {}, seller: {} };

const manifestOf = (
  release: number,
  site: Record<string, unknown>,
  panels: Parameters<typeof buildManifest>[0]['panels'] = NO_PANELS,
): Manifest => buildManifest({ site, identityMail: {}, notifications: new Map(), panels, release });

const SITE = {
  header: {
    cart: '{count, plural, =0 {Cart, empty} one {Cart, # item} other {Cart, # items}}',
    search: 'Search',
  },
  nav: { back: '- Back', formula: '=SUM(1,1)' },
  assistant: { 'quick-halal': 'Show halal meat' },
  labels: { halal: 'Halal meat' },
  footer: { copyright: 'Copyright {year} <b>Mondapac</b>' },
};
/** Panel texts: 30 of one area, one that names money (sensitive) and one of the other panel. */
const ORDERS = Object.fromEntries(
  Array.from({ length: 30 }, (_, i) => [`step${i}`, `Order step ${i}`]),
);
const PANELS = {
  admin: { orders: ORDERS, tax: { save: 'Save the rate' } },
  seller: { orders: { title: 'Orders' } },
};
const CONSENT = { checkout: { 'agree-order': 'You agree to the terms' } };
const COOKIES = { cookies: { body: 'We remember your cart' } };

const PAY_AND_MAILS = {
  'pay.total': 'Total to pay',
  'notifications.order-shipped.heading': 'Your order is on its way',
  /** Locked in the mails: approved with a two-step code. */
  'notifications.order-shipped.button-note': 'You will be asked to sign in',
};

const FILE_HEADER = [
  '#',
  'Type',
  'Key',
  'English',
  'Notes',
  'Persian',
  'Fingerprint',
  'Status',
  'Version',
];

describe.each([['AU'], ['ZZ']] as const)('translation file of market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const admin = (population: 'admin' | 'customer' = 'admin', accountId = ADMIN) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId,
        sessionId: id<'Session'>(0x61),
        sellerId: null,
      }),
      'tr-ad-abcdefgh',
    );
  const system = () => testCallContext(market, 'system');
  const anonymous = () => testCallContext(market, 'anonymous');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });

  let clock: FixedClock;
  let manifest: Manifest;
  let store: InMemoryTranslations;
  let languages: InMemoryMarketLanguages;
  let audit: RecordingAudit;
  let stepUp: FakeStepUp;
  let deps: TranslationsDependencies;

  const addLanguage = (language: string) => {
    languages.rows.set(market.marketId, [
      ...(languages.rows.get(market.marketId) ?? []),
      {
        id: id<'MarketLanguage'>(0x700 + language.charCodeAt(0)),
        language,
        state: 'published',
        version: 1,
        firstPublishedAt: T0,
        addedAt: T0,
        updatedAt: T0,
      },
    ]);
  };
  const exportFile = (input: Record<string, unknown>, context = admin()) =>
    new ExportTranslations(gate, deps).execute(context, input);
  const importFile = (input: Record<string, unknown>, context = admin()) =>
    new ImportTranslations(gate, deps).execute(context, input);
  const catalogue = (language: string) =>
    new ReadTranslationCatalogue(gate, deps).execute(anonymous(), { language });
  const ok = <T, E>(result: { ok: true; value: T } | { ok: false; error: E }): T => {
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const failure = <T, E>(result: { ok: true; value: T } | { ok: false; error: E }): E => {
    if (result.ok) throw new Error('expected a refusal');
    return result.error;
  };

  /** The sheet of the exported file as rows of text, read with the shared hardened reader. */
  const tableOf = async (bytes: Uint8Array, sheet: string) => {
    const read = await readImportFile(bytes, IMPORT_LIMITS, [createXlsxParser()], { sheet });
    if (!read.ok) throw new Error(`refused: ${read.error.code}`);
    return read.value;
  };

  /** The exported file with the given texts written into column F, as a translator would. */
  const filled = async (
    bytes: Uint8Array,
    texts: Readonly<Record<string, string>>,
    edit?: (sheet: ExcelJS.Worksheet) => void,
    sheetName = 'Persian',
  ): Promise<Uint8Array> => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.from(bytes) as never);
    const sheet = workbook.getWorksheet(sheetName);
    if (sheet === undefined) throw new Error('no sheet');
    sheet.eachRow((row, number) => {
      if (number === 1) return;
      const text = texts[row.getCell(3).text];
      if (text !== undefined) row.getCell(6).value = text;
    });
    edit?.(sheet);
    return new Uint8Array(await workbook.xlsx.writeBuffer());
  };
  const asBase64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
  const exported = async () => ok(await exportFile({ language: 'fa' })).bytes;

  beforeEach(async () => {
    clock = new FixedClock(T0);
    manifest = manifestOf(100, SITE);
    store = new InMemoryTranslations();
    languages = new InMemoryMarketLanguages();
    audit = new RecordingAudit();
    stepUp = new FakeStepUp();
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      translations: store,
      languages,
      defaults: new ConfigMarketDefaultLanguage(markets),
      manifest: { current: () => manifest },
      audit,
      ids: new SequenceIdGenerator(clock),
      clock,
      workbook: new ExceljsTranslationWorkbook(),
      fileParser: createXlsxParser(),
      translators: fullTranslatorAccess,
      stepUp,
    };
    addLanguage('fa');
    ok(await new SyncTranslationKeys(gate, deps).execute(system(), {}));
  });

  describe('export', () => {
    it('writes the language sheet, one row per active key in key order, then a Read me sheet', async () => {
      const file = ok(await exportFile({ language: 'fa' }));
      expect(file.filename).toBe(`mondapac-translations-fa-${market.marketId}-2026-12-06.xlsx`);
      expect(file.rows).toBe(7);
      const table = await tableOf(file.bytes, 'Persian');
      expect(table.header).toEqual(FILE_HEADER);
      expect(table.rows.map((row) => row.cells[2])).toEqual([
        'assistant.quick-halal',
        'footer.copyright',
        'header.cart',
        'header.search',
        'labels.halal',
        'nav.back',
        'nav.formula',
      ]);
      const search = table.rows.find((row) => row.cells[2] === 'header.search');
      expect(search?.cells).toEqual([
        '4',
        'site',
        'header.search',
        'Search',
        '',
        '',
        fingerprintOf('Search'),
        'Missing',
        '0',
      ]);
      const readMe = await tableOf(file.bytes, 'Read me');
      expect(readMe.header[0]).toContain('text for translation (Persian)');
      expect(audit.rows.map((r) => r.action)).toEqual(['languages.translations.exported']);
    });

    it('builds the notes from the full parse of the English', async () => {
      const table = await tableOf(await exported(), 'Persian');
      const note = (key: string) => table.rows.find((row) => row.cells[2] === key)?.cells[4];
      expect(note('header.cart')).toBe(
        'Plural: give every form of your language · Keep as is: {count}',
      );
      expect(note('footer.copyright')).toBe('Keep as is: {year} · Keep tags: <b>…</b>');
      expect(note('assistant.quick-halal')).toBe('');
    });

    it('starts a text that a spreadsheet would run as a formula with a quote, and writes text cells only', async () => {
      const bytes = await exported();
      const table = await tableOf(bytes, 'Persian');
      const english = (key: string) => table.rows.find((row) => row.cells[2] === key)?.cells[3];
      expect(english('nav.back')).toBe("'- Back");
      expect(english('nav.formula')).toBe("'=SUM(1,1)");
      // No cell of the file is a formula or a number.
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(Buffer.from(bytes) as never);
      workbook.eachSheet((sheet) =>
        sheet.eachRow((row) => row.eachCell((cell) => expect(typeof cell.value).toBe('string'))),
      );
    });

    it('holds the texts written so far, but not an obsolete one', async () => {
      ok(
        await importFile({
          language: 'fa',
          data: asBase64(await filled(await exported(), { 'header.search': 'جستجو' })),
        }),
      );
      const table = await tableOf(await exported(), 'Persian');
      const search = table.rows.find((row) => row.cells[2] === 'header.search');
      expect(search?.cells[5]).toBe('جستجو');
      expect(search?.cells.slice(7)).toEqual(['Reviewed', '1']);
      manifest = manifestOf(101, { header: { cart: SITE.header.cart } });
      ok(await new SyncTranslationKeys(gate, deps).execute(system(), {}));
      const later = await tableOf(await exported(), 'Persian');
      expect(later.rows.map((row) => row.cells[2])).toEqual(['header.cart']);
    });

    it('makes the file of one kind and area, and names them in the file name and the Read me', async () => {
      const file = ok(await exportFile({ language: 'fa', kind: 'site', area: 'nav' }));
      // The audit row says which part left, without the area's name.
      expect(audit.rows.at(-1)?.after).toMatchObject({ kind: 'site', oneArea: true, part: 1 });
      expect(file.filename).toBe(
        `mondapac-translations-fa-${market.marketId}-site-nav-2026-12-06.xlsx`,
      );
      const table = await tableOf(file.bytes, 'Persian');
      expect(table.rows.map((row) => row.cells[2])).toEqual(['nav.back', 'nav.formula']);
      const readMe = await tableOf(file.bytes, 'Read me');
      expect(readMe.rows.map((row) => row.cells[0])).toContain('Where: Site · Area: nav');
      expect(failure(await exportFile({ language: 'fa', kind: 'email', area: 'nav' }))).toEqual({
        code: 'validation.failed',
        fields: [{ path: 'area', code: 'value' }],
      });
    });

    it.each([
      [{ kind: 'sms' }, 'kind'],
      [{ kind: ['site'] }, 'kind'],
      [{ area: '' }, 'area'],
      [{ area: ['nav'] }, 'area'],
      [{ part: 0 }, 'part'],
      [{ part: '1' }, 'part'],
      [{ part: 2 }, 'part'],
    ])('refuses the choice %j', async (choice, path) => {
      expect(failure(await exportFile({ language: 'fa', ...choice }))).toEqual({
        code: 'validation.failed',
        fields: [{ path, code: 'value' }],
      });
    });

    it('splits a choice above the row limit into files that each come back', async () => {
      const bulk = Object.fromEntries(
        Array.from({ length: 5_002 }, (_, i) => [`k${String(i).padStart(5, '0')}`, `Text ${i}`]),
      );
      manifest = manifestOf(101, { ...SITE, bulk });
      ok(await new SyncTranslationKeys(gate, deps).execute(system(), {}));
      expect(failure(await exportFile({ language: 'fa', area: 'bulk' }))).toEqual({
        code: 'batch.too-large',
        max: 5_000,
        total: 5_002,
      });
      const first = ok(await exportFile({ language: 'fa', area: 'bulk', part: 1 }));
      const second = ok(await exportFile({ language: 'fa', area: 'bulk', part: 2 }));
      expect([first.rows, second.rows]).toEqual([5_000, 2]);
      expect(second.filename).toContain('-bulk-2of2-');
      const report = ok(
        await importFile({ language: 'fa', data: asBase64(first.bytes), dryRun: true }),
      );
      expect(report).toMatchObject({ rowsRead: 5_000, empty: 5_000, refused: 0 });
    }, 60_000);

    it('leaves out a text that a cell cannot hold and names it, so the file still comes back', async () => {
      manifest = manifestOf(101, { ...SITE, long: { story: 'a'.repeat(10_001) } });
      ok(await new SyncTranslationKeys(gate, deps).execute(system(), {}));
      const file = ok(await exportFile({ language: 'fa' }));
      expect(file.rows).toBe(7);
      const readMe = await tableOf(file.bytes, 'Read me');
      expect(readMe.rows.some((row) => row.cells[0]?.includes('1. long.story'))).toBe(true);
      expect(
        ok(await importFile({ language: 'fa', data: asBase64(file.bytes), dryRun: true })),
      ).toMatchObject({ rowsRead: 7, refused: 0 });
    });

    it('counts the texts of every kind and area for the choice of a file', async () => {
      const parts = (context = admin()) =>
        new ListTranslationFileParts(gate, deps).execute(context, {});
      expect(ok(await parts())).toEqual({
        maxRows: 5_000,
        parts: [
          { kind: 'site', area: 'assistant', texts: 1 },
          { kind: 'site', area: 'footer', texts: 1 },
          { kind: 'site', area: 'header', texts: 2 },
          { kind: 'site', area: 'labels', texts: 1 },
          { kind: 'site', area: 'nav', texts: 2 },
        ],
      });
      expect(failure(await parts(admin('customer')))).toEqual({ code: 'access.denied' });
    });

    it('goes out and comes back in every language, with exactly its plural forms', async () => {
      const defaultLanguage = markets.get(market.marketId).defaultLocale;
      for (const { code, englishName, pluralCategories } of SUPPORTED_LANGUAGES) {
        // English is the source column of the file, so its own sheet has no second "English" column.
        if (code === defaultLanguage || code === 'en') continue;
        languages.rows.set(market.marketId, []);
        addLanguage(code);
        const bytes = ok(await exportFile({ language: code })).bytes;
        const cart = (forms: readonly string[]) =>
          `{count, plural, ${forms.map((form) => `${form} {#}`).join(' ')}}`;
        const send = async (text: string) =>
          ok(
            await importFile({
              language: code,
              data: asBase64(await filled(bytes, { 'header.cart': text }, undefined, englishName)),
            }),
          );
        // Without one of the language's own forms the row is refused; "other" is always needed.
        for (const missing of pluralCategories.filter((form) => form !== 'other')) {
          expect(
            await send(cart(pluralCategories.filter((form) => form !== missing))),
          ).toMatchObject({ language: code, refused: 1, reviewed: 0 });
        }
        expect(await send(cart(pluralCategories))).toMatchObject({
          language: code,
          refused: 0,
          reviewed: 1,
        });
      }
    });

    it('is refused for the default language, an unknown or unadded one, a non-admin and acting-as', async () => {
      const defaultLanguage = markets.get(market.marketId).defaultLocale;
      expect(failure(await exportFile({ language: defaultLanguage }))).toMatchObject({
        code: 'validation.failed',
      });
      expect(failure(await exportFile({ language: 'xx' }))).toMatchObject({
        code: 'validation.failed',
      });
      expect(failure(await exportFile({ language: 'ar' }))).toEqual({
        code: 'languages.not-found',
      });
      expect(failure(await exportFile({ language: 'fa' }, admin('customer')))).toEqual({
        code: 'access.denied',
      });
      const base = admin();
      const actingAs = {
        ...base,
        actor: { ...base.actor, actingAs: { adminAccountId: ADMIN } },
      } as unknown as CallContext;
      expect(failure(await exportFile({ language: 'fa' }, actingAs))).toEqual({
        code: 'access.denied',
      });
    });
  });

  describe('import', () => {
    it('saves the written rows through the same checks as a save, and skips the empty ones', async () => {
      const file = await filled(await exported(), {
        'header.search': 'جستجو',
        'header.cart': '{count, plural, =0 {سبد خالی} one {سبد، # کالا} other {سبد، # کالا}}',
        'assistant.quick-halal': 'گوشت حلال را نشان بده',
        'labels.halal': 'گوشت حلال',
        'footer.copyright': 'حق نشر {year} <b>Mondapac</b>',
      });
      const report = ok(await importFile({ language: 'fa', data: asBase64(file) }));
      expect(report).toMatchObject({
        language: 'fa',
        dryRun: false,
        rowsRead: 7,
        reviewed: 3,
        needsApproval: 2,
        drafts: 0,
        unchanged: 0,
        empty: 2,
        refused: 0,
        refusedRows: [],
      });
      expect(await store.find(market, 'fa', 'labels.halal')).toMatchObject({
        status: 'needs-approval',
        sensitive: true,
        authorAccountId: ADMIN,
      });
      expect(ok(await catalogue('fa'))?.messages).toEqual({
        'footer.copyright': 'حق نشر {year} <b>Mondapac</b>',
        'header.cart': '{count, plural, =0 {سبد خالی} one {سبد، # کالا} other {سبد، # کالا}}',
        'header.search': 'جستجو',
      });
      const rows = audit.rows.map((r) => r.action);
      expect(rows.filter((a) => a === 'languages.translation.saved')).toHaveLength(5);
      expect(rows.filter((a) => a === 'languages.translations.imported')).toHaveLength(1);
      expect(JSON.stringify(audit.rows)).not.toContain('جستجو');
    });

    it('moves the catalogue version once for the whole file', async () => {
      const before = ok(await catalogue('fa'));
      const file = await filled(await exported(), {
        'header.search': 'جستجو',
        'footer.copyright': 'حق نشر {year} <b>Mondapac</b>',
      });
      ok(await importFile({ language: 'fa', data: asBase64(file) }));
      const after = ok(await catalogue('fa'));
      expect((after?.version ?? 0) - (before?.version ?? 0)).toBe(1);
    });

    it('leaves a text that is already saved alone, and a second import changes nothing', async () => {
      const file = await filled(await exported(), { 'header.search': 'جستجو' });
      ok(await importFile({ language: 'fa', data: asBase64(file) }));
      const again = ok(await importFile({ language: 'fa', data: asBase64(file) }));
      expect(again).toMatchObject({ reviewed: 0, unchanged: 1, empty: 6, refused: 0 });
      expect((await store.find(market, 'fa', 'header.search'))?.version).toBe(1);
    });

    it('saves again a Changed or Draft row that has the same text, so the file re-confirms it', async () => {
      const first = await filled(await exported(), { 'header.search': 'جستجو' });
      ok(await importFile({ language: 'fa', data: asBase64(first), asDraft: true }));
      expect((await store.find(market, 'fa', 'header.search'))?.status).toBe('draft');
      // The same text again, now for real: the Draft becomes Reviewed.
      ok(await importFile({ language: 'fa', data: asBase64(first) }));
      expect((await store.find(market, 'fa', 'header.search'))?.status).toBe('reviewed');
      // English changes, the translator confirms the same text against the new English.
      manifest = manifestOf(101, {
        ...SITE,
        header: { ...SITE.header, search: 'Search products' },
      });
      ok(await new SyncTranslationKeys(gate, deps).execute(system(), {}));
      expect((await store.find(market, 'fa', 'header.search'))?.status).toBe('changed');
      const again = await filled(await exported(), { 'header.search': 'جستجو' });
      const report = ok(await importFile({ language: 'fa', data: asBase64(again) }));
      expect(report).toMatchObject({ reviewed: 1, unchanged: 0 });
      expect((await store.find(market, 'fa', 'header.search'))?.status).toBe('reviewed');
      // A Draft import never downgrades a Reviewed text.
      const draftAgain = ok(
        await importFile({ language: 'fa', data: asBase64(again), asDraft: true }),
      );
      expect(draftAgain).toMatchObject({ unchanged: 1, drafts: 0 });
    });

    it('refuses a row whose English changed after the file was made, and keeps the others', async () => {
      const file = await filled(await exported(), {
        'header.search': 'جستجو',
        'nav.back': 'بازگشت',
      });
      manifest = manifestOf(101, {
        ...SITE,
        header: { ...SITE.header, search: 'Search products' },
      });
      ok(await new SyncTranslationKeys(gate, deps).execute(system(), {}));
      const report = ok(await importFile({ language: 'fa', data: asBase64(file) }));
      expect(report).toMatchObject({ reviewed: 1, refused: 1 });
      expect(report.refusedRows).toEqual([
        { rowNumber: 5, key: 'header.search', code: 'english-changed' },
      ]);
      expect(await store.find(market, 'fa', 'header.search')).toBeNull();
    });

    it('refuses a text the checks refuse, naming the problem and never the text', async () => {
      const file = await filled(await exported(), {
        'footer.copyright': 'حق نشر <b>Mondapac</b>',
        'header.search': 'جستجو',
        'nav.formula': 'متن <script>x</script>',
      });
      const report = ok(await importFile({ language: 'fa', data: asBase64(file) }));
      expect(report).toMatchObject({ reviewed: 1, refused: 2 });
      const bad = report.refusedRows.map((row) => ({ key: row.key, code: row.code }));
      expect(bad).toEqual([
        { key: 'footer.copyright', code: 'rejected' },
        { key: 'nav.formula', code: 'rejected' },
      ]);
      expect(report.refusedRows[0]?.problems?.[0]?.code).toBeDefined();
      expect(JSON.stringify(report)).not.toContain('Mondapac</b>');
      expect(JSON.stringify(report)).not.toContain('<script>');
    });

    it('takes the file of a panel: a new claim word is a warning, and a sensitive text waits', async () => {
      const admin = {
        nav: { home: 'Home', back: 'Back' },
        stores: { delete: 'Delete this store?' },
      };
      manifest = manifestOf(101, SITE, { admin, seller: { nav: { home: 'Home' } } });
      ok(await new SyncTranslationKeys(gate, deps).execute(system(), {}));
      const made = ok(await exportFile({ language: 'fa', kind: 'admin' }));
      expect(made.rows).toBe(3);
      const file = await filled(made.bytes, {
        'admin-panel.nav.home': 'خانه حلال',
        'admin-panel.nav.back': 'بازگشت',
        'admin-panel.stores.delete': 'این فروشگاه حذف شود؟',
      });
      for (const dryRun of [true, false]) {
        const report = ok(await importFile({ language: 'fa', data: asBase64(file), dryRun }));
        expect(report).toMatchObject({ reviewed: 2, needsApproval: 1, newClaims: 1, refused: 0 });
      }
    });

    it('refuses an unknown key, a repeated key, and a row without a fingerprint', async () => {
      const file = await filled(await exported(), { 'header.search': 'جستجو' }, (sheet) => {
        sheet.addRow(['99', 'site', 'no.such.key', 'x', '', 'متن', 'abcdef123456', '']);
        sheet.addRow([
          '100',
          'site',
          'header.search',
          'Search',
          '',
          'دیگر',
          fingerprintOf('Search'),
          '',
        ]);
        sheet.addRow(['101', 'site', 'nav.back', '- Back', '', 'بازگشت', '', '']);
      });
      const report = ok(await importFile({ language: 'fa', data: asBase64(file) }));
      expect(report).toMatchObject({ reviewed: 1, refused: 3 });
      expect(report.refusedRows.map((row) => row.code)).toEqual([
        'unknown-key',
        'duplicate-key',
        'incomplete-row',
      ]);
      expect((await store.find(market, 'fa', 'header.search'))?.text).toBe('جستجو');
    });

    it('takes off the quote that the export put in front of a formula-like text', async () => {
      const file = await filled(await exported(), {
        'nav.back': "'- بازگشت",
        'nav.formula': '=عدد',
      });
      const report = ok(await importFile({ language: 'fa', data: asBase64(file) }));
      expect(report.refused).toBe(0);
      expect((await store.find(market, 'fa', 'nav.back'))?.text).toBe('- بازگشت');
      // A text written by hand, with no quote, is saved as it is.
      expect((await store.find(market, 'fa', 'nav.formula'))?.text).toBe('=عدد');
    });

    it('saves every row as a Draft when asked, so nothing waits or reaches buyers', async () => {
      const file = await filled(await exported(), {
        'header.search': 'جستجو',
        'labels.halal': 'گوشت حلال',
      });
      const report = ok(await importFile({ language: 'fa', data: asBase64(file), asDraft: true }));
      expect(report).toMatchObject({ drafts: 2, reviewed: 0, needsApproval: 0, asDraft: true });
      expect(ok(await catalogue('fa'))?.messages).toEqual({});
    });

    it('counts the saved texts it replaces and the ones it confirms, in the check and in the import', async () => {
      const first = await filled(await exported(), {
        'header.search': 'جستجو',
        'nav.back': 'بازگشت',
      });
      ok(await importFile({ language: 'fa', data: asBase64(first), asDraft: true }));
      const second = asBase64(
        await filled(await exported(), { 'header.search': 'بگرد', 'nav.formula': 'متن' }),
      );
      const counts = { reviewed: 3, replaced: 1, confirmed: 1, unchanged: 0 };
      expect(ok(await importFile({ language: 'fa', data: second, dryRun: true }))).toMatchObject(
        counts,
      );
      expect(ok(await importFile({ language: 'fa', data: second }))).toMatchObject(counts);
      expect(ok(await importFile({ language: 'fa', data: second }))).toMatchObject({
        reviewed: 0,
        replaced: 0,
        confirmed: 0,
        unchanged: 3,
      });
    });

    describe('a translation that changed after the file was made', () => {
      const saved = async (key = 'header.search') => {
        const found = await store.find(market, 'fa', key);
        return [found?.text, found?.status];
      };
      const save = async (text: string, context = second(), extra: object = {}) => {
        const now = await store.find(market, 'fa', 'header.search');
        ok(
          await new SaveTranslation(gate, deps).execute(context, {
            language: 'fa',
            key: 'header.search',
            text,
            expectedVersion: now?.version ?? 0,
            ...extra,
          }),
        );
      };
      const second = () => admin('admin', SECOND);

      it('is not put back by an untouched cell, in the check and in the import; the other rows are saved', async () => {
        await save('قدیمی');
        const file = asBase64(await filled(await exported(), { 'nav.back': 'بازگشت' }));
        await save('درست');
        for (const dryRun of [true, false]) {
          const report = ok(await importFile({ language: 'fa', data: file, dryRun }));
          expect(report).toMatchObject({
            withoutVersions: false,
            reviewed: 1,
            replaced: 0,
            refused: 1,
            refusedRows: [{ rowNumber: 5, key: 'header.search', code: 'conflict' }],
          });
        }
        expect(await saved()).toEqual(['درست', 'reviewed']);
        // A new file knows the correction, so the translator can change it.
        const fresh = await filled(await exported(), { 'header.search': 'درست‌تر' });
        expect(ok(await importFile({ language: 'fa', data: asBase64(fresh) }))).toMatchObject({
          replaced: 1,
          refused: 0,
        });
      });

      it('keeps an approved text against an older one', async () => {
        const key = 'labels.halal';
        ok(
          await importFile({
            language: 'fa',
            data: asBase64(await filled(await exported(), { [key]: 'گوشت حلال' })),
          }),
        );
        const untouched = asBase64(await exported());
        const other = asBase64(await filled(await exported(), { [key]: 'گوشتِ حلال تازه' }));
        ok(
          await new ApproveTranslation(gate, deps).execute(second(), {
            language: 'fa',
            key,
            expectedVersion: 1,
          }),
        );
        expect(ok(await importFile({ language: 'fa', data: untouched }))).toMatchObject({
          unchanged: 1,
          refused: 0,
        });
        expect(ok(await importFile({ language: 'fa', data: other })).refusedRows).toMatchObject([
          { key, code: 'conflict' },
        ]);
        expect(await saved(key)).toEqual(['گوشت حلال', 'reviewed']);
      });

      it('refuses the first text of a row that somebody filled in meanwhile', async () => {
        const file = await filled(await exported(), { 'header.search': 'جستجو' });
        await save('بگرد');
        expect(
          ok(await importFile({ language: 'fa', data: asBase64(file) })).refusedRows,
        ).toMatchObject([{ key: 'header.search', code: 'conflict' }]);
        expect(await saved()).toEqual(['بگرد', 'reviewed']);
      });

      it('does not make a text live again that a colleague took back to a Draft', async () => {
        await save('جستجو', admin());
        const file = asBase64(await exported());
        await save('جستجو', second(), { asDraft: true });
        expect(ok(await importFile({ language: 'fa', data: file })).refusedRows).toMatchObject([
          { key: 'header.search', code: 'conflict' },
        ]);
        expect(await saved()).toEqual(['جستجو', 'draft']);
      });

      it('does not make a text live again that its own author took back to a Draft', async () => {
        const first = asBase64(await filled(await exported(), { 'header.search': 'جستجو' }));
        ok(await importFile({ language: 'fa', data: first }));
        const untouched = asBase64(await exported());
        await save('جستجو', admin(), { asDraft: true });
        for (const data of [first, untouched]) {
          expect(ok(await importFile({ language: 'fa', data })).refusedRows).toMatchObject([
            { key: 'header.search', code: 'conflict' },
          ]);
        }
        expect(await saved()).toEqual(['جستجو', 'draft']);
      });

      it('takes a person’s words over an AI draft that came in meanwhile', async () => {
        const file = asBase64(await filled(await exported(), { 'header.search': 'جستجو' }));
        const drafts = new ExcelJS.Workbook();
        const sheet = drafts.addWorksheet('Persian');
        sheet.addRows([
          ['Key', 'Fingerprint', 'AI draft: Persian', 'Check', 'Details', 'Model', 'Run'],
          ['header.search', fingerprintOf('Search'), 'بگرد', 'ok', '', 'model-1', 'run-1'],
        ]);
        const data = asBase64(new Uint8Array(await drafts.xlsx.writeBuffer()));
        expect(ok(await importFile({ language: 'fa', data, aiDrafts: true }))).toMatchObject({
          drafts: 1,
          withoutVersions: false,
        });
        expect(ok(await importFile({ language: 'fa', data: file }))).toMatchObject({
          reviewed: 1,
          refused: 0,
        });
        expect(await saved()).toEqual(['جستجو', 'reviewed']);
      });

      it.each([[null], ['x'], ['1.5'], ['-1']])(
        'refuses the row with the version cell %j',
        async (value) => {
          const file = await filled(await exported(), { 'header.search': 'جستجو' }, (sheet) => {
            sheet.eachRow((row, number) => {
              if (number > 1) row.getCell(9).value = value;
            });
          });
          expect(
            ok(await importFile({ language: 'fa', data: asBase64(file) })).refusedRows,
          ).toMatchObject([{ key: 'header.search', code: 'incomplete-row' }]);
        },
      );

      it('reads a version that the spreadsheet turned into a number, and refuses the column twice', async () => {
        const file = await filled(await exported(), { 'header.search': 'جستجو' }, (sheet) => {
          sheet.eachRow((row, number) => {
            if (number > 1) row.getCell(9).value = Number(row.getCell(9).text);
          });
        });
        expect(ok(await importFile({ language: 'fa', data: asBase64(file) }))).toMatchObject({
          reviewed: 1,
          refused: 0,
        });
        const twice = await filled(await exported(), {}, (sheet) => {
          sheet.getRow(1).getCell(10).value = 'Version';
        });
        expect(failure(await importFile({ language: 'fa', data: asBase64(twice) }))).toEqual({
          code: 'translations.columns-invalid',
          columns: ['Version'],
        });
      });

      it('takes a file without the column as before, and says so', async () => {
        await save('قدیمی');
        const file = await filled(await exported(), {}, (sheet) => sheet.spliceColumns(9, 1));
        await save('درست');
        expect(ok(await importFile({ language: 'fa', data: asBase64(file) }))).toMatchObject({
          withoutVersions: true,
          replaced: 1,
          refused: 0,
        });
        expect(await saved()).toEqual(['قدیمی', 'reviewed']);
        expect(audit.rows.at(-1)?.after).toMatchObject({ withoutVersions: true });
      });
    });

    it('refuses the row of a text that someone saves while the file is imported', async () => {
      const data = asBase64(await filled(await exported(), { 'header.search': 'جستجو' }));
      const findMany = store.findMany.bind(store);
      store.findMany = async (...args) => {
        const seen = await findMany(...args);
        const later = new ImportTranslations(gate, { ...deps, translations: other });
        ok(await later.execute(admin(), { language: 'fa', data: rival }));
        return seen;
      };
      const other = Object.create(store, { findMany: { value: findMany } }) as typeof store;
      const rival = asBase64(await filled(await exported(), { 'header.search': 'بگرد' }));
      const report = ok(await importFile({ language: 'fa', data }));
      expect(report).toMatchObject({ reviewed: 0, refused: 1 });
      expect(report.refusedRows[0]?.code).toBe('conflict');
      expect((await store.find(market, 'fa', 'header.search'))?.text).toBe('بگرد');
    });

    it('only checks with dryRun: the same answer, nothing written', async () => {
      const file = await filled(await exported(), {
        'header.search': 'جستجو',
        'labels.halal': 'گوشت حلال',
        'footer.copyright': 'حق نشر <b>Mondapac</b>',
      });
      const report = ok(await importFile({ language: 'fa', data: asBase64(file), dryRun: true }));
      expect(report).toMatchObject({
        dryRun: true,
        reviewed: 1,
        needsApproval: 1,
        refused: 1,
      });
      expect(await store.ofLanguage(market, 'fa')).toEqual([]);
      expect(audit.rows.map((r) => r.action)).toEqual(['languages.translations.exported']);
    });

    it('saves a long file in several units', async () => {
      const bulk: Record<string, string> = {};
      const texts: Record<string, string> = {};
      for (let i = 0; i < 450; i += 1) {
        bulk[`k${i}`] = `Text ${i}`;
        texts[`bulk.k${i}`] = `متن ${i}`;
      }
      manifest = manifestOf(101, { ...SITE, bulk });
      ok(await new SyncTranslationKeys(gate, deps).execute(system(), {}));
      const file = await filled(await exported(), texts);
      const report = ok(await importFile({ language: 'fa', data: asBase64(file) }));
      expect(report).toMatchObject({ reviewed: 450, refused: 0 });
    });

    describe('a file of AI drafts', () => {
      const english: Readonly<Record<string, string>> = {
        'header.search': SITE.header.search,
        'assistant.quick-halal': SITE.assistant['quick-halal'],
        'checkout.agree-order': CONSENT.checkout['agree-order'],
        'footer.copyright': SITE.footer.copyright,
        'cookies.body': COOKIES.cookies.body,
        ...Object.fromEntries(
          Object.entries(ORDERS).map(([key, text]) => [`admin-panel.orders.${key}`, text]),
        ),
        'admin-panel.tax.save': PANELS.admin.tax.save,
        'seller-panel.orders.title': PANELS.seller.orders.title,
        ...PAY_AND_MAILS,
      };
      type Marks = {
        check?: string;
        details?: string;
        model?: string;
        run?: string;
        review?: string;
      };
      /** What scripts/translation/drafts.mjs writes: `[key, text, marks]` per row. */
      type DraftRow = readonly [string, string, Marks?];
      const draftFile = async (...rows: DraftRow[]) => {
        const workbook = new ExcelJS.Workbook();
        const sheet = workbook.addWorksheet('Persian');
        sheet.addRow([
          'Key',
          'Fingerprint',
          'AI draft: Persian',
          'Check',
          'Details',
          'Model',
          'Run',
          'Needs human review',
        ]);
        for (const [key, text, marks = {}] of rows) {
          sheet.addRow([
            key,
            fingerprintOf(english[key] ?? key),
            text,
            marks.check ?? 'ok',
            marks.details ?? '',
            marks.model ?? 'model-1',
            marks.run ?? 'run-1',
            marks.review ?? '',
          ]);
        }
        return asBase64(new Uint8Array(await workbook.xlsx.writeBuffer()));
      };
      const importDrafts = async (...rows: DraftRow[]) =>
        ok(await importFile({ language: 'fa', data: await draftFile(...rows), aiDrafts: true }));
      const row = (key: string) => store.find(market, 'fa', key);
      const save = (key: string, text: string, expectedVersion: number) =>
        new SaveTranslation(gate, deps).execute(admin(), {
          language: 'fa',
          key,
          text,
          expectedVersion,
        });
      const approve = (key: string, expectedVersion: number, context = admin()) =>
        new ApproveTranslation(gate, deps).execute(context, {
          language: 'fa',
          key,
          expectedVersion,
        });

      it('saves drafts of nobody with their source, and nothing goes live', async () => {
        const report = await importDrafts([
          'header.search',
          'جستجو',
          { check: 'glossary meaning', details: 'meaning:\u202e other\nwords' },
        ]);
        expect(report).toMatchObject({ aiDrafts: true, asDraft: true, drafts: 1, doubtful: 1 });
        expect(await row('header.search')).toMatchObject({
          status: 'draft',
          authorAccountId: null,
          approvedByAccountId: null,
          ai: {
            model: 'model-1',
            run: 'run-1',
            doubts: ['glossary', 'meaning'],
            note: 'meaning: other words',
          },
        });
        expect(store.revisions.at(-1)).toMatchObject({
          changedBy: null,
          ai: { model: 'model-1', run: 'run-1' },
        });
        expect(
          audit.rows.map(({ action, after }) => [
            action,
            (after as { author?: string } | null)?.author,
          ]),
        ).toEqual([
          ['languages.translation.saved', 'ai'],
          ['languages.translations.imported', 'ai'],
        ]);
        expect(ok(await catalogue('fa'))?.messages).toEqual({});
      });

      it('saves a draft also when the request says that it is no draft', async () => {
        const data = await draftFile(['header.search', 'جستجو']);
        ok(await importFile({ language: 'fa', data, aiDrafts: true, asDraft: false }));
        expect((await row('header.search'))?.status).toBe('draft');
      });

      it('needs the right import for each of the two files', async () => {
        const drafts = await draftFile(['header.search', 'جستجو']);
        expect(failure(await importFile({ language: 'fa', data: drafts }))).toEqual({
          code: 'translations.columns-invalid',
          columns: ['Persian'],
        });
        const data = asBase64(await exported());
        expect(failure(await importFile({ language: 'fa', data, aiDrafts: true })).code).toBe(
          'translations.columns-invalid',
        );
      });

      it('finds the doubts again that the file does not name, and refuses a wrong text', async () => {
        const report = await importDrafts(
          ['assistant.quick-halal', 'گوشت حلال را نشان بده'],
          ['footer.copyright', 'حق نشر {year} <b>Mondapac</b>'],
          ['header.search', 'جستجو\u200e'],
        );
        expect((await row('assistant.quick-halal'))?.ai?.doubts).toEqual([
          'certificate-name',
          'claim',
        ]);
        expect((await row('footer.copyright'))?.ai?.doubts).toEqual([]);
        expect(report).toMatchObject({ drafts: 2, doubtful: 1 });
        expect(report.refusedRows).toEqual([
          {
            rowNumber: 4,
            key: 'header.search',
            code: 'rejected',
            problems: [{ code: 'draft.invisible' }],
          },
        ]);
      });

      it.each([
        [{ check: '' }],
        [{ check: 'fine' }],
        [{ check: 'ok meaning' }],
        [{ model: '' }],
        [{ run: '<b>run</b>' }],
        [{ review: 'no' }],
      ] as const)('refuses a row with the marks %j', async (marks) => {
        const report = await importDrafts(['header.search', 'جستجو', marks]);
        expect(report.refusedRows).toEqual([
          { rowNumber: 2, key: 'header.search', code: 'marks-invalid' },
        ]);
      });

      describe('the flag "Needs human review"', () => {
        const flagged = async (key: string) => (await row(key))?.needsHumanReview;
        const markReviewed = (keys: readonly (readonly [string, number])[], context = admin()) =>
          new MarkHumanReviewed(gate, deps).execute(context, {
            language: 'fa',
            keys: keys.map(([key, expectedVersion]) => ({ key, expectedVersion })),
          });

        beforeEach(async () => {
          manifest = manifestOf(101, { ...SITE, ...CONSENT, ...COOKIES });
          ok(await new SyncTranslationKeys(gate, deps).execute(system(), {}));
        });

        it('is set by the rule, by a doubt and by the file, whatever the file leaves out', async () => {
          const report = await importDrafts(
            ['checkout.agree-order', 'با شرایط موافقید'],
            ['assistant.quick-halal', 'گوشت حلال را نشان بده'],
            ['header.search', 'جستجو', { review: 'Yes' }],
            ['footer.copyright', 'حق نشر {year} <b>Mondapac</b>'],
          );
          expect(report).toMatchObject({ drafts: 4, refused: 0, needHumanReview: 3 });
          expect(await flagged('checkout.agree-order')).toBe(true);
          expect(await flagged('assistant.quick-halal')).toBe(true);
          expect(await flagged('header.search')).toBe(true);
          expect(await flagged('footer.copyright')).toBe(false);
          expect(
            ok(await new ListTranslatableLanguages(gate, deps).execute(admin(), {})),
          ).toMatchObject([{ code: 'fa', humanReview: 3 }]);
        });

        it('stops no approval and stays after it, also after the first of two people', async () => {
          await importDrafts(
            ['checkout.agree-order', 'با شرایط موافقید'],
            ['cookies.body', 'سبد شما را به یاد داریم'],
          );
          expect(ok(await approve('checkout.agree-order', 1)).row).toMatchObject({
            status: 'reviewed',
            needsHumanReview: true,
          });
          expect(ok(await catalogue('fa'))?.messages).toMatchObject({
            'checkout.agree-order': 'با شرایط موافقید',
          });
          expect(ok(await approve('cookies.body', 1)).row).toMatchObject({
            status: 'needs-approval',
            needsHumanReview: true,
          });
          ok(await approve('cookies.body', 2, admin('admin', SECOND)));
          expect(await flagged('cookies.body')).toBe(true);
        });

        it('stays when a later AI draft of the same text asks for no review', async () => {
          await importDrafts(['header.search', 'جستجو', { review: 'yes' }]);
          await importDrafts(['header.search', 'بگرد']);
          expect(await row('header.search')).toMatchObject({
            text: 'بگرد',
            needsHumanReview: true,
          });
        });

        it('does not come back with an approval that read the text before it ended', async () => {
          await importDrafts(['checkout.agree-order', 'با شرایط موافقید']);
          const find = store.find.bind(store);
          store.find = async (...args) => {
            store.find = find;
            const read = (await find(...args))!;
            await store.markHumanReviewed(market, read.id, read.version);
            return read;
          };
          ok(await approve('checkout.agree-order', 1));
          expect(await row('checkout.agree-order')).toMatchObject({
            status: 'reviewed',
            needsHumanReview: false,
          });
        });

        it('ends with a person who writes other words, and not with the same ones', async () => {
          await importDrafts(['header.search', 'جستجو', { review: 'yes' }]);
          ok(await approve('header.search', 1));
          expect(ok(await save('header.search', ' جستجو', 2)).row.needsHumanReview).toBe(true);
          expect(ok(await save('header.search', 'بگرد', 3)).row.needsHumanReview).toBe(false);
        });

        it('ends when a person marks the text as reviewed, at the version they read', async () => {
          await importDrafts(
            ['checkout.agree-order', 'با شرایط موافقید'],
            ['header.search', 'جستجو', { review: 'yes' }],
            ['footer.copyright', 'حق نشر {year} <b>Mondapac</b>'],
          );
          ok(await approve('checkout.agree-order', 1));
          const before = store.revisions.length;
          expect(
            ok(
              await markReviewed([
                ['checkout.agree-order', 2],
                ['header.search', 7],
                ['footer.copyright', 1],
              ]),
            ),
          ).toEqual({ marked: 1, skipped: 2 });
          expect(await row('checkout.agree-order')).toMatchObject({
            needsHumanReview: false,
            status: 'reviewed',
            version: 2,
            ai: { model: 'model-1' },
          });
          expect(await flagged('header.search')).toBe(true);
          expect(store.revisions).toHaveLength(before);
          expect(audit.rows.at(-1)).toMatchObject({
            action: 'languages.translation.human-reviewed',
            after: { language: 'fa', version: 2 },
          });
          // The same file again does not bring the flag back.
          await importDrafts(['checkout.agree-order', 'با شرایط موافقید']);
          expect(await flagged('checkout.agree-order')).toBe(false);
        });

        it('refuses to mark an unknown key, no key at all, or without the permission', async () => {
          expect(failure(await markReviewed([['nav.gone', 1]])).code).toBe(
            'translations.key-not-found',
          );
          expect(failure(await markReviewed([])).code).toBe('validation.failed');
          expect(
            failure(await new MarkHumanReviewed(gate, deps).execute(admin(), { language: 'fa' }))
              .code,
          ).toBe('validation.failed');
          expect(failure(await markReviewed([['header.search', 1]], admin('customer'))).code).toBe(
            'access.denied',
          );
        });

        it('gives a specialist a file of the flagged texts only', async () => {
          await importDrafts(
            ['checkout.agree-order', 'با شرایط موافقید'],
            ['footer.copyright', 'حق نشر {year} <b>Mondapac</b>'],
          );
          const file = ok(await exportFile({ language: 'fa', humanReview: true }));
          expect(file).toMatchObject({ rows: 1 });
          expect(file.filename).toContain('human-review');
          expect(audit.rows.at(-1)?.after).toMatchObject({ rows: 1, humanReview: true });
          const corrected = await filled(file.bytes, {
            'checkout.agree-order': 'با شرایط و قوانین موافقید',
          });
          ok(await importFile({ language: 'fa', data: asBase64(corrected) }));
          expect(await flagged('checkout.agree-order')).toBe(false);
          expect(failure(await exportFile({ language: 'fa', humanReview: 'yes' })).code).toBe(
            'validation.failed',
          );
        });
      });

      it('takes the place of an older draft, never of what a person wrote or approved', async () => {
        await importDrafts(
          ['header.search', 'بگرد'],
          ['footer.copyright', '{year} <b>Mondapac</b>'],
        );
        ok(await approve('footer.copyright', 1));
        const own = ok(await save('assistant.quick-halal', 'گوشت حلال', 0));
        expect(own.row.status).toBe('needs-approval');
        const again = [
          ['header.search', 'جستجو'],
          ['footer.copyright', 'حق {year} <b>Mondapac</b>'],
          ['assistant.quick-halal', 'حلال'],
        ] as const;
        expect(await importDrafts(...again)).toMatchObject({ drafts: 1, replaced: 1, kept: 2 });
        expect((await row('header.search'))?.text).toBe('جستجو');
        expect((await row('footer.copyright'))?.text).toBe('{year} <b>Mondapac</b>');
        expect(await importDrafts(...again)).toMatchObject({ drafts: 0, unchanged: 1, kept: 2 });
      });

      it('goes live when one person approves it, also a sensitive one', async () => {
        await importDrafts(['assistant.quick-halal', 'گوشت حلال را نشان بده']);
        const { row: approved } = ok(await approve('assistant.quick-halal', 1));
        expect(approved).toMatchObject({ status: 'reviewed', sensitive: true, aiDraft: null });
        expect(await row('assistant.quick-halal')).toMatchObject({
          authorAccountId: null,
          approvedByAccountId: ADMIN,
          ai: { model: 'model-1' },
        });
        expect(audit.rows.at(-1)).toMatchObject({
          before: { status: 'draft' },
          after: { status: 'reviewed', author: 'ai' },
        });
        expect(failure(await approve('assistant.quick-halal', 2)).code).toBe(
          'translations.not-awaiting-approval',
        );
      });

      it('refuses a row with open braces and saves the others', async () => {
        const report = await importDrafts(
          ['footer.copyright', 'حق {year <b>Mondapac</b>'],
          ['header.search', 'جستجو'],
        );
        expect(report).toMatchObject({ drafts: 1, refused: 1 });
        expect(report.refusedRows).toMatchObject([
          { code: 'rejected', problems: [{ code: 'icu.syntax' }] },
        ]);
      });

      it('does not come back as a person’s text in a file made before another text took its place', async () => {
        await importDrafts(['header.search', 'جستجو کن']);
        const old = await exported();
        await importDrafts(['header.search', 'جستجو']);
        const back = asBase64(old);
        for (const dryRun of [true, false]) {
          const report = ok(await importFile({ language: 'fa', data: back, dryRun }));
          expect(report).toMatchObject({ reviewed: 0, refused: 1 });
          expect(report.refusedRows).toMatchObject([{ key: 'header.search', code: 'ai-draft' }]);
        }
        ok(await save('header.search', 'جستجوی کالا', 2));
        expect(ok(await importFile({ language: 'fa', data: back }))).toMatchObject({ refused: 1 });
        expect((await row('header.search'))?.text).toBe('جستجوی کالا');
      });

      it('may be taken over as it is once its English changed, but not by a file', async () => {
        await importDrafts(['header.search', 'جستجو']);
        manifest = manifestOf(102, { ...SITE, header: { ...SITE.header, search: 'Search here' } });
        ok(await new SyncTranslationKeys(gate, deps).execute(system(), {}));
        expect((await row('header.search'))?.status).toBe('changed');
        const file = await exported();
        expect(ok(await importFile({ language: 'fa', data: asBase64(file) }))).toMatchObject({
          reviewed: 0,
          unchanged: 1,
        });
        ok(await save('header.search', 'جستجو', 2));
        expect(await row('header.search')).toMatchObject({
          status: 'reviewed',
          ai: null,
          authorAccountId: ADMIN,
        });
      });

      it('needs two different people for a text about consent, cookies or reviews', async () => {
        manifest = manifestOf(101, { ...SITE, ...COOKIES });
        ok(await new SyncTranslationKeys(gate, deps).execute(system(), {}));
        await importDrafts(['cookies.body', 'سبد شما را به یاد داریم']);
        expect(ok(await approve('cookies.body', 1)).row).toMatchObject({
          status: 'needs-approval',
          approvableByYou: false,
          aiDraft: null,
        });
        expect(failure(await approve('cookies.body', 2)).code).toBe('translations.own-text');
        expect(ok(await catalogue('fa'))?.messages).toEqual({});
        expect(ok(await approve('cookies.body', 2, admin('admin', SECOND))).row.status).toBe(
          'reviewed',
        );
        // A person's own translation waits for a second one too.
        ok(await save('cookies.body', 'سبد خرید شما', 3));
        expect((await row('cookies.body'))?.status).toBe('needs-approval');
      });

      describe('approved together', () => {
        const part = { language: 'fa', kind: 'admin', area: 'orders' };
        const step = (i: number) => `admin-panel.orders.step${i}`;
        const sampleOf = async (input: object = part) =>
          ok(await new SampleAiDrafts(gate, deps).execute(admin(), input));
        const approveAll = (digest: unknown, input: object = part) =>
          new ApproveAiDrafts(gate, deps).execute(admin(), { ...input, digest });

        beforeEach(async () => {
          manifest = manifestOf(103, SITE, PANELS);
          ok(await new SyncTranslationKeys(gate, deps).execute(system(), {}));
          await importDrafts(
            ...Object.keys(ORDERS).map((key, i): DraftRow => [
              `admin-panel.orders.${key}`,
              `مرحلهٔ سفارش ${i}`,
              { check: i === 7 ? 'meaning' : 'ok' },
            ]),
            ['admin-panel.tax.save', 'ذخیرهٔ نرخ'],
            ['seller-panel.orders.title', 'سفارش‌ها'],
            ['header.search', 'جستجو'],
          );
          audit.rows.length = 0;
        });

        it('takes every draft of an area, and says how many are doubtful or sensitive', async () => {
          const { parts } = ok(
            await new ListAiDraftParts(gate, deps).execute(admin(), { language: 'fa' }),
          );
          expect(parts).toEqual([
            { kind: 'site', area: 'header', texts: 1 },
            { kind: 'admin', area: 'orders', texts: 30 },
            { kind: 'admin', area: 'tax', texts: 1 },
            { kind: 'seller', area: 'orders', texts: 1 },
          ]);
          const { digest, sample, ...counts } = await sampleOf();
          expect(counts).toEqual({
            texts: 30,
            more: false,
            subjects: { doubt: 1, money: 0, certificate: 0, delete: 0 },
            twoPeople: 0,
            coded: 0,
            refused: 0,
          });
          expect(sample).toHaveLength(20);
          // The doubtful one is always among the texts that the person reads.
          expect(sample[0]).toMatchObject({ key: step(7), subjects: ['doubt'] });
          expect(ok(await approveAll(digest))).toEqual({ approved: 30, waiting: 0, skipped: 0 });
          expect(await row(step(7))).toMatchObject({
            status: 'reviewed',
            authorAccountId: null,
            ai: { model: 'model-1' },
            approvedByAccountId: ADMIN,
          });
          for (const key of ['admin-panel.tax.save', 'header.search', 'seller-panel.orders.title'])
            expect((await row(key))?.status).toBe('draft');
          expect(audit.rows).toMatchObject([
            {
              action: 'languages.translations.approved-in-bulk',
              after: { language: 'fa', kind: 'admin', approved: 30, doubtful: 1, sample: 20 },
            },
          ]);
          expect(store.revisions.at(-1)).toMatchObject({ action: 'approve', changedBy: ADMIN });
          // Nothing is left, so the digest of nothing approves nothing.
          expect(failure(await approveAll((await sampleOf()).digest)).code).toBe(
            'translations.conflict',
          );
        });

        it('takes the whole language, and leaves the texts of two people to the second', async () => {
          const site = { ...SITE, ...COOKIES, pay: { total: PAY_AND_MAILS['pay.total'] } };
          manifest = manifestOf(104, site, PANELS);
          ok(await new SyncTranslationKeys(gate, deps).execute(system(), {}));
          await importDrafts(
            ['cookies.body', 'سبد شما را به یاد داریم'],
            ['assistant.quick-halal', 'گوشت حلال را نشان بده'],
            ['pay.total', 'جمع پرداختی'],
          );
          const all = { language: 'fa' };
          const { digest, texts, subjects, twoPeople } = await sampleOf(all);
          expect({ texts, twoPeople }).toEqual({ texts: 36, twoPeople: 1 });
          expect(subjects).toEqual({ doubt: 1, money: 2, certificate: 1, delete: 0 });
          audit.rows.length = 0;
          expect(ok(await approveAll(digest, all))).toEqual({
            approved: 35,
            waiting: 1,
            skipped: 0,
          });
          expect(audit.rows).toMatchObject([
            { after: { kind: null, approved: 35, waiting: 1, sensitive: 3 } },
          ]);
          expect(await row('assistant.quick-halal')).toMatchObject({
            status: 'reviewed',
            sensitive: true,
          });
          expect(ok(await catalogue('fa'))?.messages).toMatchObject({
            'header.search': 'جستجو',
            'pay.total': 'جمع پرداختی',
          });
          expect(await row('cookies.body')).toMatchObject({
            status: 'needs-approval',
            authorAccountId: ADMIN,
            approvedByAccountId: null,
          });
          expect(failure(await approve('cookies.body', 2)).code).toBe('translations.own-text');
          expect(ok(await approve('cookies.body', 2, admin('admin', SECOND))).row.status).toBe(
            'reviewed',
          );
          // What a translator reads later: the words of the AI, until a person changes them.
          const unedited = async () =>
            (
              await store.listGroups(market, {
                language: 'fa',
                viewer: ADMIN,
                kinds: ['site'],
                selector: {
                  view: 'all',
                  q: null,
                  area: null,
                  kind: null,
                  status: null,
                  claim: false,
                  placeholders: false,
                  doubt: false,
                  unedited: true,
                },
                sort: 'area',
                direction: 'asc',
                offset: 0,
                limit: 10,
              })
            ).groups.map((group) => group.id);
          expect(await unedited()).toEqual(['assistant.quick-halal', 'header.search', 'pay.total']);
          ok(await save('pay.total', 'مبلغ نهایی', 2));
          expect(await unedited()).toEqual(['assistant.quick-halal', 'header.search']);
        });

        it('takes one two-step code for the protected texts of the emails, or approves nothing', async () => {
          manifest = buildManifest({
            site: SITE,
            identityMail: {},
            notifications: new Map(
              Object.entries(PAY_AND_MAILS).filter(([key]) => key.startsWith('notifications.')),
            ),
            panels: PANELS,
            release: 104,
          });
          ok(await new SyncTranslationKeys(gate, deps).execute(system(), {}));
          await importDrafts(
            ['notifications.order-shipped.heading', 'سفارش شما در راه است'],
            ['notifications.order-shipped.button-note', 'باید وارد شوید'],
          );
          audit.rows.length = 0;
          const mails = { language: 'fa', kind: 'email' };
          const { digest, texts, coded } = await sampleOf(mails);
          expect({ texts, coded }).toEqual({ texts: 2, coded: 1 });
          stepUp.proofs = 0;
          expect(failure(await approveAll(digest, mails))).toEqual({
            code: 'second-factor.required',
            actionKey: 'languages.mail-translation.approve',
            subject: `mail-translation:${digest}`,
          });
          expect((await row('notifications.order-shipped.heading'))?.status).toBe('draft');
          expect(audit.rows).toEqual([]);
          // A failure on the way keeps the units before it, each with its rows, and is never an answer.
          stepUp.proofs = 1;
          const run = deps.unitOfWork.run.bind(deps.unitOfWork);
          let units = 0;
          const stops = jest.spyOn(deps.unitOfWork, 'run').mockImplementation((...args) => {
            units += 1;
            if (units === 3) throw new Error('lock not available');
            return run(...args);
          });
          await expect(approveAll(digest, mails)).rejects.toThrow('lock not available');
          stops.mockRestore();
          expect(stepUp.proofs).toBe(0);
          const locked = 'notifications.order-shipped.button-note';
          expect((await row(locked))?.status).toBe('reviewed');
          expect((await row('notifications.order-shipped.heading'))?.status).toBe('draft');
          const proof = { stepUpSessionId: expect.any(String) as string };
          expect(audit.rows).toMatchObject([
            // Which protected text the code opened.
            {
              action: 'languages.translation.approved',
              targetId: (await row(locked))?.id,
              after: { status: 'reviewed', ...proof },
            },
            { after: { approved: 1, ...proof } },
          ]);
          expect(failure(await approveAll(digest, mails)).code).toBe('translations.conflict');
          const left = await sampleOf(mails);
          expect(left).toMatchObject({ texts: 1, coded: 0 });
          expect(ok(await approveAll(left.digest, mails))).toMatchObject({ approved: 1 });
          expect(audit.rows.at(-1)).toMatchObject({
            after: { approved: 1, stepUpSessionId: null },
          });
        });

        it('approves nothing when a text changed after the sample was read', async () => {
          const { digest } = await sampleOf();
          expect((await sampleOf()).digest).toBe(digest);
          await importDrafts([step(3), 'گام سوم سفارش']);
          expect(failure(await approveAll(digest)).code).toBe('translations.conflict');
          expect((await row(step(0)))?.status).toBe('draft');
        });

        it('leaves a text that changes between the check and the write', async () => {
          const { digest } = await sampleOf();
          const holdKey = store.holdKey.bind(store);
          const update = store.update.bind(store);
          const held = jest
            .spyOn(store, 'holdKey')
            .mockImplementation((to, key, print) =>
              key === step(3) ? Promise.resolve(false) : holdKey(to, key, print),
            );
          const updated = jest
            .spyOn(store, 'update')
            .mockImplementation((to, change, revision) =>
              revision.key === step(4) ? Promise.resolve(false) : update(to, change, revision),
            );
          try {
            expect(ok(await approveAll(digest))).toEqual({ approved: 28, waiting: 0, skipped: 2 });
          } finally {
            held.mockRestore();
            updated.mockRestore();
          }
          for (const key of [step(3), step(4)]) expect((await row(key))?.status).toBe('draft');
          expect(audit.rows).toMatchObject([{ after: { approved: 28, oneArea: true } }]);
        });

        it('looks at each text again, whatever the store says about it', async () => {
          // What a new claim word does to a draft that came in before it: on the site it is refused,
          // in a panel it is counted.
          const change = async (key: string, text: string) => {
            const draft = await row(key);
            const revision = store.revisions.at(-1);
            if (draft === null || revision === undefined) throw new Error('no draft');
            const saved = { ...draft, expectedVersion: draft.version, text, at: T0 };
            await store.update(market, saved, revision);
          };
          await change(step(1), 'سفارش حلال');
          await change('header.search', 'جستجوی حلال');
          expect(await sampleOf()).toMatchObject({
            texts: 30,
            refused: 0,
            subjects: { certificate: 1 },
          });
          const all = { language: 'fa' };
          const { texts, refused, digest } = await sampleOf(all);
          expect({ texts, refused }).toEqual({ texts: 32, refused: 1 });
          ok(await approveAll(digest, all));
          expect((await row('header.search'))?.status).toBe('draft');
        });

        it('reads on when the first page holds nothing that may be approved', async () => {
          const many = Object.fromEntries(
            Array.from({ length: 1_010 }, (_, i) => [
              `k${String(i).padStart(4, '0')}`,
              'One more step',
            ]),
          );
          manifest = manifestOf(104, { ...SITE, many });
          ok(await new SyncTranslationKeys(gate, deps).execute(system(), {}));
          for (const [name, text] of Object.entries(many)) {
            const now = { createdAt: T0, updatedAt: T0 };
            const key = `many.${name}`;
            const ai = { model: 'model-1', run: 'run-1', doubts: [], note: null };
            const translationId = deps.ids.next<'Translation'>();
            const words = {
              language: 'fa',
              key,
              text: name < 'k1000' ? 'گام حلال' : 'گام دیگر',
              status: 'draft' as const,
              englishFingerprint: fingerprintOf(text),
              version: 1,
              ai,
            };
            await store.insert(
              market,
              {
                ...words,
                ...now,
                id: translationId,
                sensitive: false,
                needsHumanReview: false,
                authorAccountId: null,
                approvedByAccountId: null,
              },
              {
                ...words,
                id: deps.ids.next<'TranslationRevision'>(),
                translationId,
                action: 'save',
                changedAt: T0,
                changedBy: null,
              },
            );
          }
          expect(await sampleOf({ language: 'fa', kind: 'site', area: 'many' })).toMatchObject({
            texts: 10,
            more: false,
            refused: 1_000,
          });
        });

        it('refuses an area without its place, an unknown place and a made-up digest', async () => {
          for (const input of [
            { ...part, kind: 'sms' },
            { ...part, kind: undefined },
            { ...part, area: '' },
            { ...part, language: 'xx' },
          ]) {
            expect(failure(await new SampleAiDrafts(gate, deps).execute(admin(), input)).code).toBe(
              'validation.failed',
            );
            expect(failure(await approveAll('0'.repeat(64), input)).code).toBe('validation.failed');
          }
          expect(failure(await approveAll('x')).code).toBe('validation.failed');
          expect(failure(await approveAll('0'.repeat(64))).code).toBe('translations.conflict');
        });

        it('takes only the places in the account’s scope', async () => {
          deps = {
            ...deps,
            translators: {
              ...fullTranslatorAccess,
              accessOf: () => Promise.resolve({ languages: ['fa'], kinds: ['site'] }),
            },
          };
          expect(await sampleOf({ language: 'fa' })).toMatchObject({ texts: 1 });
          expect(failure(await new SampleAiDrafts(gate, deps).execute(admin(), part)).code).toBe(
            'access.denied',
          );
          expect(failure(await approveAll('0'.repeat(64))).code).toBe('access.denied');
        });
      });

      it('is not a person’s text because a person saves the same words', async () => {
        await importDrafts(['header.search', 'جستجو کن']);
        expect(failure(await save('header.search', ' جستجو  کن ', 1)).code).toBe(
          'translations.ai-draft',
        );
        const back = asBase64(await exported());
        expect(ok(await importFile({ language: 'fa', data: back }))).toMatchObject({
          reviewed: 0,
          unchanged: 1,
        });
        expect((await row('header.search'))?.status).toBe('draft');
      });

      it('belongs to the person who edits it, and a sensitive one then needs somebody else', async () => {
        await importDrafts(['header.search', 'بگرد'], ['assistant.quick-halal', 'حلال']);
        ok(await save('header.search', 'جستجو', 1));
        expect(await row('header.search')).toMatchObject({
          status: 'reviewed',
          authorAccountId: ADMIN,
          ai: null,
        });
        ok(await save('assistant.quick-halal', 'گوشت حلال را نشان بده', 1));
        expect(failure(await approve('assistant.quick-halal', 2)).code).toBe(
          'translations.own-text',
        );
      });
    });

    describe('the file itself', () => {
      it('refuses a workbook without the language sheet, or a required column, or a repeated one', async () => {
        const workbook = new ExcelJS.Workbook();
        workbook.addWorksheet('Arabic').addRow(['Key']);
        const noSheet = new Uint8Array(await workbook.xlsx.writeBuffer());
        expect(failure(await importFile({ language: 'fa', data: asBase64(noSheet) }))).toEqual({
          code: 'file.sheet-not-found',
        });

        const lacking = new ExcelJS.Workbook();
        const sheet = lacking.addWorksheet('Persian');
        sheet.addRow(['Key', 'English', 'Persian']);
        sheet.addRow(['header.search', 'Search', 'جستجو']);
        expect(
          failure(
            await importFile({
              language: 'fa',
              data: asBase64(new Uint8Array(await lacking.xlsx.writeBuffer())),
            }),
          ),
        ).toEqual({ code: 'translations.columns-invalid', columns: ['Fingerprint'] });

        const twice = new ExcelJS.Workbook();
        const other = twice.addWorksheet('Persian');
        other.addRow(['Key', 'Fingerprint', 'Persian', 'Persian']);
        other.addRow(['header.search', fingerprintOf('Search'), 'a', 'b']);
        expect(
          failure(
            await importFile({
              language: 'fa',
              data: asBase64(new Uint8Array(await twice.xlsx.writeBuffer())),
            }),
          ),
        ).toEqual({ code: 'translations.columns-invalid', columns: ['Persian'] });
      });

      it('refuses a formula cell, a file that is not a workbook, and a bad request', async () => {
        const workbook = new ExcelJS.Workbook();
        const sheet = workbook.addWorksheet('Persian');
        sheet.addRow(['Key', 'Fingerprint', 'Persian']);
        sheet.addRow(['header.search', fingerprintOf('Search'), { formula: '1+1' }]);
        const withFormula = new Uint8Array(await workbook.xlsx.writeBuffer());
        expect(failure(await importFile({ language: 'fa', data: asBase64(withFormula) }))).toEqual({
          code: 'file.formula-cell',
          rowNumber: 2,
        });
        expect(
          failure(
            await importFile({ language: 'fa', data: Buffer.from('a,b\n1,2').toString('base64') }),
          ),
        ).toMatchObject({ code: 'file.unsupported-type' });
        expect(failure(await importFile({ language: 'fa', data: '***' }))).toMatchObject({
          code: 'validation.failed',
        });
        expect(failure(await importFile({ language: 'fa' }))).toMatchObject({
          code: 'validation.failed',
        });
        expect(
          failure(await importFile({ language: 'fa', data: 'AAAA', dryRun: 'yes' })),
        ).toMatchObject({
          code: 'validation.failed',
        });
        expect(await store.ofLanguage(market, 'fa')).toEqual([]);
      });

      it('is refused for a non-admin, acting-as, the default language and an unadded language', async () => {
        const data = asBase64(await exported());
        expect(failure(await importFile({ language: 'fa', data }, admin('customer')))).toEqual({
          code: 'access.denied',
        });
        const base = admin();
        const actingAs = {
          ...base,
          actor: { ...base.actor, actingAs: { adminAccountId: ADMIN } },
        } as unknown as CallContext;
        expect(failure(await importFile({ language: 'fa', data }, actingAs))).toEqual({
          code: 'access.denied',
        });
        const defaultLanguage = markets.get(market.marketId).defaultLocale;
        expect(failure(await importFile({ language: defaultLanguage, data }))).toMatchObject({
          code: 'validation.failed',
        });
        expect(failure(await importFile({ language: 'ar', data }))).toEqual({
          code: 'languages.not-found',
        });
      });
    });
  });
});
