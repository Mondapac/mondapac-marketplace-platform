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
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { FIXED_LISTS } from '../../../platform/languages/fixed-list-coverage';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { createXlsxParser } from '../../../platform/xlsx-import/xlsx-import-parser';
import { LANGUAGES_AUDIT_ACTIONS } from '../domain/audit';
import type { FixedListCount } from '../domain/publish-gate';
import { ConfigMarketDefaultLanguage } from '../infrastructure/config-market-default-language';
import { ExceljsTranslationWorkbook } from '../infrastructure/exceljs-translation-workbook';
import { FixedListsRegistry } from '../infrastructure/fixed-lists-registry';
import { StorePublishGate, type GateDependencies } from './gate-flow';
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
// build phase 10): the six checks, the lawyer's sign-off of each legal page (refused until the
// page is ready, voided when its English changes) and the native reviewer's one-time sign-off.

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
  legal: {
    terms: { body: 'Our terms of service' },
    privacy: { body: 'How we keep your data' },
    cookies: { body: 'The cookies we use' },
  },
};
const MAIL = new Map([['notifications.order.subject', 'Your order']]);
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
  const signOff = (input: Record<string, unknown>, context = admin()) =>
    new AddLegalSignOff(gate, deps).execute(context, {
      language: 'fa',
      lawyerName: 'Sara Ahmadi',
      signedOn: '2026-12-01',
      file: PDF,
      ...input,
    });
  const signNative = (context = admin(REVIEWER)) =>
    new SignNativeReview(gate, deps).execute(context, { language: 'fa' });
  const translateAll = async () => {
    ok(await save('header.search', 'جستجو'));
    ok(await save('legal.terms.body', 'شرایط ما'));
    ok(await save('legal.privacy.body', 'حریم خصوصی'));
    ok(await save('legal.cookies.body', 'کوکی‌ها'));
    ok(await save('notifications.order.subject', 'سفارش شما'));
  };
  const reviewLegal = async () => {
    // Legal texts are sensitive: a second person approves them.
    for (const [key, row] of (await translations.ofLanguage(market, 'fa')).map(
      (r) => [r.key, r] as const,
    )) {
      if (row.status !== 'needs-approval') continue;
      const approved = await translations.update(
        market,
        {
          id: row.id,
          expectedVersion: row.version,
          text: row.text,
          status: 'reviewed',
          englishFingerprint: row.englishFingerprint,
          sensitive: row.sensitive,
          authorAccountId: row.authorAccountId,
          ai: row.ai,
          approvedByAccountId: REVIEWER,
          at: T0,
        },
        {
          id: id<'TranslationRevision'>(0x900 + key.length),
          translationId: row.id,
          ai: null,
          language: 'fa',
          key,
          version: row.version + 1,
          action: 'approve',
          text: row.text,
          status: 'reviewed',
          englishFingerprint: row.englishFingerprint,
          changedAt: T0,
          changedBy: REVIEWER,
        },
      );
      if (!approved) throw new Error('approve');
    }
  };

  beforeEach(async () => {
    clock = new FixedClock(T0);
    manifest = manifestOf(100, SITE);
    translations = new InMemoryTranslations();
    languages = new InMemoryMarketLanguages();
    signOffs = new InMemorySignOffs();
    files = new InMemorySignOffFiles();
    lists = fullLists();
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
      },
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
    const gateView = ok(await view());
    expect(gateView).toMatchObject({ language: 'fa', state: 'draft', ready: false });
    expect(gateView.checks).toEqual([
      { id: 'site-text', done: false, progress: { done: 0, total: 4 } },
      { id: 'buyer-emails', done: false, progress: { done: 0, total: 1 } },
      { id: 'fixed-lists', done: true, progress: { done: 15, total: 15 } },
      { id: 'claim-words', done: true, progress: null },
      { id: 'legal-pages', done: false, progress: { done: 0, total: 3 } },
      { id: 'native-review', done: false, progress: null },
    ]);
    expect(gateView.checksLeft).toBe(4);
    expect(gateView.legalPages.map((p) => p.status)).toEqual([
      'not-signed',
      'not-signed',
      'not-signed',
    ]);
  });

  it('turns green once every text is Reviewed, each legal page signed and a native reviewer signed', async () => {
    await translateAll();
    expect(failure(await signOff({ page: 'terms' }))).toEqual({
      code: 'languages.legal-translation-incomplete',
    });
    await reviewLegal();
    for (const page of ['terms', 'privacy', 'cookies']) ok(await signOff({ page }));
    expect(ok(await signNative())).toEqual({ signedAt: T0 });
    const gateView = ok(await view());
    expect(gateView).toMatchObject({ ready: true, checksLeft: 0 });
    expect(gateView.legalPages[0]).toMatchObject({
      page: 'terms',
      status: 'signed',
      signOff: { lawyerName: 'Sara Ahmadi', fileSize: Buffer.from(PDF, 'base64').length },
    });
    expect(gateView.nativeReview).toEqual({ signedAt: T0, byYou: false });
    expect(ok(await view('fa', admin(REVIEWER))).nativeReview?.byYou).toBe(true);
    expect(await new StorePublishGate(deps).check(admin(), 'fa')).toEqual({
      ready: true,
      checksLeft: 0,
      nativeReviewer: REVIEWER,
    });
    expect(audit.rows.map((row) => row.action)).toEqual(
      expect.arrayContaining(['languages.legal-sign-off.added', 'languages.native-review.signed']),
    );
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

  it('voids a legal sign-off when the English of its page changes', async () => {
    await translateAll();
    await reviewLegal();
    ok(await signOff({ page: 'terms' }));
    manifest = manifestOf(200, {
      ...SITE,
      legal: { ...SITE.legal, terms: { body: 'Our new terms of service' } },
    });
    ok(await sync());
    const gateView = ok(await view());
    expect(gateView.legalPages[0]).toMatchObject({ page: 'terms', status: 'english-changed' });
    expect(gateView.legalPages[0]?.signOff).not.toBeNull();
  });

  it('voids a legal sign-off when a text of its page is edited after it', async () => {
    await translateAll();
    await reviewLegal();
    ok(await signOff({ page: 'privacy' }));
    expect(ok(await view()).legalPages[1]).toMatchObject({ page: 'privacy', status: 'signed' });
    const row = (await translations.ofLanguage(market, 'fa')).find(
      (r) => r.key === 'legal.privacy.body',
    );
    ok(await save('legal.privacy.body', 'حریم خصوصی شما', row?.version));
    // Waiting for approval: not signed.
    expect(ok(await view()).legalPages[1]).toMatchObject({ status: 'translation-changed' });
    await reviewLegal();
    // Reviewed again, but not the text the lawyer read.
    const gateView = ok(await view());
    expect(gateView.legalPages[1]).toMatchObject({ status: 'translation-changed' });
    expect(gateView.legalPages[1]?.signOff).not.toBeNull();
    ok(await signOff({ page: 'privacy' }));
    expect(ok(await view()).legalPages[1]).toMatchObject({ status: 'signed' });
  });

  it('refuses a sign-off of a page with no English, and checks every field', async () => {
    manifest = manifestOf(200, { header: SITE.header });
    ok(await sync());
    expect(failure(await signOff({ page: 'terms' }))).toEqual({
      code: 'languages.legal-english-missing',
    });
    expect(ok(await view()).legalPages.map((p) => p.status)).toEqual([
      'english-missing',
      'english-missing',
      'english-missing',
    ]);
    expect(
      failure(
        await signOff({
          page: 'about',
          lawyerName: ' ',
          signedOn: '2027-01-01',
          file: 'not base64!',
        }),
      ),
    ).toEqual({
      code: 'validation.failed',
      fields: [
        { path: 'page', code: 'value' },
        { path: 'lawyerName', code: 'value' },
        { path: 'signedOn', code: 'value' },
        { path: 'file', code: 'value' },
      ],
    });
    expect(failure(await signOff({ page: 'terms', signedOn: '2026-02-30' }))).toMatchObject({
      code: 'validation.failed',
    });
    expect(failure(await signOff({ page: 'terms', lawyerName: 'Sara‮Ahmadi' }))).toMatchObject({
      code: 'validation.failed',
    });
  });

  it('stores only a PDF and serves it back to a viewer', async () => {
    await translateAll();
    await reviewLegal();
    const notPdf = Buffer.from('<html>').toString('base64');
    expect(failure(await signOff({ page: 'terms', file: notPdf }))).toEqual({
      code: 'file.unsupported-type',
    });
    files.unavailable = true;
    expect(failure(await signOff({ page: 'terms' }))).toEqual({
      code: 'file.storage-unavailable',
    });
    files.unavailable = false;
    const added = ok(await signOff({ page: 'terms' }));
    const file = ok(
      await new ReadLegalSignOffFile(gate, deps).execute(admin(), {
        language: 'fa',
        id: added.id,
      }),
    );
    expect(file).toMatchObject({ page: 'terms', language: 'fa' });
    expect(file.bytes.toString('base64')).toBe(PDF);
    expect(
      failure(
        await new ReadLegalSignOffFile(gate, deps).execute(admin(), {
          language: 'ar',
          id: added.id,
        }),
      ),
    ).toEqual({ code: 'languages.sign-off-not-found' });
  });

  it('takes one native sign-off per language, only before the first publish', async () => {
    ok(await signNative());
    expect(failure(await signNative(admin()))).toEqual({ code: 'languages.native-review-done' });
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
    expect(failure(await signNative())).toEqual({ code: 'languages.native-review-done' });
    // Published once: the native check is done without a new sign-off.
    expect(ok(await view()).checks.find((c) => c.id === 'native-review')?.done).toBe(true);
  });

  it('fails closed on the fixed lists when an owner is missing or a count fails', async () => {
    lists = fullLists().filter((count) => count.list !== 'certificates');
    expect(ok(await view()).checks[2]).toEqual({
      id: 'fixed-lists',
      done: false,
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
    expect(failure(await signOff({ page: 'terms' }, actingAs(admin())))).toEqual({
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
    });
    expect(await registry.count(market, 'fa')).toBeNull();
    let fail = false;
    registry.bind({
      lists: ['certificates'],
      count: () =>
        fail
          ? Promise.reject(new Error('down'))
          : Promise.resolve([{ list: 'certificates', total: 4, translated: 4 }]),
    });
    expect(await registry.count(market, 'fa')).toHaveLength(5);
    fail = true;
    expect(await registry.count(market, 'fa')).toBeNull();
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
