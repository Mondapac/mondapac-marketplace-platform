import { encodeAuditFields, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { buildManifest } from '@mondapac/translation-kit';
import ExcelJS from 'exceljs';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { ExceljsSheetWriter } from '../../../platform/list-export';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { createXlsxParser } from '../../../platform/xlsx-import/xlsx-import-parser';
import { LANGUAGES_AUDIT_ACTIONS } from '../domain/audit';
import { ConfigMarketDefaultLanguage } from '../infrastructure/config-market-default-language';
import { ExceljsTranslationWorkbook } from '../infrastructure/exceljs-translation-workbook';
import type { GateDependencies } from './gate-flow';
import type { PreviewDependencies } from './preview-flow';
import { InMemoryMarketLanguages } from './testing/in-memory-market-languages';
import { InMemoryTranslations } from './testing/in-memory-translations';
import { InMemoryTranslatorScopes } from './testing/in-memory-translator-scopes';
import type { TranslationListDependencies } from './translation-list-flow';
import { StoreTranslatorAccess } from './translator-scope-flow';
import { ApproveTranslation } from './use-cases/approve-translation.use-case';
import { CountTranslationGroups } from './use-cases/count-translation-groups.use-case';
import { ExportTranslationGroups } from './use-cases/export-translation-groups.use-case';
import { ExportTranslations } from './use-cases/export-translations.use-case';
import { ImportTranslations } from './use-cases/import-translations.use-case';
import { ListTranslatableLanguages } from './use-cases/list-translatable-languages.use-case';
import { ListTranslationFileParts } from './use-cases/list-translation-file-parts.use-case';
import { ListTranslationGroups } from './use-cases/list-translation-groups.use-case';
import { ListTranslationsToApprove } from './use-cases/list-translations-to-approve.use-case';
import { ListTranslations } from './use-cases/list-translations.use-case';
import { ListTranslatorScopes } from './use-cases/list-translator-scopes.use-case';
import { RemoveTranslatorScope } from './use-cases/remove-translator-scope.use-case';
import { MarkHumanReviewed } from './use-cases/mark-human-reviewed.use-case';
import { SaveTranslation } from './use-cases/save-translation.use-case';
import { SetTranslatorScope } from './use-cases/set-translator-scope.use-case';
import { SignNativeReview } from './use-cases/sign-native-review.use-case';
import { StartLanguagePreview } from './use-cases/start-language-preview.use-case';
import { SyncTranslationKeys } from './use-cases/sync-translation-keys.use-case';

// What a translator's account may work on (ADR-0068), in memory on both Market fixtures: who sets a
// scope, and that every use case of the translations keeps to it, not the panel alone.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-25T02:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);
const TRANSLATOR = id<'Account'>(0xae);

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

const MANIFEST = buildManifest({
  site: { header: { search: 'Search' }, badge: { halal: 'Certified halal' } },
  identityMail: {},
  notifications: new Map(),
  panels: {
    admin: { nav: { home: 'Admin home' }, tax: { save: 'Save rate' } },
    seller: { nav: { home: 'Seller home' }, disputes: { pay: 'Pay the buyer' } },
  },
  release: 100,
});

const DENIED = { ok: false, error: { code: 'access.denied' } };
const UNKNOWN = { ok: false, error: { code: 'translations.key-not-found' } };

describe.each([['AU'], ['ZZ']] as const)('translator scopes of market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const as = (accountId: Id<'Account'>) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId,
        sessionId: id<'Session'>(0x61),
        sellerId: null,
      }),
      `ts-${accountId.slice(-2)}-abcdefgh`,
    );
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });

  let store: InMemoryTranslations;
  let scopes: InMemoryTranslatorScopes;
  let audit: RecordingAudit;
  /** The accounts that hold `languages.language.manage`. */
  let managers: string[];
  let managersUnreadable: boolean;
  let deps: TranslationListDependencies & GateDependencies;

  const value = <T, E>(result: { ok: true; value: T } | { ok: false; error: E }): T => {
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const scopeDeps = () => ({
    unitOfWork: deps.unitOfWork,
    scopes,
    audit,
    clock: new FixedClock(T0),
  });
  const setScope = (input: Record<string, unknown>, context = as(ADMIN)) =>
    new SetTranslatorScope(gate, scopeDeps()).execute(context, {
      accountId: TRANSLATOR,
      languages: ['fa'],
      surfaces: ['seller-panel'],
      expectedVersion: 0,
      ...input,
    });
  const removeScope = (expectedVersion: number, accountId: string = TRANSLATOR) =>
    new RemoveTranslatorScope(gate, scopeDeps()).execute(as(ADMIN), { accountId, expectedVersion });
  const save = (key: string, language = 'fa', account = TRANSLATOR) =>
    new SaveTranslation(gate, deps).execute(as(account), {
      language,
      key,
      text: 'متن',
      expectedVersion: 0,
    });
  const approve = (key: string, language = 'fa') =>
    new ApproveTranslation(gate, deps).execute(as(TRANSLATOR), {
      language,
      key,
      expectedVersion: 1,
    });

  beforeEach(async () => {
    const clock = new FixedClock(T0);
    store = new InMemoryTranslations();
    scopes = new InMemoryTranslatorScopes();
    audit = new RecordingAudit();
    managers = [ADMIN];
    managersUnreadable = false;
    const languages = new InMemoryMarketLanguages();
    languages.rows.set(
      market.marketId,
      ['fa', 'ar'].map((language, index) => ({
        id: id<'MarketLanguage'>(0x700 + index),
        language,
        state: 'draft',
        version: 1,
        firstPublishedAt: null,
        addedAt: T0,
        updatedAt: T0,
      })),
    );
    const unitOfWork = new FakeUnitOfWork();
    deps = {
      unitOfWork,
      translations: store,
      languages,
      defaults: new ConfigMarketDefaultLanguage(markets),
      manifest: { current: () => MANIFEST },
      audit,
      ids: new SequenceIdGenerator(clock),
      clock,
      sheetWriter: new ExceljsSheetWriter(),
      workbook: new ExceljsTranslationWorkbook(),
      fileParser: createXlsxParser(),
      translators: new StoreTranslatorAccess(unitOfWork, scopes, {
        managesLanguages: (_context, accountId) =>
          managersUnreadable
            ? Promise.reject(new Error('no connection'))
            : Promise.resolve(managers.includes(accountId)),
      }),
    } as unknown as typeof deps;
    value(await new SyncTranslationKeys(gate, deps).execute(testCallContext(market, 'system'), {}));
  });

  describe('who sets a scope', () => {
    it('sets, changes, lists and removes it, each audited with codes only', async () => {
      expect(
        value(await setScope({ surfaces: ['admin-panel', 'site'], languages: ['fa', 'ar'] })),
      ).toMatchObject({
        accountId: TRANSLATOR,
        languages: ['ar', 'fa'],
        surfaces: ['site', 'admin-panel'],
        version: 1,
        updatedBy: ADMIN,
      });
      value(await setScope({ expectedVersion: 1 }));
      const listed = value(
        await new ListTranslatorScopes(gate, scopeDeps()).execute(as(ADMIN), {}),
      );
      expect(listed).toMatchObject([
        { accountId: TRANSLATOR, languages: ['fa'], surfaces: ['seller-panel'], version: 2 },
      ]);
      expect(value(await removeScope(2))).toEqual({ removed: true });
      expect(audit.rows.map((row) => row.after)).toEqual([
        { languages: ['ar', 'fa'], surfaces: ['site', 'admin-panel'], version: 1 },
        { languages: ['fa'], surfaces: ['seller-panel'], version: 2 },
        { version: 2 },
      ]);
      expect(audit.rows.map((row) => row.before)).toEqual([
        { languages: [], surfaces: [] },
        { languages: ['ar', 'fa'], surfaces: ['site', 'admin-panel'] },
        { languages: ['fa'], surfaces: ['seller-panel'] },
      ]);
    });

    it('refuses an own scope, an old version and one that is not there', async () => {
      const own = { ok: false, error: { code: 'languages.own-scope' } };
      expect(await setScope({ accountId: ADMIN })).toEqual(own);
      expect(await removeScope(1, ADMIN)).toEqual(own);
      expect(await setScope({ expectedVersion: 1 })).toMatchObject({
        error: { code: 'languages.conflict' },
      });
      expect(await removeScope(1)).toMatchObject({ error: { code: 'languages.scope-not-found' } });
      value(await setScope({}));
      expect(await setScope({})).toMatchObject({ error: { code: 'languages.conflict' } });
      expect(await removeScope(2)).toMatchObject({ error: { code: 'languages.conflict' } });
    });

    it.each([
      [{ accountId: 'x' }, 'accountId'],
      [{ languages: [] }, 'languages'],
      [{ languages: ['fa', 'fa'] }, 'languages'],
      [{ languages: ['xx'] }, 'languages'],
      [{ languages: 'fa' }, 'languages'],
      [{ surfaces: [] }, 'surfaces'],
      [{ surfaces: ['seller'] }, 'surfaces'],
      [{ expectedVersion: -1 }, 'expectedVersion'],
    ])('refuses %j', async (input, path) => {
      expect(await setScope(input)).toMatchObject({
        error: { code: 'validation.failed', fields: [{ path }] },
      });
    });
  });

  describe('without a scope', () => {
    it('one who manages the languages translates everything', async () => {
      managers.push(TRANSLATOR);
      value(await save('header.search'));
      value(await save('seller-panel.nav.home', 'ar'));
    });

    it('nobody translates while it cannot be read who manages the languages', async () => {
      managers.push(TRANSLATOR);
      managersUnreadable = true;
      expect(await save('header.search')).toEqual(DENIED);
    });

    it('an account with the translation permissions alone translates and sees nothing', async () => {
      expect(await save('header.search')).toEqual(DENIED);
      expect(
        await new ListTranslationGroups(gate, deps).execute(as(TRANSLATOR), { language: 'fa' }),
      ).toEqual(DENIED);
      expect(await new ListTranslationFileParts(gate, deps).execute(as(TRANSLATOR), {})).toEqual(
        DENIED,
      );
      expect(
        value(await new ListTranslatableLanguages(gate, deps).execute(as(TRANSLATOR), {})),
      ).toEqual([]);
    });

    it('nobody translates while the scopes cannot be read', async () => {
      scopes.failing = true;
      expect(await save('header.search', 'fa', ADMIN)).toEqual(DENIED);
    });
  });

  describe('the staff preview of the site', () => {
    const preview = (language: string, account = TRANSLATOR) =>
      new StartLanguagePreview(gate, {
        ...deps,
        previews: { add: () => Promise.resolve() },
        secrets: { mint: () => ({ secret: 'link', hash: new Uint8Array(32) }) },
        site: { originOf: () => 'https://shop.example' },
      } as unknown as PreviewDependencies).execute(as(account), { language });

    it('stays open to a colleague without a scope', async () => {
      value(await preview('fa'));
    });

    it('shows a scoped account only its languages, and only with the site in its scope', async () => {
      value(await setScope({}));
      expect(await preview('fa')).toEqual(DENIED);
      value(await setScope({ surfaces: ['site'], expectedVersion: 1 }));
      value(await preview('fa'));
      expect(await preview('ar')).toEqual(DENIED);
    });

    it('is refused while the scopes cannot be read', async () => {
      scopes.failing = true;
      expect(await preview('fa')).toEqual(DENIED);
    });
  });

  describe('with a scope of one language and one panel', () => {
    beforeEach(async () => {
      // A scope limits one who manages the languages too.
      managers.push(TRANSLATOR);
      for (const key of ['badge.halal', 'admin-panel.tax.save', 'seller-panel.disputes.pay']) {
        value(await save(key, 'fa', ADMIN));
      }
      value(await setScope({}));
    });

    it('saves that language on that panel only', async () => {
      value(await save('seller-panel.nav.home'));
      expect(await save('seller-panel.nav.home', 'ar')).toEqual(DENIED);
      // As unknown as a key that does not exist: nothing tells them apart.
      expect(await save('admin-panel.nav.home')).toEqual(UNKNOWN);
      expect(await save('header.search')).toEqual(UNKNOWN);
      expect(await save('no.such-key')).toEqual(UNKNOWN);
      expect(await store.find(market, 'fa', 'admin-panel.nav.home')).toBeNull();
    });

    it('approves that language on that panel only', async () => {
      expect(await approve('admin-panel.tax.save')).toEqual(UNKNOWN);
      expect(await approve('badge.halal')).toEqual(UNKNOWN);
      expect(await approve('seller-panel.disputes.pay', 'ar')).toEqual(DENIED);
      expect(value(await approve('seller-panel.disputes.pay'))).toMatchObject({
        row: { status: 'reviewed' },
      });
    });

    it('marks as reviewed that language on that panel only', async () => {
      const mark = (key: string, language = 'fa') =>
        new MarkHumanReviewed(gate, deps).execute(as(TRANSLATOR), {
          language,
          keys: [{ key, expectedVersion: 1 }],
        });
      expect(await mark('admin-panel.tax.save')).toEqual(UNKNOWN);
      expect(await mark('badge.halal')).toEqual(UNKNOWN);
      expect(await mark('seller-panel.disputes.pay', 'ar')).toEqual(DENIED);
      // In their scope: the text has no flag, so nothing is marked.
      expect(value(await mark('seller-panel.disputes.pay'))).toEqual({ marked: 0, skipped: 1 });
    });

    it('sees no other text in a list, a count, an area or an export', async () => {
      const input = { language: 'fa' };
      const groups = value(
        await new ListTranslationGroups(gate, deps).execute(as(TRANSLATOR), input),
      );
      expect(JSON.stringify(groups)).not.toMatch(/admin|header|badge|Certified/u);
      expect(groups.counts.all).toBe(2);
      expect(
        value(await new CountTranslationGroups(gate, deps).execute(as(TRANSLATOR), input)),
      ).toMatchObject({ counts: { all: 2 } });
      const rows = value(await new ListTranslations(gate, deps).execute(as(TRANSLATOR), input));
      expect(rows.rows.map((row) => row.key).sort()).toEqual([
        'seller-panel.disputes.pay',
        'seller-panel.nav.home',
      ]);
      expect(JSON.stringify(rows.areas)).not.toMatch(/header|tax/u);
      const waiting = value(
        await new ListTranslationsToApprove(gate, deps).execute(as(TRANSLATOR), input),
      );
      expect(waiting.rows.map((row) => row.key)).toEqual(['seller-panel.disputes.pay']);

      const everything = value(
        await new ListTranslationGroups(gate, deps).execute(as(ADMIN), input),
      );
      const outside = everything.items.find((row) => JSON.stringify(row).includes('Admin home'))!;
      expect(
        await new ExportTranslationGroups(gate, deps).execute(as(TRANSLATOR), {
          language: 'fa',
          format: 'csv',
          ids: outside.id,
        }),
      ).toEqual(UNKNOWN);
      for (const useCase of [
        new ListTranslationGroups(gate, deps),
        new CountTranslationGroups(gate, deps),
        new ListTranslations(gate, deps),
        new ListTranslationsToApprove(gate, deps),
      ]) {
        expect(await useCase.execute(as(TRANSLATOR), { language: 'ar' })).toEqual(DENIED);
      }
    });

    it('offers that language alone, with the progress of that panel', async () => {
      const offered = value(
        await new ListTranslatableLanguages(gate, deps).execute(as(TRANSLATOR), {}),
      );
      expect(offered.map((row) => [row.code, row.percent])).toEqual([['fa', 0]]);
      value(await save('seller-panel.nav.home'));
      const after = value(
        await new ListTranslatableLanguages(gate, deps).execute(as(TRANSLATOR), {}),
      );
      expect(after.map((row) => row.percent)).toEqual([50]);
    });

    it('takes and brings back a file of that panel only', async () => {
      const exportFile = (input: Record<string, unknown>, account = TRANSLATOR) =>
        new ExportTranslations(gate, deps).execute(as(account), { language: 'fa', ...input });
      expect(await exportFile({ language: 'ar' })).toEqual(DENIED);
      expect(await exportFile({ kind: 'admin' })).toEqual(DENIED);
      const keysOf = async (bytes: Uint8Array) => {
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(Buffer.from(bytes) as never);
        const keys: string[] = [];
        workbook.getWorksheet('Persian')?.eachRow((row, number) => {
          if (number > 1) keys.push(row.getCell(3).text);
        });
        return keys.sort();
      };
      expect(await keysOf(value(await exportFile({})).bytes)).toEqual([
        'seller-panel.disputes.pay',
        'seller-panel.nav.home',
      ]);
      const parts = value(
        await new ListTranslationFileParts(gate, deps).execute(as(TRANSLATOR), {}),
      );
      expect(JSON.stringify(parts)).not.toMatch(/header|tax|badge/u);

      // A file a colleague made holds every text: the rows outside the scope are refused.
      const whole = new ExcelJS.Workbook();
      await whole.xlsx.load(Buffer.from(value(await exportFile({}, ADMIN)).bytes) as never);
      whole.getWorksheet('Persian')?.eachRow((row, number) => {
        if (number > 1) row.getCell(6).value = 'از پرونده';
      });
      const file = Buffer.from(await whole.xlsx.writeBuffer()).toString('base64');
      value(
        await new ImportTranslations(gate, deps).execute(as(TRANSLATOR), {
          language: 'fa',
          data: file,
          dryRun: false,
        }),
      );
      expect(await store.find(market, 'fa', 'seller-panel.nav.home')).toMatchObject({
        text: 'از پرونده',
      });
      for (const key of ['admin-panel.nav.home', 'header.search']) {
        expect(await store.find(market, 'fa', key)).toBeNull();
      }
      expect(
        await new ImportTranslations(gate, deps).execute(as(TRANSLATOR), {
          language: 'ar',
          data: file,
        }),
      ).toEqual(DENIED);
    });

    it('may not sign the native review, which speaks for the whole site', async () => {
      expect(
        await new SignNativeReview(gate, deps).execute(as(TRANSLATOR), { language: 'fa' }),
      ).toEqual(DENIED);
    });
  });
});
