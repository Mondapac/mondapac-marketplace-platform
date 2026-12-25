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
import type { TranslationsDependencies } from './translations-dependencies';
import { ExportTranslations } from './use-cases/export-translations.use-case';
import { ImportTranslations } from './use-cases/import-translations.use-case';
import { ReadTranslationCatalogue } from './use-cases/read-translation-catalogue.use-case';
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

// The translator's file is the site's: no row of a panel goes out in it or comes in with it.
const PANELS = { admin: { nav: { home: 'Home' } }, seller: { nav: { home: 'Home' } } };

const manifestOf = (release: number, site: Record<string, unknown>): Manifest =>
  buildManifest({ site, identityMail: {}, notifications: new Map(), panels: PANELS, release });

const SITE = {
  header: {
    cart: '{count, plural, =0 {Cart, empty} one {Cart, # item} other {Cart, # items}}',
    search: 'Search',
  },
  nav: { back: '- Back', formula: '=SUM(1,1)' },
  assistant: { 'quick-halal': 'Show halal meat' },
  legal: { terms: 'Our terms of service' },
  footer: { copyright: 'Copyright {year} <b>Mondapac</b>' },
};

const FILE_HEADER = ['#', 'Type', 'Key', 'English', 'Notes', 'Persian', 'Fingerprint', 'Status'];

describe.each([['AU'], ['ZZ']] as const)('translation file of market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const admin = (population: 'admin' | 'customer' = 'admin') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: ADMIN,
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
        'legal.terms',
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
      expect(search?.cells[7]).toBe('Reviewed');
      manifest = manifestOf(101, { header: { cart: SITE.header.cart } });
      ok(await new SyncTranslationKeys(gate, deps).execute(system(), {}));
      const later = await tableOf(await exported(), 'Persian');
      expect(later.rows.map((row) => row.cells[2])).toEqual(['header.cart']);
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
        'legal.terms': 'شرایط استفاده',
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
      expect(await store.find(market, 'fa', 'legal.terms')).toMatchObject({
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
        sheet.addRow([
          '102',
          'admin',
          'admin-panel.nav.home',
          'Home',
          '',
          'خانه',
          fingerprintOf('Home'),
          '',
        ]);
      });
      const report = ok(await importFile({ language: 'fa', data: asBase64(file) }));
      expect(report).toMatchObject({ reviewed: 1, refused: 4 });
      expect(report.refusedRows.map((row) => row.code)).toEqual([
        'unknown-key',
        'duplicate-key',
        'incomplete-row',
        'unknown-key',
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
        'legal.terms': 'شرایط استفاده',
      });
      const report = ok(await importFile({ language: 'fa', data: asBase64(file), asDraft: true }));
      expect(report).toMatchObject({ drafts: 2, reviewed: 0, needsApproval: 0, asDraft: true });
      expect(ok(await catalogue('fa'))?.messages).toEqual({});
    });

    it('only checks with dryRun: the same answer, nothing written', async () => {
      const file = await filled(await exported(), {
        'header.search': 'جستجو',
        'legal.terms': 'شرایط استفاده',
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
