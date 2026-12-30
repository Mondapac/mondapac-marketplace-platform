import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { buildManifest, fingerprintOf, type Manifest } from '@mondapac/translation-kit';
import ExcelJS from 'exceljs';
import { Client } from 'pg';
import { CATALOGUE_KINDS } from '../../src/modules/languages/domain/translation';
import { fullTranslatorAccess } from '../../src/modules/languages/application/testing/in-memory-translator-scopes';
import { InMemoryMarketLanguages } from '../../src/modules/languages/application/testing/in-memory-market-languages';
import { PrismaTranslationRepository } from '../../src/modules/languages/infrastructure/prisma-translation.repository';
import { ConfigMarketDefaultLanguage } from '../../src/modules/languages/infrastructure/config-market-default-language';
import type { KeyMove } from '../../src/modules/languages/application/ports/translation-manifest-source';
import type { TranslationsDependencies } from '../../src/modules/languages/application/translations-dependencies';
import { ExportTranslations } from '../../src/modules/languages/application/use-cases/export-translations.use-case';
import { ListTranslationFileParts } from '../../src/modules/languages/application/use-cases/list-translation-file-parts.use-case';
import { ImportTranslations } from '../../src/modules/languages/application/use-cases/import-translations.use-case';
import { ApproveAiDrafts } from '../../src/modules/languages/application/use-cases/approve-ai-drafts.use-case';
import { ListAiDraftParts } from '../../src/modules/languages/application/use-cases/list-ai-draft-parts.use-case';
import { SampleAiDrafts } from '../../src/modules/languages/application/use-cases/sample-ai-drafts.use-case';
import { ApproveTranslation } from '../../src/modules/languages/application/use-cases/approve-translation.use-case';
import { MarkHumanReviewed } from '../../src/modules/languages/application/use-cases/mark-human-reviewed.use-case';
import { ListTranslations } from '../../src/modules/languages/application/use-cases/list-translations.use-case';
import { ReadCatalogueVersion } from '../../src/modules/languages/application/use-cases/read-catalogue-version.use-case';
import { ReadTranslationCatalogue } from '../../src/modules/languages/application/use-cases/read-translation-catalogue.use-case';
import { SaveTranslation } from '../../src/modules/languages/application/use-cases/save-translation.use-case';
import { seedStartingLanguages } from '../../src/modules/languages/application/seed-languages-flow';
import { SyncTranslationKeys } from '../../src/modules/languages/application/use-cases/sync-translation-keys.use-case';
import { SyncPageTexts } from '../../src/modules/languages/application/use-cases/sync-page-texts.use-case';
import { SyncMailText } from '../../src/modules/languages/application/use-cases/sync-mail-text.use-case';
import { ReadOutdatedMailKeys } from '../../src/modules/languages/application/use-cases/read-outdated-mail-keys.use-case';
import { CountMailLanguages } from '../../src/modules/languages/application/use-cases/count-mail-languages.use-case';
import { ReadPageTexts } from '../../src/modules/languages/application/use-cases/read-page-texts.use-case';
import { ReadReviewedPageKeys } from '../../src/modules/languages/application/use-cases/read-reviewed-page-keys.use-case';
import { PrismaRawReadPort } from '../../src/platform/persistence/raw-reads/prisma-raw-read-port';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { MAIL_KEY_MOVES } from '../../src/platform/mail/texts/body-carry-over';
import { TYPED_MAILS } from '../../src/platform/mail/texts/mail-registry';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { createXlsxParser } from '../../src/platform/xlsx-import/xlsx-import-parser';
import { ExceljsTranslationWorkbook } from '../../src/modules/languages/infrastructure/exceljs-translation-workbook';
import { FakeStepUp } from '../support/step-up-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import { describeTranslationListAtSize } from './languages-translation-list.db-suite';
import { createPersistence, marketOf, type Persistence } from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The translation store as the application role, in both Market fixtures (ADR-0057, build phase
// 5): the release step under its advisory lock and for a newer release only, a save and its
// revision, the four eyes of a sensitive text, the batched catalogue version, and the CHECKs and
// the grants that keep a translation from being deleted or approved by its author.

const T0 = Temporal.Instant.from('2026-12-06T04:00:00Z');
const CHECK = '23514';
const DENIED = '42501';
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

// Releases far above any a build writes (the commit time in seconds), so a worker job that ran
// elsewhere in the run can never make this spec's releases look old.
const BASE = 9_000_000_000;
const PANELS = {
  admin: { nav: { home: 'Home' }, tax: { save: 'Save rate' } },
  seller: { help: { steps: ['Open', 'Close'] } },
};
const manifestOf = (release: number, site: Record<string, unknown>): Manifest =>
  buildManifest({ site, identityMail: {}, notifications: new Map(), panels: PANELS, release });
const SITE = {
  header: { cart: '{count, plural, one {# item} other {# items}}', search: 'Search' },
  assistant: { 'quick-halal': 'Show halal meat' },
};

// The list and the sync at size, on the same tables: before the tests below, never beside them (their
// revisions are insert-only, so nothing could empty the tables after them).
describeTranslationListAtSize();

describe.each(TEST_MARKETS)('translation store in market %s (database)', (code) => {
  const market = marketOf(code);
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const writer = ids.next<'Account'>();
  const checker = ids.next<'Account'>();
  let manifest: Manifest = manifestOf(BASE + 100, SITE);
  let db: Persistence;
  let sql: Client;
  let deps: TranslationsDependencies;
  // The language rows are another spec's tables (and its data): a published `fa` is kept in memory
  // here, and only the translation tables are written.
  const languages = new InMemoryMarketLanguages();

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    deps = {
      unitOfWork: db.unitOfWork,
      translations: new PrismaTranslationRepository(
        db.service,
        new PrismaRawReadPort(db.root).forModule('languages'),
      ),
      languages,
      defaults: new ConfigMarketDefaultLanguage(markets),
      manifest: { current: () => manifest },
      audit: { record: () => Promise.resolve() },
      ids,
      clock,
      workbook: new ExceljsTranslationWorkbook(),
      fileParser: createXlsxParser(),
      translators: fullTranslatorAccess,
      stepUp: new FakeStepUp(),
    };
    languages.rows.set(market.marketId, [
      {
        id: ids.next<'MarketLanguage'>(),
        language: 'fa',
        state: 'published',
        version: 2,
        firstPublishedAt: T0,
        addedAt: T0,
        updatedAt: T0,
      },
    ]);
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  const as = (target: MarketContext, account: string): CallContext =>
    testCallContext(
      target,
      testAuthenticatedActor(target, {
        population: 'admin',
        accountId: account as never,
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
      'trans-db-abcd',
    );
  const ok = <T, E>(result: { ok: true; value: T } | { ok: false; error: E }): T => {
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const sync = (target: MarketContext) =>
    new SyncTranslationKeys(gate, deps).execute(testCallContext(target, 'system'), {});
  const save = (input: Record<string, unknown>, account: string = writer) =>
    new SaveTranslation(gate, deps).execute(as(market, account), input);

  it('syncs keys once per release, for this Market only', async () => {
    expect(await sync(market)).toMatchObject({
      ok: true,
      value: { outcome: 'synced', inserted: 7 },
    });
    expect(await sync(market)).toMatchObject({ ok: true, value: { outcome: 'up-to-date' } });
    const keys = await sql.query(
      `SELECT count(*)::int AS n FROM languages.translation_keys WHERE market_id = $1`,
      [market.marketId],
    );
    expect(keys.rows[0]).toEqual({ n: 7 });
    const release = await sql.query(
      `SELECT release FROM languages.translation_release WHERE market_id = $1`,
      [market.marketId],
    );
    expect(release.rows).toEqual([{ release: String(BASE + 100) }]);
  });

  it('lets only one of two workers of the same new release change anything', async () => {
    manifest = manifestOf(BASE + 101, {
      ...SITE,
      header: { ...SITE.header, search: 'Search all' },
    });
    const results = await Promise.all([sync(market), sync(market)]);
    const outcomes = results.map((r) => (r.ok ? r.value.outcome : 'refused')).sort();
    expect(outcomes).toEqual(['synced', 'up-to-date']);
    const row = await sql.query(
      `SELECT english, last_release FROM languages.translation_keys
        WHERE market_id = $1 AND key = 'header.search'`,
      [market.marketId],
    );
    expect(row.rows[0]).toMatchObject({ english: 'Search all', last_release: String(BASE + 101) });
  });

  it('saves with a revision, batches the catalogue version and reads it back', async () => {
    const first = await save({
      language: 'fa',
      key: 'header.search',
      text: 'جستجوی همه',
      expectedVersion: 0,
    });
    expect(first).toMatchObject({ ok: true, value: { row: { status: 'reviewed', version: 1 } } });
    clock.advance(Temporal.Duration.from({ seconds: 1 }));
    expect(
      await save({ language: 'fa', key: 'header.search', text: 'بگرد', expectedVersion: 1 }),
    ).toMatchObject({ ok: true });
    const read = (target: MarketContext) =>
      new ReadCatalogueVersion(gate, deps).execute(testCallContext(target, 'anonymous'), {
        language: 'fa',
      });
    expect(await read(market)).toEqual({ ok: true, value: { language: 'fa', version: 1 } });
    clock.advance(Temporal.Duration.from({ seconds: 6 }));
    expect(await read(market)).toEqual({ ok: true, value: { language: 'fa', version: 2 } });
    const body = await new ReadTranslationCatalogue(gate, deps).execute(
      testCallContext(market, 'anonymous'),
      { language: 'fa' },
    );
    expect(body).toMatchObject({
      ok: true,
      value: { version: 2, messages: { 'header.search': 'بگرد' } },
    });
    const revisions = await sql.query(
      `SELECT version, action FROM languages.translation_revisions
        WHERE market_id = $1 AND key = 'header.search' ORDER BY version`,
      [market.marketId],
    );
    expect(revisions.rows).toEqual([
      { version: 1, action: 'save' },
      { version: 2, action: 'save' },
    ]);
    // One row per Market, language and key, never one shared across Markets.
    const rows = await sql.query(
      `SELECT count(*)::int AS n FROM languages.translations
        WHERE market_id = $1 AND key = 'header.search'`,
      [market.marketId],
    );
    expect(rows.rows[0]).toEqual({ n: 1 });
  });

  it('keeps page texts as page keys, read with their page and never in the catalogue', async () => {
    const system = testCallContext(market, 'system');
    const syncPage = (texts: { key: string; english: string }[]) =>
      new SyncPageTexts(gate, deps).execute(system, { prefix: 'page.about.', texts });
    expect(
      await syncPage([
        { key: 'page.about.p1.b0', english: 'Who we are' },
        { key: 'page.about.p1.b1', english: 'Since <l0>2026</l0>.' },
      ]),
    ).toEqual({ ok: true, value: { inserted: 2, changed: 0, revived: 0, obsolete: 0 } });
    const kinds = await sql.query(
      `SELECT key, kind, state FROM languages.translation_keys
        WHERE market_id = $1 AND key LIKE 'page.about.%' ORDER BY key`,
      [market.marketId],
    );
    expect(kinds.rows).toEqual([
      { key: 'page.about.p1.b0', kind: 'page', state: 'active' },
      { key: 'page.about.p1.b1', kind: 'page', state: 'active' },
    ]);
    expect(
      await save({ language: 'fa', key: 'page.about.p1.b0', text: 'ما', expectedVersion: 0 }),
    ).toMatchObject({ ok: true, value: { row: { status: 'reviewed' } } });
    const read = () =>
      new ReadPageTexts(gate, deps).execute(testCallContext(market, 'anonymous'), {
        language: 'fa',
        prefix: 'page.about.',
      });
    expect(await read()).toEqual({
      ok: true,
      value: { language: 'fa', texts: { 'page.about.p1.b0': 'ما' } },
    });
    const body = await new ReadTranslationCatalogue(gate, deps).execute(
      testCallContext(market, 'anonymous'),
      { language: 'fa' },
    );
    expect(body.ok ? Object.keys(body.value?.messages ?? {}) : null).toEqual(['header.search']);
    // A page sync without a text makes it Obsolete, and its translation is no longer served.
    expect(await syncPage([{ key: 'page.about.p1.b1', english: 'Since <l0>2026</l0>.' }])).toEqual({
      ok: true,
      value: { inserted: 0, changed: 0, revived: 0, obsolete: 1 },
    });
    expect(await read()).toEqual({ ok: true, value: { language: 'fa', texts: {} } });
    // The application role cannot turn a page key into a code key, or back.
    await expect(
      sql.query(
        `UPDATE languages.translation_keys SET kind = 'other'
          WHERE market_id = $1 AND key = 'page.about.p1.b1'`,
        [market.marketId],
      ),
    ).rejects.toMatchObject({ code: DENIED });
  });

  it('keeps panel texts private: never in the catalogue, the preview, the gate or the file', async () => {
    const PANEL_KEYS = [
      'admin-panel.nav.home',
      'admin-panel.tax.save',
      'seller-panel.help.steps.0',
      'seller-panel.help.steps.1',
    ];
    const stored = await sql.query(
      `SELECT key, kind, area FROM languages.translation_keys
        WHERE market_id = $1 AND kind IN ('admin', 'seller') ORDER BY key`,
      [market.marketId],
    );
    expect(stored.rows).toEqual([
      { key: 'admin-panel.nav.home', kind: 'admin', area: 'nav' },
      { key: 'admin-panel.tax.save', kind: 'admin', area: 'tax' },
      { key: 'seller-panel.help.steps.0', kind: 'seller', area: 'help' },
      { key: 'seller-panel.help.steps.1', kind: 'seller', area: 'help' },
    ]);
    for (const key of PANEL_KEYS) {
      expect(
        await save({ language: 'fa', key, text: 'متن پنل', expectedVersion: 0 }),
      ).toMatchObject({ ok: true });
    }
    // Money waits for a second person; the rest is live after one.
    expect(
      await new ApproveTranslation(gate, deps).execute(as(market, checker), {
        language: 'fa',
        key: 'admin-panel.tax.save',
        expectedVersion: 1,
      }),
    ).toMatchObject({ ok: true, value: { row: { status: 'reviewed', sensitive: true } } });
    const read = await db.unitOfWork.run<readonly (readonly string[])[], never>(
      market,
      async () => ({
        ok: true,
        value: [
          [...(await deps.translations.reviewedTexts(market, 'fa')).keys()],
          [...(await deps.translations.previewTexts(market, 'fa', CATALOGUE_KINDS)).keys()],
        ],
      }),
      { readOnly: true },
    );
    if (!read.ok) throw new Error('read');
    for (const keys of read.value) {
      expect(keys).toContain('header.search');
      expect(keys.filter((key) => PANEL_KEYS.includes(key))).toEqual([]);
    }
    const body = await new ReadTranslationCatalogue(gate, deps).execute(
      testCallContext(market, 'anonymous'),
      { language: 'fa' },
    );
    expect(JSON.stringify(body)).not.toContain('متن پنل');
  });

  it('refuses a panel text under a public kind, and a public text under a panel kind (CHECK)', async () => {
    for (const [key, kind] of [
      ['admin-panel.nav.other', 'site'],
      ['seller-panel.nav.other', 'admin'],
      ['nav.other', 'seller'],
      ['nav.other', 'sms'],
    ]) {
      await expect(
        sql.query(
          `INSERT INTO languages.translation_keys
             (market_id, tenant_id, key, kind, english, fingerprint, state, first_release,
              last_release, updated_at)
           VALUES ($1, $2, $3, $4, 'Other', '0123456789ab', 'active', 1, 1, now())`,
          [market.marketId, market.tenantId, key, kind],
        ),
      ).rejects.toMatchObject({ code: CHECK });
    }
  });

  it('reads the Reviewed texts of several showcases in one read, and only theirs', async () => {
    const system = testCallContext(market, 'system');
    const A = 'showcase.01990000-0000-7000-8000-00000000aaaa.';
    const B = 'showcase.01990000-0000-7000-8000-00000000bbbb.';
    const C = 'showcase.01990000-0000-7000-8000-00000000cccc.';
    for (const prefix of [A, B, C]) {
      expect(
        await new SyncPageTexts(gate, deps).execute(system, {
          prefix,
          texts: [{ key: `${prefix}title`, english: 'Weekend deals' }],
        }),
      ).toMatchObject({ ok: true, value: { inserted: 1 } });
      expect(
        await save({ language: 'fa', key: `${prefix}title`, text: 'آخر هفته', expectedVersion: 0 }),
      ).toMatchObject({ ok: true });
    }
    const read = await new ReadPageTexts(gate, deps).execute(testCallContext(market, 'anonymous'), {
      language: 'fa',
      prefixes: [A, B],
    });
    expect(read).toEqual({
      ok: true,
      value: { language: 'fa', texts: { [`${A}title`]: 'آخر هفته', [`${B}title`]: 'آخر هفته' } },
    });
    // Which of the asked keys are Reviewed, per Published language, and only the asked ones.
    expect(
      await new ReadReviewedPageKeys(gate, deps).execute(testCallContext(market, 'anonymous'), {
        keys: [`${A}title`, `${C}title`, `${C}subtitle`],
      }),
    ).toEqual({ ok: true, value: { fa: [`${A}title`, `${C}title`] } });
    // Archived showcases sync no texts: their keys turn Obsolete and leave the Reviewed list, as
    // the other tests of this Market expect.
    for (const prefix of [A, B, C]) {
      expect(
        await new SyncPageTexts(gate, deps).execute(system, { prefix, texts: [] }),
      ).toMatchObject({ ok: true, value: { obsolete: 1 } });
    }
  });

  it('lets exactly one of two concurrent first saves win', async () => {
    const results = await Promise.all([
      save({
        language: 'fa',
        key: 'header.cart',
        text: '{count, plural, one {#} other {#}}',
        expectedVersion: 0,
      }),
      save({
        language: 'fa',
        key: 'header.cart',
        text: '{count, plural, one {# مورد} other {# مورد}}',
        expectedVersion: 0,
      }),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toEqual([
      { ok: false, error: { code: 'translations.conflict' } },
    ]);
  });

  it('holds a sensitive text for a second person, and the database refuses a self-approval', async () => {
    const saved = await save({
      language: 'fa',
      key: 'assistant.quick-halal',
      text: 'گوشت حلال را نشان بده',
      expectedVersion: 0,
    });
    expect(saved).toMatchObject({ ok: true, value: { row: { status: 'needs-approval' } } });
    const approver = (account: string) =>
      new ApproveTranslation(gate, deps).execute(as(market, account), {
        language: 'fa',
        key: 'assistant.quick-halal',
        expectedVersion: 1,
      });
    expect(await approver(writer)).toEqual({ ok: false, error: { code: 'translations.own-text' } });
    // Even by hand, as the application role, the CHECK says the approver is not the author.
    await expect(
      sql.query(
        `UPDATE languages.translations SET approved_by_account_id = author_account_id
          WHERE market_id = $1 AND key = 'assistant.quick-halal'`,
        [market.marketId],
      ),
    ).rejects.toMatchObject({ code: CHECK });
    expect(await approver(checker)).toMatchObject({
      ok: true,
      value: { row: { status: 'reviewed', version: 2 } },
    });
    const listed = await new ListTranslations(gate, deps).execute(as(market, writer), {
      language: 'fa',
      status: ['reviewed'],
    });
    expect(listed.ok && listed.value.rows.map((r) => r.key)).toEqual([
      'admin-panel.nav.home',
      'admin-panel.tax.save',
      'assistant.quick-halal',
      'header.cart',
      'header.search',
      'seller-panel.help.steps.0',
      'seller-panel.help.steps.1',
    ]);
  });

  it('marks a translation Changed when its English moves in a later release, and deletes none', async () => {
    manifest = manifestOf(BASE + 102, {
      ...SITE,
      header: { ...SITE.header, search: 'Search products' },
    });
    expect(await sync(market)).toMatchObject({ ok: true, value: { changed: 1 } });
    const row = await sql.query(
      `SELECT status, text FROM languages.translations
        WHERE market_id = $1 AND key = 'header.search'`,
      [market.marketId],
    );
    expect(row.rows[0]).toEqual({ status: 'changed', text: 'بگرد' });
    await expect(
      sql.query(`DELETE FROM languages.translations WHERE market_id = $1`, [market.marketId]),
    ).rejects.toMatchObject({ code: DENIED });
  });

  it('imports a translator file through the store, in units of work (no write on a dry run)', async () => {
    const key = await sql.query<{ fingerprint: string }>(
      `SELECT fingerprint FROM languages.translation_keys
        WHERE market_id = $1 AND key = 'header.search'`,
      [market.marketId],
    );
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('Persian');
    sheet.addRow(['Key', 'Fingerprint', 'Persian']);
    sheet.addRow(['header.search', key.rows[0]?.fingerprint ?? '', 'جستجوی محصولات']);
    sheet.addRow(['header.unknown', 'abcdef123456', 'ناشناخته']);
    const data = Buffer.from(await book.xlsx.writeBuffer()).toString('base64');
    const importFile = (dryRun: boolean) =>
      new ImportTranslations(gate, deps).execute(as(market, writer), {
        language: 'fa',
        data,
        dryRun,
      });
    const text = async () =>
      (
        await sql.query<{ status: string; text: string }>(
          `SELECT status, text FROM languages.translations
            WHERE market_id = $1 AND language = 'fa' AND key = 'header.search'`,
          [market.marketId],
        )
      ).rows[0];

    expect(await importFile(true)).toMatchObject({
      ok: true,
      value: { dryRun: true, rowsRead: 2, reviewed: 1, refused: 1 },
    });
    expect(await text()).toEqual({ status: 'changed', text: 'بگرد' });
    expect(await importFile(false)).toMatchObject({
      ok: true,
      value: {
        dryRun: false,
        reviewed: 1,
        refused: 1,
        refusedRows: [{ key: 'header.unknown', code: 'unknown-key' }],
      },
    });
    expect(await text()).toEqual({ status: 'reviewed', text: 'جستجوی محصولات' });
  });

  it('makes the file of one area from the store, for this Market only, and takes it back', async () => {
    const parts = await new ListTranslationFileParts(gate, deps).execute(as(market, writer), {});
    if (!parts.ok) throw new Error(parts.error.code);
    const header = parts.value.parts.find((part) => part.kind === 'site' && part.area === 'header');
    const active = await sql.query<{ key: string }>(
      `SELECT key FROM languages.translation_keys
        WHERE market_id = $1 AND kind = 'site' AND area = 'header' AND state = 'active'`,
      [market.marketId],
    );
    expect(header?.texts).toBe(active.rows.length);
    const file = await new ExportTranslations(gate, deps).execute(as(market, writer), {
      language: 'fa',
      kind: 'site',
      area: 'header',
    });
    if (!file.ok) throw new Error(file.error.code);
    expect(file.value.rows).toBe(active.rows.length);
    const report = await new ImportTranslations(gate, deps).execute(as(market, writer), {
      language: 'fa',
      data: Buffer.from(file.value.bytes).toString('base64'),
      dryRun: true,
    });
    // The texts written by the tests above are in the file and are left alone.
    expect(report).toMatchObject({
      ok: true,
      value: {
        rowsRead: active.rows.length,
        unchanged: active.rows.length,
        reviewed: 0,
        refused: 0,
      },
    });
    // The text is corrected after the file was made: the old one in the file does not come back.
    const at = async () =>
      (
        await sql.query<{ version: number; text: string }>(
          `SELECT version, text FROM languages.translations
            WHERE market_id = $1 AND language = 'fa' AND key = 'header.search'`,
          [market.marketId],
        )
      ).rows[0] as { version: number; text: string };
    const before = await at();
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(Buffer.from(file.value.bytes) as never);
    const versions = new Map<string, string>();
    book.getWorksheet('Persian')?.eachRow((row) => {
      versions.set(row.getCell(3).text, row.getCell(9).text);
    });
    expect(versions.get('header.search')).toBe(String(before.version));
    const save = (text: string, expectedVersion: number) =>
      new SaveTranslation(gate, deps).execute(as(market, writer), {
        language: 'fa',
        key: 'header.search',
        text,
        expectedVersion,
      });
    expect(await save('جستجوی کالا', before.version)).toMatchObject({ ok: true });
    expect(
      await new ImportTranslations(gate, deps).execute(as(market, writer), {
        language: 'fa',
        data: Buffer.from(file.value.bytes).toString('base64'),
      }),
    ).toMatchObject({
      ok: true,
      value: {
        withoutVersions: false,
        reviewed: 0,
        refused: 1,
        refusedRows: [{ key: 'header.search', code: 'conflict' }],
      },
    });
    expect((await at()).text).toBe('جستجوی کالا');
    expect(await save(before.text, before.version + 1)).toMatchObject({ ok: true });
  });

  it('flags the AI texts that were stored before the flag (the backfill of its migration)', async () => {
    const file = resolve(
      __dirname,
      '../../../../prisma/migrations/20261225195000_languages_needs_human_review/migration.sql',
    );
    const update = /^UPDATE [\s\S]*?;$/mu.exec(await readFile(file, 'utf8'))?.[0];
    if (update === undefined) throw new Error('no backfill in the migration');
    const text = { one: 'One', two: 'Two', three: 'Three' };
    manifest = manifestOf(BASE + 590, { ...SITE, cookies: text, backfill: text });
    ok(await sync(market));
    const draft = async (key: string, english: string, doubt = 'ok') => {
      const book = new ExcelJS.Workbook();
      const sheet = book.addWorksheet('Persian');
      sheet.addRow(['Key', 'Fingerprint', 'AI draft: Persian', 'Check', 'Details', 'Model', 'Run']);
      sheet.addRow([
        key,
        fingerprintOf(english),
        'سلام',
        doubt,
        doubt === 'ok' ? '' : 'meaning: hello',
        'model-1',
        'r1',
      ]);
      const data = Buffer.from(await book.xlsx.writeBuffer()).toString('base64');
      const input = { language: 'fa', data, aiDrafts: true };
      expect(
        ok(await new ImportTranslations(gate, deps).execute(as(market, writer), input)),
      ).toMatchObject({ drafts: 1 });
    };
    await draft('cookies.one', 'One');
    await draft('cookies.two', 'Two');
    await draft('backfill.one', 'One');
    await draft('backfill.two', 'Two', 'meaning');
    // The first of two people takes the words of the AI over; of the other text they write their own.
    const at = (key: string) => ({ language: 'fa', key, expectedVersion: 1 });
    ok(await new ApproveTranslation(gate, deps).execute(as(market, writer), at('cookies.one')));
    ok(
      await new SaveTranslation(gate, deps).execute(as(market, writer), {
        ...at('cookies.two'),
        text: 'درود',
      }),
    );
    // Undone at the end: the statement reads every row, also those of the other tests.
    await sql.query('BEGIN');
    try {
      await sql.query('UPDATE languages.translations SET needs_human_review = false');
      await sql.query(update);
      const { rows } = await sql.query(
        `SELECT key, needs_human_review AS flag FROM languages.translations
          WHERE market_id = $1 AND language = 'fa' AND key ~ '^(cookies|backfill)[.](one|two)$'
          ORDER BY key`,
        [market.marketId],
      );
      expect(rows).toEqual([
        { key: 'backfill.one', flag: false },
        { key: 'backfill.two', flag: true },
        { key: 'cookies.one', flag: true },
        { key: 'cookies.two', flag: false },
      ]);
    } finally {
      await sql.query('ROLLBACK');
    }
  });

  it('takes an AI draft, which only a person makes live, and refuses the rest (CHECKs)', async () => {
    const drafts = {
      'ai.one': 'Good morning',
      'ai.two': 'Good evening',
    } as const;
    manifest = manifestOf(BASE + 600, {
      ...SITE,
      ai: { one: 'Good morning', two: 'Good evening' },
    });
    ok(await sync(market));
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('Persian');
    sheet.addRow(['Key', 'Fingerprint', 'AI draft: Persian', 'Check', 'Details', 'Model', 'Run']);
    for (const [key, english] of Object.entries(drafts)) {
      sheet.addRow([
        key,
        fingerprintOf(english),
        'سلام',
        'meaning',
        'meaning: hello',
        'model-1',
        'r1',
      ]);
    }
    const data = Buffer.from(await book.xlsx.writeBuffer()).toString('base64');
    const report = ok(
      await new ImportTranslations(gate, deps).execute(as(market, writer), {
        language: 'fa',
        data,
        aiDrafts: true,
      }),
    );
    expect(report).toMatchObject({ drafts: 2, doubtful: 2, reviewed: 0, refused: 0 });

    const stored = async (key: string) =>
      (
        await sql.query<Record<string, unknown>>(
          `SELECT id, status, author_kind, author_account_id, ai_model, ai_run, ai_doubts, ai_note,
                  needs_human_review,
                  approved_by_account_id
             FROM languages.translations WHERE market_id = $1 AND language = 'fa' AND key = $2`,
          [market.marketId, key],
        )
      ).rows[0];
    expect(await stored('ai.one')).toMatchObject({
      status: 'draft',
      author_kind: 'ai',
      author_account_id: null,
      ai_model: 'model-1',
      ai_run: 'r1',
      ai_doubts: ['meaning'],
      ai_note: 'meaning: hello',
      needs_human_review: true,
    });
    // One person approves it, also the one who brought the file.
    ok(
      await new ApproveTranslation(gate, deps).execute(as(market, writer), {
        language: 'fa',
        key: 'ai.one',
        expectedVersion: 1,
      }),
    );
    expect(await stored('ai.one')).toMatchObject({
      status: 'reviewed',
      author_kind: 'ai',
      approved_by_account_id: writer,
      needs_human_review: true,
    });
    const mark = () =>
      new MarkHumanReviewed(gate, deps).execute(as(market, writer), {
        language: 'fa',
        keys: [{ key: 'ai.one', expectedVersion: 2 }],
      });
    expect(ok(await mark())).toEqual({ marked: 1, skipped: 0 });
    expect(ok(await mark())).toEqual({ marked: 0, skipped: 1 });
    expect(await stored('ai.one')).toMatchObject({ status: 'reviewed', needs_human_review: false });
    const history = await sql.query(
      `SELECT r.version, r.changed_by_kind, r.changed_by_account_id, r.ai_model
         FROM languages.translation_revisions r
        WHERE r.market_id = $1 AND r.key = 'ai.one' ORDER BY r.version`,
      [market.marketId],
    );
    expect(history.rows).toEqual([
      { version: 1, changed_by_kind: 'ai', changed_by_account_id: null, ai_model: 'model-1' },
      { version: 2, changed_by_kind: 'person', changed_by_account_id: writer, ai_model: null },
    ]);

    const change = (set: string) =>
      sql.query(
        `UPDATE languages.translations SET ${set}
          WHERE market_id = $1 AND language = 'fa' AND key = 'ai.two'`,
        [market.marketId],
      );
    for (const set of [
      `status = 'reviewed'`,
      `status = 'needs-approval'`,
      `author_kind = 'person'`,
      `author_account_id = '${writer}'`,
      `ai_model = NULL`,
      `ai_run = 'two words'`,
      `ai_doubts = ARRAY['Not a code']`,
      `ai_doubts = ARRAY['claim meaning']`,
      `ai_doubts = ARRAY['']`,
      `approved_by_account_id = '${writer}'`,
    ]) {
      await expect(change(set)).rejects.toMatchObject({ code: CHECK });
    }
    // A person who writes other words is the author from then on.
    ok(
      await new SaveTranslation(gate, deps).execute(as(market, writer), {
        language: 'fa',
        key: 'ai.two',
        text: 'عصر بخیر',
        expectedVersion: 1,
      }),
    );
    expect(await stored('ai.two')).toMatchObject({
      status: 'reviewed',
      author_kind: 'person',
      author_account_id: writer,
      ai_model: null,
      ai_doubts: [],
    });
    // The draft's words come back in a file made before that: they are refused.
    const old = new ExcelJS.Workbook();
    const persian = old.addWorksheet('Persian');
    persian.addRow(['Key', 'Fingerprint', 'Persian']);
    persian.addRow(['ai.two', fingerprintOf(drafts['ai.two']), 'سلام']);
    const back = ok(
      await new ImportTranslations(gate, deps).execute(as(market, writer), {
        language: 'fa',
        data: Buffer.from(await old.xlsx.writeBuffer()).toString('base64'),
      }),
    );
    expect(back.refusedRows).toMatchObject([{ key: 'ai.two', code: 'ai-draft' }]);
  });

  it('approves the AI drafts of one area together, the doubtful one too', async () => {
    const texts = { one: 'First step', two: 'Second step', three: 'Third step' };
    manifest = buildManifest({
      site: SITE,
      identityMail: {},
      notifications: new Map(),
      panels: { admin: { bulk: texts }, seller: {} },
      release: BASE + 700,
    });
    ok(await sync(market));
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('Persian');
    sheet.addRow(['Key', 'Fingerprint', 'AI draft: Persian', 'Check', 'Details', 'Model', 'Run']);
    for (const [key, english] of Object.entries(texts)) {
      const check = key === 'three' ? 'meaning' : 'ok';
      sheet.addRow([
        `admin-panel.bulk.${key}`,
        fingerprintOf(english),
        `گام ${key === 'one' ? 'اول' : 'بعدی'}`,
        check,
        '',
        'model-1',
        'r1',
      ]);
    }
    ok(
      await new ImportTranslations(gate, deps).execute(as(market, writer), {
        language: 'fa',
        data: Buffer.from(await book.xlsx.writeBuffer()).toString('base64'),
        aiDrafts: true,
      }),
    );
    const part = { language: 'fa', kind: 'admin', area: 'bulk' };
    expect(
      ok(await new ListAiDraftParts(gate, deps).execute(as(market, writer), { language: 'fa' }))
        .parts,
    ).toContainEqual({ kind: 'admin', area: 'bulk', texts: 3 });
    const {
      texts: count,
      subjects,
      digest,
    } = ok(await new SampleAiDrafts(gate, deps).execute(as(market, writer), part));
    expect(count).toBe(3);
    expect(subjects).toEqual({ doubt: 1, money: 0, certificate: 0, delete: 0 });
    expect(
      ok(await new ApproveAiDrafts(gate, deps).execute(as(market, writer), { ...part, digest })),
    ).toEqual({ approved: 3, waiting: 0, skipped: 0 });
    const { rows } = await sql.query(
      `SELECT key, status, approved_by_account_id FROM languages.translations
        WHERE market_id = $1 AND language = 'fa' AND key LIKE 'admin-panel.bulk.%' ORDER BY key`,
      [market.marketId],
    );
    expect(rows).toEqual([
      { key: 'admin-panel.bulk.one', status: 'reviewed', approved_by_account_id: writer },
      { key: 'admin-panel.bulk.three', status: 'reviewed', approved_by_account_id: writer },
      { key: 'admin-panel.bulk.two', status: 'reviewed', approved_by_account_id: writer },
    ]);
  });

  it('takes a live text back when a release finds a claim in it, and says that it judged', async () => {
    manifest = manifestOf(BASE + 910, { ...SITE, claims: { one: 'Good food', two: 'Good day' } });
    ok(await sync(market));
    for (const key of ['claims.one', 'claims.two']) {
      ok(await save({ language: 'fa', key, text: 'خوب', expectedVersion: 0 }));
    }
    // As if it had gone live before the list held the word.
    await sql.query(
      `UPDATE languages.translations SET text = 'غذای حلال'
        WHERE market_id = $1 AND language = 'fa' AND key = 'claims.one'`,
      [market.marketId],
    );
    manifest = manifestOf(BASE + 911, { ...SITE, claims: { one: 'Good food', two: 'Good day' } });
    ok(await sync(market));
    const rows = await sql.query(
      `SELECT key, status, sensitive, version FROM languages.translations
        WHERE market_id = $1 AND language = 'fa' AND key LIKE 'claims.%' ORDER BY key`,
      [market.marketId],
    );
    expect(rows.rows).toEqual([
      { key: 'claims.one', status: 'needs-approval', sensitive: true, version: 2 },
      { key: 'claims.two', status: 'reviewed', sensitive: false, version: 1 },
    ]);
    const history = await sql.query(
      `SELECT version, action, status, changed_by_kind, changed_by_account_id
         FROM languages.translation_revisions WHERE market_id = $1 AND key = 'claims.one'
        ORDER BY version DESC LIMIT 1`,
      [market.marketId],
    );
    expect(history.rows).toEqual([
      {
        version: 2,
        action: 'rejudge',
        status: 'needs-approval',
        changed_by_kind: 'system',
        changed_by_account_id: null,
      },
    ]);
    const release = await sql.query(
      `SELECT claims_release FROM languages.translation_release WHERE market_id = $1`,
      [market.marketId],
    );
    expect(release.rows).toEqual([{ claims_release: String(BASE + 911) }]);
    // An AI text that one person approved is a draft again; a node of an older release voids the note.
    await sql.query(
      `UPDATE languages.translations SET text = 'غذای حلال', status = 'reviewed', author_kind = 'ai',
              author_account_id = NULL, ai_model = 'm', ai_run = 'r', approved_by_account_id = $2
        WHERE market_id = $1 AND language = 'fa' AND key = 'claims.two'`,
      [market.marketId, checker],
    );
    ok(await sync(market));
    const draft = await sql.query(
      `SELECT status, ai_doubts, approved_by_account_id FROM languages.translations
        WHERE market_id = $1 AND language = 'fa' AND key = 'claims.two'`,
      [market.marketId],
    );
    expect(draft.rows).toEqual([
      { status: 'draft', ai_doubts: ['new-claim'], approved_by_account_id: null },
    ]);
    const current = manifest;
    manifest = { ...current, release: current.release - 1 };
    ok(await save({ language: 'fa', key: 'claims.one', text: 'خوب', expectedVersion: 2 }));
    manifest = current;
    const voided = await sql.query(
      `SELECT claims_release FROM languages.translation_release WHERE market_id = $1`,
      [market.marketId],
    );
    expect(voided.rows).toEqual([{ claims_release: null }]);
    // A run that began before that save may not say that it judged everything.
    const recordAfter = (olderSaves: number) =>
      db.unitOfWork.run<boolean, never>(market, async () => ({
        ok: true,
        value: await deps.translations.recordClaimsJudged(market, current.release, olderSaves),
      }));
    expect(await recordAfter(0)).toEqual({ ok: true, value: false });
    expect(await recordAfter(1)).toEqual({ ok: true, value: true });
    // The system only takes a text back: it makes none live, and does nothing in a person's name.
    const insert = (action: string, status: string, kind: string) =>
      sql.query(
        `INSERT INTO languages.translation_revisions
           (id, market_id, tenant_id, translation_id, language, key, version, action, text, status,
            english_fingerprint, changed_at, changed_by_kind, changed_by_account_id)
         SELECT $2, market_id, tenant_id, id, language, key, 99, $3, text, $4, english_fingerprint,
                now(), $5::text, CASE WHEN $5::text = 'person' THEN $6::uuid END
           FROM languages.translations
          WHERE market_id = $1 AND language = 'fa' AND key = 'claims.two'`,
        [market.marketId, ids.next(), action, status, kind, writer],
      );
    for (const [action, status, kind] of [
      ['rejudge', 'reviewed', 'system'],
      ['approve', 'needs-approval', 'system'],
      ['rejudge', 'needs-approval', 'person'],
    ] as const) {
      await expect(insert(action, status, kind)).rejects.toMatchObject({ code: CHECK });
    }
    await expect(
      sql.query(
        `UPDATE languages.translation_release SET claims_release = release + 1 WHERE market_id = $1`,
        [market.marketId],
      ),
    ).rejects.toMatchObject({ code: CHECK });
  });

  it('carries the texts of a mail body over to the parts it was cut into, in one unit', async () => {
    const mail = 'notifications.order-shipped';
    const { parts } = TYPED_MAILS[mail];
    const move = MAIL_KEY_MOVES.find(({ from }) => from === `${mail}.body`)!;
    const english =
      'Shipped\n\nGood news: a seller has shipped part of your order.\n\nOrder reference: {reference}\nCarrier: {carrier}{tracking}\n\nView your order (you will be asked to sign in):\n{orderUrl}\n';
    expect(fingerprintOf(english)).toBe(move.fingerprint);
    const withMail = (release: number, texts: ReadonlyMap<string, string>) =>
      buildManifest({
        site: SITE,
        identityMail: {},
        notifications: texts,
        panels: PANELS,
        release,
      });
    const last = await sql.query<{ release: string }>(
      `SELECT release FROM languages.translation_release WHERE market_id = $1`,
      [market.marketId],
    );
    const release = Number(last.rows[0]!.release);
    const before = deps;
    manifest = withMail(release + 1, new Map([[`${mail}.body`, english]]));
    ok(await sync(market));
    const saved = ok(
      await save({
        language: 'fa',
        key: `${mail}.body`,
        text: 'ارسال شد\n\nخبر خوب: ارسال شد.\n\nمرجع سفارش: {reference}\nشرکت حمل: {carrier}{tracking}\n\nمشاهده (وارد شوید):\n{orderUrl}\n',
        expectedVersion: 0,
      }),
    );
    manifest = withMail(
      release + 2,
      new Map(parts.map((part) => [`${mail}.${part.id}`, part.text])),
    );
    deps = { ...deps, manifest: { current: () => manifest, moves: () => MAIL_KEY_MOVES } };
    const results = await Promise.all([sync(market), sync(market)]);
    deps = before;
    // Only the worker that ends the release reports it, and the other one may have carried the texts: the
    // rows below prove that they were written once.
    expect(results.map((r) => ok(r).outcome).sort()).toEqual(['synced', 'up-to-date']);
    const rows = await sql.query(
      `SELECT t.key, t.text, t.status, t.author_account_id AS author, r.action, r.version
         FROM languages.translations t
         JOIN languages.translation_revisions r ON r.translation_id = t.id
        WHERE t.market_id = $1 AND t.language = 'fa' AND t.key LIKE $2 ORDER BY t.key`,
      [market.marketId, `${mail}.%`],
    );
    const row = (name: string, text: string) => ({
      key: `${mail}.${name}`,
      text,
      status: saved.row.status,
      author: writer,
      action: 'save',
      version: 1,
    });
    expect(rows.rows).toEqual([
      expect.objectContaining({ key: `${mail}.body`, status: 'obsolete' }),
      row('button', 'مشاهده'),
      row('button-note', 'وارد شوید'),
      row('carrier', 'شرکت حمل'),
      row('heading', 'ارسال شد'),
      row('opening', 'خبر خوب: ارسال شد.'),
      row('reference', 'مرجع سفارش'),
    ]);
  });

  it('carries approved, AI and Changed texts over with what they had, within the CHECKs', async () => {
    const cases = ['approved', 'ai-draft', 'ai-approved', 'changed', 'under-way'] as const;
    const body = 'Sent\n\nYour halal order is on its way.';
    const text = 'ارسال شد\n\nسفارش حلال شما در راه است.';
    const last = await sql.query<{ release: string }>(
      `SELECT release FROM languages.translation_release WHERE market_id = $1`,
      [market.marketId],
    );
    let release = Number(last.rows[0]?.release ?? BASE + 900);
    const approveOf = async (key: string) =>
      ok(
        await new ApproveTranslation(gate, deps).execute(as(market, checker), {
          language: 'fa',
          key,
          expectedVersion: 1,
        }),
      );
    const nextRelease = (site: Record<string, unknown>) => {
      release += 1;
      manifest = manifestOf(release, { ...SITE, cut: site });
    };
    const bodies = (changed: string) =>
      Object.fromEntries(
        cases.map((name) => [name, { body: name === 'changed' ? changed : body }]),
      );
    nextRelease(bodies('Gone\n\nYour halal order left.'));
    ok(await sync(market));
    for (const name of ['approved', 'changed', 'under-way']) {
      const key = `cut.${name}.body`;
      ok(await save({ language: 'fa', key, text, expectedVersion: 0 }));
      if (name !== 'under-way') await approveOf(key);
    }
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('Persian');
    sheet.addRow(['Key', 'Fingerprint', 'AI draft: Persian', 'Check', 'Details', 'Model', 'Run']);
    for (const name of ['ai-draft', 'ai-approved']) {
      sheet.addRow([
        `cut.${name}.body`,
        fingerprintOf(body),
        text,
        'meaning',
        'meaning: sent',
        'model-1',
        'r1',
      ]);
    }
    const brought = ok(
      await new ImportTranslations(gate, deps).execute(as(market, writer), {
        language: 'fa',
        data: Buffer.from(await book.xlsx.writeBuffer()).toString('base64'),
        aiDrafts: true,
      }),
    );
    expect(brought).toMatchObject({ drafts: 2, refusedRows: [] });
    await approveOf('cut.ai-approved.body');
    nextRelease(bodies(body));
    ok(await sync(market));

    nextRelease(
      Object.fromEntries(
        cases.map((name) => [
          name,
          { heading: 'Sent', opening: 'Your halal order is on its way.' },
        ]),
      ),
    );
    const before = deps;
    const moves: readonly KeyMove[] = cases.map((name) => ({
      from: `cut.${name}.body`,
      fingerprint: fingerprintOf(body),
      into: [`cut.${name}.heading`, `cut.${name}.opening`],
      split: (own) => {
        const [heading, opening] = own.split('\n\n');
        return new Map([
          [`cut.${name}.heading`, heading!],
          [`cut.${name}.opening`, opening!],
        ]);
      },
    }));
    deps = { ...deps, manifest: { current: () => manifest, moves: () => moves } };
    // A save under way holds its key: the sync waits for it and carries the words it leaves behind.
    await sql.query('BEGIN');
    await sql.query(
      `SELECT 1 FROM languages.translation_keys
        WHERE market_id = $1 AND key = 'cut.under-way.body' FOR SHARE`,
      [market.marketId],
    );
    const running = sync(market);
    await new Promise((resolve) => setTimeout(resolve, 500));
    await sql.query(
      `UPDATE languages.translations SET text = $2
        WHERE market_id = $1 AND language = 'fa' AND key = 'cut.under-way.body'`,
      [market.marketId, text.replace('ارسال شد', 'فرستاده شد')],
    );
    await sql.query('COMMIT');
    const report = ok(await running);
    deps = before;
    expect(report).toMatchObject({ outcome: 'synced', carried: 10 });

    const rows = await sql.query<Record<string, unknown>>(
      `SELECT t.key, t.text, t.status, t.author_kind AS author, t.author_account_id AS person,
              t.approved_by_account_id AS approver, t.version,
              (SELECT array_agg(r.action || ':' || r.status || ':' || r.changed_by_kind ORDER BY r.version)
                 FROM languages.translation_revisions r WHERE r.translation_id = t.id) AS history
         FROM languages.translations t
        WHERE t.market_id = $1 AND t.language = 'fa' AND t.key LIKE 'cut.%.heading' ORDER BY t.key`,
      [market.marketId],
    );
    const ai = { author: 'ai', person: null };
    const person = { author: 'person', person: writer };
    const approved = { status: 'reviewed', approver: checker, version: 2 };
    const row = (name: string, facts: object) => ({
      key: `cut.${name}.heading`,
      text: 'ارسال شد',
      ...facts,
    });
    expect(rows.rows).toEqual([
      row('ai-approved', {
        ...ai,
        ...approved,
        history: ['save:draft:ai', 'approve:reviewed:person'],
      }),
      row('ai-draft', {
        ...ai,
        status: 'draft',
        approver: null,
        version: 1,
        history: ['save:draft:ai'],
      }),
      row('approved', {
        ...person,
        ...approved,
        history: ['save:needs-approval:person', 'approve:reviewed:person'],
      }),
      row('changed', {
        ...person,
        status: 'changed',
        approver: checker,
        version: 1,
        history: ['save:changed:person'],
      }),
      row('under-way', {
        ...person,
        text: 'فرستاده شد',
        status: 'needs-approval',
        approver: null,
        version: 1,
        history: ['save:needs-approval:person'],
      }),
    ]);
  });

  describe('the text of a mail that an admin put in force (email texts plan PR 1.3)', () => {
    const MAIL = 'notifications.order-ready';
    const HEADING = `${MAIL}.heading`;
    const ADDED = `${MAIL}.added-1`;
    let release: number;
    const releaseWith = async (heading: string) => {
      release += 1;
      const next = manifestOf(release, SITE);
      const key = { key: HEADING, kind: 'email', english: heading } as const;
      const keys = [...next.keys, { ...key, fingerprint: fingerprintOf(heading) }];
      manifest = { ...next, keys };
      ok(await sync(market));
    };
    const follow = async (
      revision: number,
      sameMeaningSince: number,
      texts: Record<string, string>,
      target = market,
    ) =>
      ok(
        await new SyncMailText(gate, deps).execute(testCallContext(target, 'system'), {
          mail: MAIL,
          revision,
          sameMeaningSince,
          inForce: true,
          parts: Object.entries(texts).map(([id, english]) => ({ id, english })),
        }),
      );
    const keyRow = async (key: string) =>
      (
        await sql.query(
          `SELECT english, fingerprint, state, edited, code_english, code_fingerprint
             FROM languages.translation_keys WHERE market_id = $1 AND key = $2`,
          [market.marketId, key],
        )
      ).rows[0] as Record<string, unknown> | undefined;
    const row = async () =>
      (
        await sql.query(
          `SELECT text, status, version, english_fingerprint FROM languages.translations
            WHERE market_id = $1 AND language = 'fa' AND key = $2`,
          [market.marketId, HEADING],
        )
      ).rows[0] as Record<string, unknown> | undefined;

    beforeAll(async () => {
      const last = await sql.query<{ release: string }>(
        `SELECT release FROM languages.translation_release WHERE market_id = $1`,
        [market.marketId],
      );
      release = Number(last.rows[0]?.release ?? BASE + 2000);
      await releaseWith('On its way');
    });

    it('moves the key, then its translations after a small fix, with a revision of the system', async () => {
      ok(await save({ language: 'fa', key: HEADING, text: 'در راه است', expectedVersion: 0 }));
      expect(await follow(1, 1, { heading: 'It left today', 'added-1': 'Thanks.' })).toEqual({
        outcome: 'synced',
        moved: 2,
        kept: 0,
      });
      expect(await keyRow(HEADING)).toEqual({
        english: 'It left today',
        fingerprint: fingerprintOf('It left today'),
        state: 'active',
        edited: true,
        code_english: 'On its way',
        code_fingerprint: fingerprintOf('On its way'),
      });
      expect(await keyRow(ADDED)).toMatchObject({ edited: true, code_english: null });
      expect(await row()).toMatchObject({ status: 'changed', version: 2 });
      const outdated = async () =>
        ok(
          await new ReadOutdatedMailKeys(gate, deps).execute(
            testCallContext(market, 'anonymous'),
            {},
          ),
        )?.get(HEADING);
      expect(await outdated()).toEqual(['fa']);
      ok(await save({ language: 'fa', key: HEADING, text: 'امروز رفت', expectedVersion: 2 }));
      expect(await outdated()).toBeUndefined();
      expect(await follow(2, 1, { heading: 'It left today!', 'added-1': 'Thanks.' })).toMatchObject(
        { kept: 1 },
      );
      expect(await row()).toEqual({
        text: 'امروز رفت',
        status: 'reviewed',
        version: 4,
        english_fingerprint: fingerprintOf('It left today!'),
      });
      const revisions = await sql.query(
        `SELECT version, action, changed_by_kind FROM languages.translation_revisions
          WHERE market_id = $1 AND key = $2 ORDER BY version`,
        [market.marketId, HEADING],
      );
      expect(revisions.rows.at(-1)).toEqual({
        version: 4,
        action: 'follow',
        changed_by_kind: 'system',
      });
      const count = await new CountMailLanguages(gate, deps).execute(
        testCallContext(market, 'anonymous'),
        { mail: MAIL },
      );
      expect(count).toEqual({ ok: true, value: 1 });
      const catalogue = ok(
        await new ReadTranslationCatalogue(gate, deps).execute(
          testCallContext(market, 'anonymous'),
          { language: 'fa' },
        ),
      );
      expect(catalogue?.follows[HEADING]).toBe(fingerprintOf('It left today!'));
    });

    it('is not moved by a release, nor by late, repeated or concurrent deliveries', async () => {
      await releaseWith('On the road');
      expect(await keyRow(HEADING)).toMatchObject({
        english: 'It left today!',
        code_english: 'On the road',
      });
      const texts = { heading: 'It left today!', 'added-1': 'Thanks.' };
      const again = await Promise.all([
        follow(1, 1, { heading: 'It left today' }),
        follow(2, 1, texts),
        follow(2, 1, texts),
      ]);
      expect(again.map(({ outcome }) => outcome)).toEqual(['late', 'up-to-date', 'up-to-date']);
      expect(await row()).toMatchObject({ status: 'reviewed', version: 4 });
    });

    it('is of its own Market', async () => {
      const others = await sql.query(
        `SELECT count(*)::int AS n FROM languages.mail_text_syncs
          WHERE market_id = $1 AND mail = $2`,
        [market.marketId, MAIL],
      );
      expect(others.rows).toEqual([{ n: 1 }]);
    });

    it('goes back to the English of the code', async () => {
      await follow(3, 3, {});
      expect(await keyRow(HEADING)).toEqual({
        english: 'On the road',
        fingerprint: fingerprintOf('On the road'),
        state: 'active',
        edited: false,
        code_english: null,
        code_fingerprint: null,
      });
      expect(await keyRow(ADDED)).toMatchObject({ state: 'obsolete', edited: false });
      expect(await row()).toMatchObject({ status: 'changed' });
    });

    it.each([
      ['an edit of a key that is not a mail', `edited = true`, 'header.search'],
      [
        'code English of a key that nobody edited',
        `code_english = 'x', code_fingerprint = '0123456789ab'`,
        HEADING,
      ],
      ['an edit of an obsolete key', `edited = true`, ADDED],
      ['code English without its fingerprint', `edited = true, code_english = 'x'`, HEADING],
    ])('is refused by the database: %s', async (_name, change, key) => {
      await expect(
        sql.query(
          `UPDATE languages.translation_keys SET ${change} WHERE market_id = $1 AND key = $2`,
          [market.marketId, key],
        ),
      ).rejects.toMatchObject({ code: CHECK });
    });
  });

  it('loads the texts of the release by the owner’s order, once, and never over a person’s (CHECKs)', async () => {
    manifest = manifestOf(BASE + 3000, {
      ...SITE,
      seed: { one: 'Good day', two: 'Good night', three: 'See you' },
    });
    ok(await sync(market));
    ok(await save({ language: 'fa', key: 'seed.two', text: 'شب خوش', expectedVersion: 0 }));
    const words = new Map([
      [fingerprintOf('Good day'), 'روز بخیر'],
      [fingerprintOf('Good night'), 'شب بخیر'],
    ]);
    const seed = () =>
      seedStartingLanguages(
        {
          ...deps,
          seed: {
            forMarket: () => ({
              order: 'owner-order-test',
              beforeLegalPages: false,
              releaseCheck: null,
              languages: [{ language: 'fa', surfaces: ['site'] }],
            }),
            texts: () => ({
              find: (_key: string, fingerprint: string) => {
                const text = words.get(fingerprint);
                return text === undefined
                  ? null
                  : { text, model: 'model-1', run: 'r1', doubts: [], review: true };
              },
            }),
          },
        } as never,
        testCallContext(market, 'system'),
      );
    // The language is published already: only what is missing comes in.
    expect(ok(await seed())).toMatchObject({ outcome: 'done', written: 1, refused: 0 });
    expect(ok(await seed())).toMatchObject({ outcome: 'done', written: 0 });

    const stored = await sql.query(
      `SELECT key, text, status, author_kind, approved_by_account_id, approved_by_order, needs_human_review
         FROM languages.translations
        WHERE market_id = $1 AND language = 'fa' AND key LIKE 'seed.%' ORDER BY key`,
      [market.marketId],
    );
    expect(stored.rows).toEqual([
      {
        key: 'seed.one',
        text: 'روز بخیر',
        status: 'reviewed',
        author_kind: 'ai',
        approved_by_account_id: null,
        approved_by_order: 'owner-order-test',
        needs_human_review: true,
      },
      expect.objectContaining({ key: 'seed.two', text: 'شب خوش', author_kind: 'person' }),
    ]);
    const history = await sql.query(
      `SELECT version, action, status, changed_by_kind, changed_by_account_id, changed_by_order
         FROM languages.translation_revisions
        WHERE market_id = $1 AND key = 'seed.one' ORDER BY version`,
      [market.marketId],
    );
    expect(history.rows).toEqual([
      {
        version: 1,
        action: 'save',
        status: 'draft',
        changed_by_kind: 'ai',
        changed_by_account_id: null,
        changed_by_order: null,
      },
      {
        version: 2,
        action: 'approve',
        status: 'reviewed',
        changed_by_kind: 'order',
        changed_by_account_id: null,
        changed_by_order: 'owner-order-test',
      },
    ]);

    const change = (key: string, set: string) =>
      sql.query(
        `UPDATE languages.translations SET ${set}
          WHERE market_id = $1 AND language = 'fa' AND key = $2`,
        [market.marketId, key],
      );
    // An AI text is live by a person or by an order; an order has a name, and stands behind no person's
    // sensitive text.
    await expect(change('seed.one', 'approved_by_order = NULL')).rejects.toMatchObject({
      code: CHECK,
    });
    await expect(change('seed.one', `approved_by_order = 'Two words'`)).rejects.toMatchObject({
      code: CHECK,
    });
    await expect(
      change(
        'seed.two',
        `sensitive = true, approved_by_account_id = NULL, approved_by_order = 'owner-order-test'`,
      ),
    ).rejects.toMatchObject({ code: CHECK });
  });

  it('keeps the revisions insert-only and refuses a bidi control in a text (CHECKs)', async () => {
    await expect(
      sql.query(`UPDATE languages.translation_revisions SET text = 'x' WHERE market_id = $1`, [
        market.marketId,
      ]),
    ).rejects.toMatchObject({ code: DENIED });
    await expect(
      sql.query(
        `UPDATE languages.translations SET text = $2 WHERE market_id = $1 AND key = 'header.search'`,
        [market.marketId, 'سلام‮خطر'],
      ),
    ).rejects.toMatchObject({ code: CHECK });
    await expect(
      sql.query(`UPDATE languages.translation_keys SET fingerprint = 'XYZ' WHERE market_id = $1`, [
        market.marketId,
      ]),
    ).rejects.toMatchObject({ code: CHECK });
  });
});
