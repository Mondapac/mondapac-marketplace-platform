import { encodeAuditFields, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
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
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { FIXED_LISTS } from '../../../platform/languages/fixed-list-coverage';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { createXlsxParser } from '../../../platform/xlsx-import/xlsx-import-parser';
import { LANGUAGES_AUDIT_ACTIONS } from '../domain/audit';
import type { FixedListCount, LegalPage } from '../domain/publish-gate';
import { ConfigMarketDefaultLanguage } from '../infrastructure/config-market-default-language';
import { ExceljsTranslationWorkbook } from '../infrastructure/exceljs-translation-workbook';
import { LegalPagesRegistry } from '../infrastructure/legal-pages-registry';
import { FixedListsRegistry } from '../infrastructure/fixed-lists-registry';
import { StorePublishGate, type GateDependencies } from './gate-flow';
import { InMemoryLegalPages } from './testing/in-memory-legal-pages';
import { InMemoryMarketLanguages } from './testing/in-memory-market-languages';
import { InMemorySignOffFiles, InMemorySignOffs } from './testing/in-memory-sign-offs';
import { InMemoryTranslations } from './testing/in-memory-translations';
import { fullTranslatorAccess } from './testing/in-memory-translator-scopes';
import type { TranslationsDependencies } from './translations-dependencies';
import { AddLegalSignOff } from './use-cases/add-legal-sign-off.use-case';
import { ReadLegalSignOffFile } from './use-cases/read-legal-sign-off-file.use-case';
import { SaveTranslation } from './use-cases/save-translation.use-case';
import { SignNativeReview } from './use-cases/sign-native-review.use-case';
import { SyncTranslationKeys } from './use-cases/sync-translation-keys.use-case';
import { ViewLanguageGate } from './use-cases/view-language-gate.use-case';
import { ViewTurnOffImpact } from './use-cases/view-turn-off-impact.use-case';
import { BuyerLanguageCountRegistryImpl } from '../infrastructure/buyer-language-count-registry';

// The full publish gate in memory on both Market fixtures (ADR-0057 decision 7; language module
// build phase 10): the six checks, the lawyer's one sign-off of the English legal pages for the whole
// Market (refused until every page is published, voided when the English of one changes) and the
// native reviewer's one-time sign-off.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-06T02:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);
const REVIEWER = id<'Account'>(0xae);
const PDF = Buffer.from('%PDF-1.7\n%approval\n%%EOF\n').toString('base64');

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

const SITE = {
  header: { search: 'Search' },
};
/** The English of the legal pages, as storefront publishes them. */
const LEGAL = {
  terms: 'Our terms of service',
  privacy: 'How we keep your data',
  cookies: 'The cookies we use',
  'seller-terms': 'What a seller agrees to',
};
const MAIL = new Map([['notifications.order-shipped.subject', 'Your order']]);
// The gate is about the site: no count, sign-off or answer below may move because these exist.
const PANELS = {
  admin: { nav: { home: 'Home' }, legal: { terms: 'Terms' } },
  seller: { nav: { home: 'Home' } },
};

const manifestOf = (release: number, site: Record<string, unknown>): Manifest =>
  buildManifest({ site, identityMail: {}, notifications: MAIL, panels: PANELS, release });

const fullLists = (): FixedListCount[] =>
  FIXED_LISTS.map((list) => ({ list, total: 3, translated: 3 }));

describe.each([['AU'], ['ZZ']] as const)('publish gate of market %s', (code) => {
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
      `gate-${account.slice(-2)}-abcdefgh`,
    );
  const actingAs = (context: CallContext) =>
    ({
      ...context,
      actor: { ...context.actor, actingAs: { adminAccountId: ADMIN } },
    }) as unknown as CallContext;
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });

  let clock: FixedClock;
  let manifest: Manifest;
  let translations: InMemoryTranslations;
  let languages: InMemoryMarketLanguages;
  let signOffs: InMemorySignOffs;
  let files: InMemorySignOffFiles;
  let lists: FixedListCount[] | null;
  let buyers: number | null;
  let legalPages: InMemoryLegalPages;
  let audit: RecordingAudit;
  let store: TranslationsDependencies;
  let deps: GateDependencies;

  const ok = <T, E>(result: { ok: true; value: T } | { ok: false; error: E }): T => {
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const failure = <T, E>(result: { ok: true; value: T } | { ok: false; error: E }): E => {
    if (result.ok) throw new Error('expected a refusal');
    return result.error;
  };
  const sync = () =>
    new SyncTranslationKeys(gate, store).execute(testCallContext(market, 'system'), {});
  const save = (key: string, text: string, expectedVersion = 0) =>
    new SaveTranslation(gate, store).execute(admin(), {
      language: 'fa',
      key,
      text,
      expectedVersion,
    });
  const view = (language: unknown = 'fa', context = admin()) =>
    new ViewLanguageGate(gate, deps).execute(context, { language });
  const publish = (page: LegalPage, english: string) =>
    legalPages.publish(page, english, clock.now());
  const publishAll = (pages: Readonly<Record<string, string>> = LEGAL) => {
    for (const [page, english] of Object.entries(pages)) publish(page as LegalPage, english);
  };
  const signOff = async (input: Record<string, unknown> = {}, context = admin()) =>
    new AddLegalSignOff(gate, deps).execute(context, {
      legalVersion: ok(await view()).legalVersion ?? '0'.repeat(12),
      lawyerName: 'Sara Ahmadi',
      signedOn: '2026-12-01',
      file: PDF,
      ...input,
    });
  const signNative = (context = admin(REVIEWER)) =>
    new SignNativeReview(gate, deps).execute(context, { language: 'fa' });
  const translateAll = async () => {
    ok(await save('header.search', 'جستجو'));
    ok(await save('notifications.order-shipped.subject', 'سفارش شما'));
  };
  beforeEach(async () => {
    clock = new FixedClock(T0);
    manifest = manifestOf(100, SITE);
    translations = new InMemoryTranslations();
    languages = new InMemoryMarketLanguages();
    signOffs = new InMemorySignOffs();
    files = new InMemorySignOffFiles();
    lists = fullLists();
    legalPages = new InMemoryLegalPages();
    audit = new RecordingAudit();
    const unitOfWork = new FakeUnitOfWork();
    const ids = new SequenceIdGenerator(clock);
    const defaults = new ConfigMarketDefaultLanguage(markets);
    store = {
      unitOfWork,
      translations,
      languages,
      defaults,
      manifest: { current: () => manifest },
      audit,
      ids,
      clock,
      workbook: new ExceljsTranslationWorkbook(),
      fileParser: createXlsxParser(),
      translators: fullTranslatorAccess,
      stepUp: new FakeStepUp(),
    };
    buyers = 12;
    deps = {
      translators: fullTranslatorAccess,
      unitOfWork,
      languages,
      translations,
      signOffs,
      files,
      fixedLists: {
        expectedLists: FIXED_LISTS,
        count: () => Promise.resolve(lists),
        names: () => Promise.resolve([]),
      },
      legalPages,
      buyers: { count: () => Promise.resolve(buyers) },
      defaults,
      manifest: { current: () => manifest },
      audit,
      ids,
      clock,
    };
    languages.rows.set(market.marketId, [
      {
        id: id<'MarketLanguage'>(0x701),
        language: 'fa',
        state: 'draft',
        version: 1,
        firstPublishedAt: null,
        addedAt: T0,
        updatedAt: T0,
      },
    ]);
    ok(await sync());
  });

  it('starts with every text check not done and the legal pages not signed', async () => {
    publishAll();
    const gateView = ok(await view());
    expect(gateView).toMatchObject({ language: 'fa', state: 'draft', ready: false });
    expect(gateView.checks).toEqual([
      { id: 'site-text', done: false, required: true, progress: { done: 0, total: 1 } },
      { id: 'buyer-emails', done: false, required: true, progress: { done: 0, total: 1 } },
      { id: 'fixed-lists', done: true, required: true, progress: { done: 15, total: 15 } },
      { id: 'claim-words', done: true, required: true, progress: null },
      { id: 'legal-pages', done: false, required: true, progress: { done: 0, total: 4 } },
      { id: 'native-review', done: false, required: false, progress: null },
    ]);
    // The native review is not counted: it keeps no language from being published.
    expect(gateView.checksLeft).toBe(3);
    expect(gateView.legalPages.map((p) => p.status)).toEqual([
      'not-signed',
      'not-signed',
      'not-signed',
      'not-signed',
    ]);
    expect(gateView.legalSignOff).toBeNull();
    expect(gateView.legalVersion).toMatch(/^[0-9a-f]{12}$/);
  });

  it('turns green with every text Reviewed, one lawyer sign-off and a native reviewer', async () => {
    await translateAll();
    publishAll();
    ok(await signOff());
    expect(ok(await signNative())).toEqual({ signedAt: T0 });
    const gateView = ok(await view());
    expect(gateView).toMatchObject({ ready: true, checksLeft: 0 });
    expect(gateView.legalPages).toEqual(
      ['terms', 'privacy', 'cookies', 'seller-terms'].map((page) => ({
        page,
        status: 'signed',
        versionNo: 1,
        publishedAt: T0,
      })),
    );
    expect(gateView.legalSignOff).toMatchObject({
      lawyerName: 'Sara Ahmadi',
      fileSize: Buffer.from(PDF, 'base64').length,
    });
    expect(gateView.nativeReview).toEqual({ signedAt: T0, byYou: false });
    expect(ok(await view('fa', admin(REVIEWER))).nativeReview?.byYou).toBe(true);
    expect(await new StorePublishGate(deps).check(admin(), 'fa')).toEqual({
      ready: true,
      checksLeft: 0,
      onlyLegalPagesLeft: false,
      nativeReviewer: REVIEWER,
    });
    expect(audit.rows.filter((row) => row.action.includes('sign'))).toMatchObject([
      {
        action: 'languages.site-legal-sign-off.added',
        after: { pages: ['terms', 'privacy', 'cookies', 'seller-terms'] },
      },
      { action: 'languages.native-review.signed' },
    ]);
  });

  it('waits for the running release to judge the stored texts with its claim words', async () => {
    const claimWords = async () => ok(await view()).checks[3]?.done;
    expect(await claimWords()).toBe(true);
    manifest = manifestOf(200, SITE);
    expect(await claimWords()).toBe(false);
    ok(await sync());
    expect(await claimWords()).toBe(true);
    // A node of the release before may still answer beside the new one.
    manifest = manifestOf(100, SITE);
    expect(await claimWords()).toBe(true);
  });

  it('counts one sign-off for every language of the Market', async () => {
    publishAll();
    ok(await signOff());
    const [fa] = languages.rows.get(market.marketId) ?? [];
    languages.rows.set(market.marketId, [
      fa!,
      { ...fa!, id: id<'MarketLanguage'>(0x703), language: 'ar' },
    ]);
    const legalOf = async (language: string) =>
      ok(await view(language)).checks.find((check) => check.id === 'legal-pages');
    expect(await legalOf('ar')).toEqual({
      id: 'legal-pages',
      done: true,
      required: true,
      progress: { done: 4, total: 4 },
    });
    expect(await legalOf('ar')).toEqual(await legalOf('fa'));
  });

  it('stays closed and signs nothing while the published pages cannot be read', async () => {
    publishAll();
    ok(await signOff());
    const { legalVersion } = ok(await view());
    legalPages.unavailable = true;
    const gateView = ok(await view());
    expect(gateView.legalVersion).toBeNull();
    expect(new Set(gateView.legalPages.map((entry) => entry.status))).toEqual(
      new Set(['unavailable']),
    );
    expect(gateView.checks.find((check) => check.id === 'legal-pages')).toEqual({
      id: 'legal-pages',
      done: false,
      required: true,
      progress: null,
    });
    expect(failure(await signOff({ legalVersion }))).toEqual({
      code: 'languages.legal-pages-unavailable',
    });
    expect(files.objects.size).toBe(1);
  });

  it('reads every legal page from its owner, and answers unknown until bound or when one fails', async () => {
    const registry = new LegalPagesRegistry();
    expect(await registry.read(admin())).toBeNull();
    publishAll({ terms: LEGAL.terms });
    const asked: string[] = [];
    registry.bind({
      publishedVersion: async (_context, page) => {
        asked.push(page);
        return (await legalPages.read())?.[page as LegalPage] ?? null;
      },
    });
    expect(await registry.read(admin())).toEqual(await legalPages.read());
    expect(asked).toEqual(['terms', 'privacy', 'cookies', 'seller-terms']);
    registry.bind({
      publishedVersion: (_context, page) =>
        page === 'cookies' ? Promise.reject(new Error('down')) : Promise.resolve(null),
    });
    expect(await registry.read(admin())).toBeNull();
  });

  it('voids the sign-off when the English of one legal page changes, whichever it is', async () => {
    publishAll();
    ok(await signOff());
    for (const page of ['terms', 'seller-terms'] as const) {
      publish(page, `${LEGAL[page]}, changed`);
      const gateView = ok(await view());
      expect(gateView.legalPages.filter((entry) => entry.status !== 'signed')).toMatchObject([
        { page, status: 'english-changed' },
      ]);
      expect(gateView.checks.find((check) => check.id === 'legal-pages')).toMatchObject({
        done: false,
        required: true,
        progress: { done: 3, total: 4 },
      });
      // The sign-off is still shown, and the old English put back is the English that was signed.
      expect(gateView.legalSignOff).not.toBeNull();
      publish(page, LEGAL[page]);
      expect(ok(await view()).legalPages.every((entry) => entry.status === 'signed')).toBe(true);
    }
    // A new sign-off counts for the new English.
    publish('privacy', 'How we keep your data now');
    ok(await signOff());
    expect(ok(await view()).legalPages.every((entry) => entry.status === 'signed')).toBe(true);
  });

  it('refuses a sign-off while a legal page is not published', async () => {
    const { cookies, ...others } = LEGAL;
    publishAll(others);
    const gateView = ok(await view());
    expect(gateView.legalVersion).toBeNull();
    expect(gateView.legalPages[2]).toEqual({
      page: 'cookies',
      status: 'english-missing',
      versionNo: null,
      publishedAt: null,
    });
    expect(failure(await signOff())).toEqual({ code: 'languages.legal-english-missing' });
    expect(files.objects.size).toBe(0);
    publish('cookies', cookies);
    ok(await signOff());
  });

  it('refuses a sign-off for other English than the admin was shown', async () => {
    publishAll();
    const { legalVersion } = ok(await view());
    publish('terms', 'Our new terms of service');
    expect(failure(await signOff({ legalVersion }))).toEqual({
      code: 'languages.legal-english-changed',
    });
    expect(files.objects.size).toBe(0);

    // Published while the file was being stored: nothing is written either.
    const store = files.store.bind(files);
    files.store = async (...args) => {
      publish('terms', 'Our newest terms of service');
      return store(...args);
    };
    expect(failure(await signOff())).toEqual({ code: 'languages.legal-english-changed' });
    expect(ok(await view()).legalSignOff).toBeNull();
    expect(audit.rows).toEqual([]);
  });

  it('checks every field of a sign-off', async () => {
    publishAll();
    expect(
      failure(
        await signOff({
          legalVersion: 'terms',
          lawyerName: ' ',
          signedOn: '2027-01-01',
          file: 'not base64!',
        }),
      ),
    ).toEqual({
      code: 'validation.failed',
      fields: [
        { path: 'legalVersion', code: 'value' },
        { path: 'lawyerName', code: 'value' },
        { path: 'signedOn', code: 'value' },
        { path: 'file', code: 'value' },
      ],
    });
    expect(failure(await signOff({ signedOn: '2026-02-30' }))).toMatchObject({
      code: 'validation.failed',
    });
    expect(failure(await signOff({ lawyerName: 'Sara\u202eAhmadi' }))).toMatchObject({
      code: 'validation.failed',
    });
  });

  it('stores only a PDF and serves it back to a viewer', async () => {
    publishAll();
    const notPdf = Buffer.from('<html>').toString('base64');
    expect(failure(await signOff({ file: notPdf }))).toEqual({ code: 'file.unsupported-type' });
    files.unavailable = true;
    expect(failure(await signOff())).toEqual({ code: 'file.storage-unavailable' });
    files.unavailable = false;
    const added = ok(await signOff());
    const readFile = (fileId: unknown) =>
      new ReadLegalSignOffFile(gate, deps).execute(admin(), { id: fileId });
    expect(ok(await readFile(added.id)).bytes.toString('base64')).toBe(PDF);
    expect(failure(await readFile(id(0x999)))).toEqual({ code: 'languages.sign-off-not-found' });
    expect(failure(await readFile('x'))).toMatchObject({ code: 'validation.failed' });
  });

  it('takes one native sign-off per language, also after the first publish', async () => {
    languages.rows.set(market.marketId, [
      {
        id: id<'MarketLanguage'>(0x702),
        language: 'fa',
        state: 'turned-off',
        version: 3,
        firstPublishedAt: T0,
        addedAt: T0,
        updatedAt: T0,
      },
    ]);
    const done = async () => ok(await view()).checks.find(({ id }) => id === 'native-review')?.done;
    // A publish without a native review never counts as one.
    expect(await done()).toBe(false);
    ok(await signNative());
    expect(await done()).toBe(true);
    expect(failure(await signNative(admin()))).toEqual({ code: 'languages.native-review-done' });
  });

  it('refuses the native sign-off of who published the language, also before it was added again', async () => {
    const published = (changedBy: Id<'Account'>, surface: 'site' | 'admin-panel') => ({
      id: id<'MarketLanguageChange'>(0x801),
      surface,
      languageId: id<'MarketLanguage'>(0x7ff),
      language: 'fa',
      version: 2,
      fromState: 'draft' as const,
      toState: 'published' as const,
      reason: null,
      changedAt: T0,
      changedBy,
    });
    languages.historyRows.set(market.marketId, [published(REVIEWER, 'site')]);
    expect(failure(await signNative())).toEqual({ code: 'languages.publisher-cannot-sign' });
    expect(signOffs.native.size).toBe(0);
    // Another admin's publish, or one of a panel, is no reason.
    languages.historyRows.set(market.marketId, [
      published(ADMIN, 'site'),
      published(REVIEWER, 'admin-panel'),
    ]);
    ok(await signNative());
  });

  it('fails closed on the fixed lists when an owner is missing or a count fails', async () => {
    lists = fullLists().filter((count) => count.list !== 'certificates');
    expect(ok(await view()).checks[2]).toEqual({
      id: 'fixed-lists',
      done: false,
      required: true,
      progress: null,
    });
    lists = null;
    expect(ok(await view()).fixedLists).toBeNull();
    lists = fullLists().map((count) =>
      count.list === 'tags' ? { ...count, translated: 1 } : count,
    );
    expect(ok(await view()).checks[2]).toEqual({
      id: 'fixed-lists',
      done: false,
      required: true,
      progress: { done: 13, total: 15 },
    });
  });

  it('counts the buyers a Turn off affects, unknown when the count fails', async () => {
    const impact = (language: unknown) =>
      new ViewTurnOffImpact(gate, deps).execute(admin(), { language });
    expect(ok(await impact('fa'))).toEqual({ language: 'fa', buyers: 12 });
    buyers = null;
    expect(ok(await impact('fa'))).toEqual({ language: 'fa', buyers: null });
    expect(failure(await impact('ar'))).toEqual({ code: 'languages.not-found' });
    expect(failure(await impact('xx'))).toMatchObject({ code: 'validation.failed' });
  });

  it('refuses an unknown or default language, a language not added, and acting-as writes', async () => {
    expect(failure(await view('xx'))).toMatchObject({ code: 'validation.failed' });
    const defaultLanguage = markets.get(market.marketId).defaultLocale;
    expect(failure(await view(defaultLanguage))).toMatchObject({ code: 'validation.failed' });
    expect(failure(await view('ar'))).toEqual({ code: 'languages.not-found' });
    expect(await new StorePublishGate(deps).check(admin(), 'ar')).toEqual({
      ready: false,
      checksLeft: 1,
    });
    expect(failure(await signNative(actingAs(admin(REVIEWER))))).toEqual({
      code: 'access.denied',
    });
    expect(failure(await signOff({}, actingAs(admin())))).toEqual({
      code: 'access.denied',
    });
  });
});

describe('fixed lists registry', () => {
  const market = testMarketContext('AU', 'default');

  it('answers null until every list has an owner, and when an owner fails', async () => {
    const registry = new FixedListsRegistry();
    expect(await registry.count(market, 'fa')).toBeNull();
    registry.bind({
      lists: ['categories', 'attributes', 'attribute-values', 'tags'],
      count: () =>
        Promise.resolve([
          { list: 'categories', total: 2, translated: 1 },
          { list: 'attributes', total: 1, translated: 1 },
          { list: 'attribute-values', total: 0, translated: 0 },
          { list: 'tags', total: 1, translated: 0 },
        ]),
      names: (_market, language, original) =>
        Promise.resolve([
          {
            list: 'tags',
            ref: 'tag:eid',
            flagKey: 'tag:1',
            name: `Eid-${language}`,
            original: `Eid-${original}`,
          },
        ]),
    });
    expect(await registry.names(market, 'fa', 'en')).toBeNull();
    expect(await registry.count(market, 'fa')).toBeNull();
    let fail = false;
    registry.bind({
      lists: ['certificates'],
      count: () =>
        fail
          ? Promise.reject(new Error('down'))
          : Promise.resolve([{ list: 'certificates', total: 4, translated: 4 }]),
      names: () => (fail ? Promise.reject(new Error('down')) : Promise.resolve([])),
    });
    expect(await registry.count(market, 'fa')).toHaveLength(5);
    expect(await registry.names(market, 'fa', 'en')).toEqual([
      { list: 'tags', ref: 'tag:eid', flagKey: 'tag:1', name: 'Eid-fa', original: 'Eid-en' },
    ]);
    fail = true;
    expect(await registry.count(market, 'fa')).toBeNull();
    expect(await registry.names(market, 'fa', 'en')).toBeNull();
  });
});

describe('buyer language count registry', () => {
  const market = testMarketContext('ZZ', 'default');

  it('answers null until identity is bound, and when its count fails', async () => {
    const registry = new BuyerLanguageCountRegistryImpl();
    expect(await registry.count(market, 'fa')).toBeNull();
    let fail = false;
    registry.bind({
      count: (_market, language) =>
        fail ? Promise.reject(new Error('down')) : Promise.resolve(language === 'fa' ? 3 : 0),
    });
    expect(await registry.count(market, 'fa')).toBe(3);
    fail = true;
    expect(await registry.count(market, 'fa')).toBeNull();
  });
});
