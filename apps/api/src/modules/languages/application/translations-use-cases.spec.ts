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
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { FakeStepUp } from '../../../../test/support/step-up-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { createXlsxParser } from '../../../platform/xlsx-import/xlsx-import-parser';
import { ExceljsTranslationWorkbook } from '../infrastructure/exceljs-translation-workbook';
import { CATALOGUE_KINDS } from '../domain/translation';
import { LANGUAGES_AUDIT_ACTIONS } from '../domain/audit';
import { ConfigMarketDefaultLanguage } from '../infrastructure/config-market-default-language';
import { PublicCatalogueController } from '../presentation/catalogue.controller';
import { InMemoryMarketLanguages } from './testing/in-memory-market-languages';
import { InMemoryTranslations } from './testing/in-memory-translations';
import { fullTranslatorAccess } from './testing/in-memory-translator-scopes';
import type { TranslationsDependencies } from './translations-dependencies';
import { ApproveTranslation } from './use-cases/approve-translation.use-case';
import { ListTranslations } from './use-cases/list-translations.use-case';
import { ListTranslationsToApprove } from './use-cases/list-translations-to-approve.use-case';
import { ReadCatalogueVersion } from './use-cases/read-catalogue-version.use-case';
import { ReadTranslationCatalogue } from './use-cases/read-translation-catalogue.use-case';
import { SaveTranslation } from './use-cases/save-translation.use-case';
import { ReadPageTexts } from './use-cases/read-page-texts.use-case';
import { ReadReviewedPageKeys } from './use-cases/read-reviewed-page-keys.use-case';
import { SyncPageTexts } from './use-cases/sync-page-texts.use-case';
import { JUDGE_PAGE_TEXTS, TAKE_BACK_TEXTS } from './claim-rejudge-flow';
import { TransactionConflictError } from '../../../platform/unit-of-work/errors';
import type { KeyMove } from './ports/translation-manifest-source';
import type { TranslationRecord } from './ports/translation.repository';
import { SyncTranslationKeys } from './use-cases/sync-translation-keys.use-case';
import { ViewTranslationCoverage } from './use-cases/view-translation-coverage.use-case';

// The translation store in memory on both Market fixtures (ADR-0057 decisions 8 and 9; language
// module build phase 5): the release step (newer release only, nothing deleted), a save and the
// status the checks give it, the second approval of a sensitive text, the lists and the coverage,
// and the versioned catalogue of a Published language.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-06T02:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);
const OTHER = id<'Account'>(0xae);

class RecordingAudit implements AuditWriter {
  readonly rows: AuditEntry[] = [];
  record(context: CallContext, entry: AuditEntry): Promise<void> {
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
  panels: { readonly admin: unknown; readonly seller: unknown } = NO_PANELS,
): Manifest => buildManifest({ site, identityMail: {}, notifications: new Map(), panels, release });

const SITE = {
  header: {
    cart: '{count, plural, =0 {Cart, empty} one {Cart, # item} other {Cart, # items}}',
    search: 'Search',
  },
  assistant: { 'quick-halal': 'Show halal meat' },
  labels: { halal: 'Halal meat' },
  footer: { copyright: 'Copyright {year} <b>Mondapac</b>' },
};

describe.each([['AU'], ['ZZ']] as const)('translation store of market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const defaultLanguage = markets.get(market.marketId).defaultLocale;
  const admin = (account: Id<'Account'> = ADMIN, population: 'admin' | 'customer' = 'admin') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: account,
        sessionId: id<'Session'>(0x61),
        sellerId: null,
      }),
      `tr-${account.slice(-2)}-abcdefgh`,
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

  const addLanguage = (language: string, state: 'draft' | 'published' = 'published') => {
    languages.rows.set(market.marketId, [
      ...(languages.rows.get(market.marketId) ?? []),
      {
        id: id<'MarketLanguage'>(0x700 + language.charCodeAt(0)),
        language,
        state,
        version: 1,
        firstPublishedAt: state === 'published' ? T0 : null,
        addedAt: T0,
        updatedAt: T0,
      },
    ]);
  };
  const sync = () => new SyncTranslationKeys(gate, deps).execute(system(), {});
  const save = (input: Record<string, unknown>, context = admin()) =>
    new SaveTranslation(gate, deps).execute(context, input);
  const approve = (input: Record<string, unknown>, context = admin(OTHER)) =>
    new ApproveTranslation(gate, deps).execute(context, input);
  const list = (input: Record<string, unknown>, context = admin()) =>
    new ListTranslations(gate, deps).execute(context, input);
  const catalogue = (language: string) =>
    new ReadTranslationCatalogue(gate, deps).execute(anonymous(), { language });
  const version = (language: string) =>
    new ReadCatalogueVersion(gate, deps).execute(anonymous(), { language });
  const ok = <T, E>(result: { ok: true; value: T } | { ok: false; error: E }): T => {
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const failure = <T, E>(result: { ok: true; value: T } | { ok: false; error: E }): E => {
    if (result.ok) throw new Error('expected a refusal');
    return result.error;
  };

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
      translators: fullTranslatorAccess,
      stepUp: new FakeStepUp(),
    };
    addLanguage('fa');
    ok(await sync());
  });

  /** A text that went live before the claim words found the claim in it. */
  const storeLive = (language: string, key: string, text: string, extra = {}) => {
    const rows = store.rows.get(market.marketId) ?? new Map<string, TranslationRecord>();
    store.rows.set(market.marketId, rows);
    rows.set(`${language}\u0000${key}`, {
      id: id<'Translation'>(0x500 + rows.size),
      language,
      key,
      text,
      status: 'reviewed',
      englishFingerprint: manifest.keys.find((entry) => entry.key === key)?.fingerprint ?? '',
      sensitive: false,
      needsHumanReview: false,
      version: 1,
      authorAccountId: ADMIN,
      ai: null,
      approvedByAccountId: null,
      createdAt: T0,
      updatedAt: T0,
      ...extra,
    });
  };

  describe('key sync (the release step)', () => {
    it('adds every key of the manifest and records the release', async () => {
      expect((await store.keys(market)).map((k) => k.key)).toEqual([
        'assistant.quick-halal',
        'footer.copyright',
        'header.cart',
        'header.search',
        'labels.halal',
      ]);
      expect(await store.recordedRelease(market)).toEqual({ release: 100, hash: manifest.hash });
    });

    it('does nothing for the same or an older release, and takes the lock', async () => {
      const before = store.locks;
      expect(ok(await sync())).toMatchObject({ outcome: 'up-to-date' });
      manifest = manifestOf(50, { header: { search: 'Look up' } });
      expect(ok(await sync())).toMatchObject({ outcome: 'up-to-date' });
      // Every run takes it for the keys and for the judging of the stored texts.
      expect(store.locks).toBe(before + 5);
      expect((await store.keys(market)).find((k) => k.key === 'header.search')?.english).toBe(
        'Search',
      );
    });

    it('marks a translation Changed when its English changes, and keeps it', async () => {
      ok(await save({ language: 'fa', key: 'header.search', text: 'جستجو', expectedVersion: 0 }));
      manifest = manifestOf(101, {
        ...SITE,
        header: { ...SITE.header, search: 'Search products' },
      });
      expect(ok(await sync())).toMatchObject({ outcome: 'synced', changed: 1 });
      const row = await store.find(market, 'fa', 'header.search');
      expect(row).toMatchObject({ status: 'changed', text: 'جستجو' });
      // The catalogue no longer shows it, so buyers see the English of the code.
      expect(ok(await catalogue('fa'))?.messages).toEqual({});
    });

    it('makes a removed key Obsolete with its translations, and revives it as Changed', async () => {
      ok(await save({ language: 'fa', key: 'header.search', text: 'جستجو', expectedVersion: 0 }));
      manifest = manifestOf(101, { ...SITE, header: { cart: SITE.header.cart } });
      expect(ok(await sync())).toMatchObject({ obsolete: 1 });
      expect((await store.findKey(market, 'header.search'))?.state).toBe('obsolete');
      expect((await store.find(market, 'fa', 'header.search'))?.status).toBe('obsolete');
      manifest = manifestOf(102, SITE);
      expect(ok(await sync())).toMatchObject({ revived: 1 });
      expect((await store.findKey(market, 'header.search'))?.state).toBe('active');
      expect(await store.find(market, 'fa', 'header.search')).toMatchObject({
        status: 'changed',
        text: 'جستجو',
      });
    });

    it('is a job of the system alone', async () => {
      const refused = await new SyncTranslationKeys(gate, deps).execute(admin(), {});
      expect(failure(refused)).toEqual({ code: 'access.denied' });
    });
  });

  describe('a text cut into several (carried over once, email texts plan PR 0.1)', () => {
    const OLD = 'Shipped\n\nYour halal order is on its way.';
    const move: KeyMove = {
      from: 'mail.body',
      fingerprint: fingerprintOf(OLD),
      into: ['mail.heading', 'mail.opening', 'mail.note'],
      split: (text) => {
        const own = text.split('\n\n');
        return own.length === 2
          ? new Map([
              ['mail.heading', own[0]!],
              ['mail.opening', own[1]!],
            ])
          : null;
      },
    };
    const PARTS = { heading: 'Shipped', opening: 'Your halal order is on its way.', note: 'Bye' };
    const cut = (release = 102) => {
      manifest = manifestOf(release, { ...SITE, mail: PARTS });
      deps = { ...deps, manifest: { current: () => manifest, moves: () => [move] } };
    };
    const BODY = 'ارسال شد\n\nسفارش حلال شما در راه است.';
    const translate = (text = BODY) =>
      save({ language: 'fa', key: 'mail.body', text, expectedVersion: 0 });
    const piece = (name: string) => store.find(market, 'fa', `mail.${name}`);
    const revisionsOf = (key: string) =>
      store.revisions
        .filter((revision) => revision.key === key)
        .map(({ action, status, changedBy, ai }) => ({ action, status, changedBy, ai }));

    beforeEach(async () => {
      manifest = manifestOf(101, { ...SITE, mail: { body: OLD } });
      ok(await sync());
    });

    it('keeps the status, the author and the approver of every piece', async () => {
      ok(await translate());
      ok(await approve({ language: 'fa', key: 'mail.body', expectedVersion: 1 }));
      const old = (await store.find(market, 'fa', 'mail.body'))!;
      clock.advance(Temporal.Duration.from({ hours: 5 }));
      cut();
      expect(ok(await sync())).toMatchObject({ outcome: 'synced', obsolete: 1, carried: 2 });
      for (const [name, text] of [
        ['heading', 'ارسال شد'],
        ['opening', 'سفارش حلال شما در راه است.'],
      ] as const) {
        expect(await piece(name)).toMatchObject({
          text,
          status: 'reviewed',
          version: 2,
          authorAccountId: ADMIN,
          approvedByAccountId: OTHER,
          englishFingerprint: fingerprintOf(PARTS[name]),
          updatedAt: old.updatedAt,
        });
        expect(revisionsOf(`mail.${name}`)).toEqual([
          { action: 'save', status: 'needs-approval', changedBy: ADMIN, ai: null },
          { action: 'approve', status: 'reviewed', changedBy: OTHER, ai: null },
        ]);
      }
      // The system says what it copied and from where; never the text or the key.
      const copied = audit.rows.filter((r) => r.action === 'languages.translation.carried-over');
      expect(copied.map(({ after }) => after)).toEqual(
        Array.from({ length: 2 }, () => ({
          from: old.id,
          language: 'fa',
          status: 'reviewed',
          author: 'person',
        })),
      );
      expect(await piece('note')).toBeNull();
      expect((await store.find(market, 'fa', 'mail.body'))?.status).toBe('obsolete');
    });

    it('keeps a text that waits waiting', async () => {
      ok(await translate());
      cut();
      ok(await sync());
      expect((await piece('opening'))?.status).toBe('needs-approval');
      expect((await piece('heading'))?.status).toBe('needs-approval');
    });

    it("keeps an AI text an AI draft with the model's mark, also when a person approved it", async () => {
      const ai = { model: 'm', run: 'r', doubts: [], note: null };
      storeLive('fa', 'mail.body', BODY, { authorAccountId: null, ai, status: 'draft' });
      storeLive('ar', 'mail.body', 'تم الشحن\n\nطلبك الحلال في الطريق.', {
        authorAccountId: null,
        ai,
        approvedByAccountId: OTHER,
      });
      cut();
      ok(await sync());
      expect(await piece('opening')).toMatchObject({ status: 'draft', ai, authorAccountId: null });
      expect(await store.find(market, 'ar', 'mail.opening')).toMatchObject({
        status: 'reviewed',
        ai,
        authorAccountId: null,
        approvedByAccountId: OTHER,
      });
      expect(revisionsOf('mail.opening')).toEqual([
        { action: 'save', status: 'draft', changedBy: null, ai },
        { action: 'save', status: 'draft', changedBy: null, ai },
        { action: 'approve', status: 'reviewed', changedBy: OTHER, ai: null },
      ]);
    });

    it('flags an AI text that it carries to a key which a specialist reads', async () => {
      const ai = { model: 'm', run: 'r', doubts: [], note: null };
      storeLive('fa', 'mail.body', BODY, { authorAccountId: null, ai, approvedByAccountId: OTHER });
      const food: KeyMove = { ...move, into: ['product.food.short', 'mail.note'] };
      manifest = manifestOf(102, {
        ...SITE,
        product: { food: { short: 'Contains' } },
        mail: { note: 'Bye' },
      });
      const split = () =>
        new Map([
          ['product.food.short', 'دارای'],
          ['mail.note', 'بدرود'],
        ]);
      deps = { ...deps, manifest: { current: () => manifest, moves: () => [{ ...food, split }] } };
      expect(ok(await sync())).toMatchObject({ obsolete: 1, carried: 2 });
      // Carried with its approval: the second write keeps the flag of the first.
      expect(await store.find(market, 'fa', 'product.food.short')).toMatchObject({
        status: 'reviewed',
        needsHumanReview: true,
      });
      expect(await piece('note')).toMatchObject({ needsHumanReview: false });
    });

    it('raises nothing: a live piece that would now need an approval stays Missing', async () => {
      // Live without an approver, as a text saved before its words counted as a claim.
      storeLive('fa', 'mail.body', BODY);
      cut();
      expect(ok(await sync())).toMatchObject({ carried: 1 });
      expect(await piece('heading')).toMatchObject({ status: 'reviewed', version: 1 });
      expect(await piece('opening')).toBeNull();
    });

    it('keeps a Changed text Changed, with the English it was written for', async () => {
      storeLive('fa', 'mail.body', BODY, {
        status: 'changed',
        englishFingerprint: 'aaaaaaaaaaaa',
        approvedByAccountId: OTHER,
      });
      cut();
      ok(await sync());
      expect(await piece('opening')).toMatchObject({
        status: 'changed',
        englishFingerprint: 'aaaaaaaaaaaa',
        approvedByAccountId: OTHER,
      });
    });

    it('carries no live text that was written for other English', async () => {
      storeLive('fa', 'mail.body', BODY, { englishFingerprint: 'aaaaaaaaaaaa' });
      cut();
      expect(ok(await sync())).toMatchObject({ carried: 0 });
    });

    it('goes on with the texts that are left when a run stops halfway', async () => {
      const second: KeyMove = {
        from: 'note.body',
        fingerprint: fingerprintOf('One.'),
        into: ['note.one'],
        split: (text) => new Map([['note.one', text]]),
      };
      manifest = manifestOf(102, { ...SITE, mail: { body: OLD }, note: { body: 'One.' } });
      ok(await sync());
      ok(await translate());
      ok(await save({ language: 'fa', key: 'note.body', text: 'یک.', expectedVersion: 0 }));
      manifest = manifestOf(103, { ...SITE, mail: PARTS, note: { one: 'One.' } });
      deps = { ...deps, manifest: { current: () => manifest, moves: () => [move, second] } };
      const runner = deps.unitOfWork;
      // The process stops right after the unit that moved the mail.
      deps = {
        ...deps,
        unitOfWork: {
          run: async (target: never, work: never) => {
            if ((await piece('heading')) !== null) throw new Error('stopped');
            return runner.run(target, work);
          },
        } as never,
      };
      await expect(sync()).rejects.toThrow('stopped');
      expect(await piece('heading')).not.toBeNull();
      expect(await store.find(market, 'fa', 'note.one')).toBeNull();
      deps = { ...deps, unitOfWork: runner };
      expect(ok(await sync())).toMatchObject({ outcome: 'synced', carried: 1 });
      expect((await store.find(market, 'fa', 'note.one'))?.text).toBe('یک.');
      expect((await piece('heading'))?.version).toBe(1);
    });

    it('leaves every part Missing when the paragraphs are not one to one', async () => {
      ok(await translate('ارسال شد. سفارش حلال شما در راه است.'));
      cut();
      expect(ok(await sync())).toMatchObject({ obsolete: 1, carried: 0 });
      expect(await piece('heading')).toBeNull();
      expect(await piece('opening')).toBeNull();
    });

    it('carries nothing from other English than the one that was cut', async () => {
      ok(await translate());
      manifest = manifestOf(102, { ...SITE, mail: { body: 'Sent\n\nYour halal order left.' } });
      ok(await sync());
      cut(103);
      expect(ok(await sync())).toMatchObject({ carried: 0 });
      expect(await piece('heading')).toBeNull();
    });

    it('does it once: a later release and a repeated run change nothing', async () => {
      ok(await translate());
      cut();
      ok(await sync());
      ok(
        await save({ language: 'fa', key: 'mail.heading', text: 'فرستاده شد', expectedVersion: 1 }),
      );
      expect(ok(await sync())).toMatchObject({ outcome: 'up-to-date' });
      cut(103);
      expect(ok(await sync())).toMatchObject({ outcome: 'synced', carried: 0 });
      expect((await piece('heading'))?.text).toBe('فرستاده شد');
    });
  });

  describe('claim words of the stored texts (judged again after every key sync)', () => {
    const judgedRelease = async () => (await store.syncState(market)).claimsJudged;

    it('takes a claim back from buyers, with a history row and an audit row', async () => {
      storeLive('fa', 'header.search', 'جستجوی حلال');
      storeLive('fa', 'assistant.quick-halal', 'گوشت حلال');
      storeLive('fa', 'footer.copyright', 'حق نشر');
      ok(await sync());
      expect(await store.find(market, 'fa', 'header.search')).toMatchObject({
        status: 'needs-approval',
        sensitive: true,
        version: 2,
        authorAccountId: ADMIN,
      });
      expect(ok(await catalogue('fa'))?.messages).toEqual({ 'footer.copyright': 'حق نشر' });
      expect(ok(await version('fa'))?.version).toBe(1);
      expect(
        store.revisions.map(({ key, action, changedBy, version: at }) => [
          key,
          action,
          changedBy,
          at,
        ]),
      ).toEqual([
        ['assistant.quick-halal', 'rejudge', null, 2],
        ['header.search', 'rejudge', null, 2],
      ]);
      expect(audit.rows).toHaveLength(2);
      expect(audit.rows[0]).toMatchObject({
        action: 'languages.translation.taken-back',
        before: { status: 'reviewed' },
        after: { language: 'fa', status: 'needs-approval', version: 2, author: 'person' },
      });
      // The claim of the English needs its second person; the one it does not make, other words.
      ok(await approve({ language: 'fa', key: 'assistant.quick-halal', expectedVersion: 2 }));
      expect(
        failure(await approve({ language: 'fa', key: 'header.search', expectedVersion: 2 })),
      ).toMatchObject({ code: 'translations.rejected' });
      // The next run finds nothing more.
      ok(await sync());
      expect(store.revisions.filter((row) => row.action === 'rejudge')).toHaveLength(2);
    });

    it('makes an approved AI text a draft again, which waits for its reader', async () => {
      storeLive('fa', 'header.search', 'جستجوی حلال', {
        authorAccountId: null,
        ai: { model: 'm', run: 'r', doubts: [], note: null },
        approvedByAccountId: OTHER,
      });
      ok(await sync());
      expect(await store.find(market, 'fa', 'header.search')).toMatchObject({
        status: 'draft',
        approvedByAccountId: null,
        ai: { model: 'm', doubts: ['new-claim'] },
      });
    });

    it('judges the covered languages, also one that is not added now, and no other', async () => {
      storeLive('ar', 'header.search', 'بحث حلال');
      storeLive('ru', 'header.search', 'халяль');
      ok(await sync());
      expect((await store.find(market, 'ar', 'header.search'))?.status).toBe('needs-approval');
      expect((await store.find(market, 'ru', 'header.search'))?.status).toBe('reviewed');
    });

    it('reads a language in pages and takes texts back in several units', async () => {
      const bulk = Object.fromEntries(
        Array.from({ length: JUDGE_PAGE_TEXTS + 1 }, (_, n) => [`t${n}`, `Text ${n}`]),
      );
      manifest = manifestOf(101, { ...SITE, bulk });
      for (const key of Object.keys(bulk)) {
        const claims = Number(key.slice(1)) % 2 === 0;
        storeLive('fa', `bulk.${key}`, claims ? 'حلال' : 'متن');
      }
      ok(await sync());
      const rows = await store.ofLanguage(market, 'fa');
      const waiting = rows.filter((row) => row.status === 'needs-approval');
      expect(waiting).toHaveLength(Math.floor(JUDGE_PAGE_TEXTS / 2) + 1);
      expect(waiting.length).toBeGreaterThan(TAKE_BACK_TEXTS);
    });

    it('says for which release it is done, and not when a text could not be judged', async () => {
      expect(await judgedRelease()).toBe(100);
      manifest = manifestOf(101, SITE);
      storeLive('fa', 'header.search', 'جستجوی حلال');
      const update = store.update.bind(store);
      store.update = () => Promise.resolve(false);
      await expect(sync()).rejects.toThrow('a text moved under its key');
      expect(await judgedRelease()).toBe(100);
      store.update = update;
      ok(await sync());
      expect(await judgedRelease()).toBe(101);
      // A worker of an older release judges nothing.
      manifest = manifestOf(50, SITE);
      storeLive('fa', 'header.search', 'جستجوی حلال');
      ok(await sync());
      expect((await store.find(market, 'fa', 'header.search'))?.status).toBe('reviewed');
      expect(await judgedRelease()).toBe(101);
    });

    it('waits for a new run when a node of an older release saves or approves a text', async () => {
      manifest = manifestOf(101, SITE);
      ok(await sync());
      // The running release's own save changes nothing.
      ok(
        await save({
          language: 'fa',
          key: 'assistant.quick-halal',
          text: 'حلال',
          expectedVersion: 0,
        }),
      );
      expect(await judgedRelease()).toBe(101);
      manifest = manifestOf(100, SITE);
      ok(await approve({ language: 'fa', key: 'assistant.quick-halal', expectedVersion: 1 }));
      expect(await judgedRelease()).toBeNull();
      manifest = manifestOf(101, SITE);
      ok(await sync());
      expect(await judgedRelease()).toBe(101);
      manifest = manifestOf(100, SITE);
      ok(await save({ language: 'fa', key: 'header.search', text: 'جستجو', expectedVersion: 0 }));
      expect(await judgedRelease()).toBeNull();
    });

    it('judges once more when a node of an older release saves during the run', async () => {
      manifest = manifestOf(101, SITE);
      const record = store.recordClaimsJudged.bind(store);
      let tries = 0;
      store.recordClaimsJudged = async (...args) => {
        tries += 1;
        if (tries === 1) {
          // After the last page was read: the old lists let a claim through.
          storeLive('fa', 'header.search', 'جستجوی حلال');
          await store.noteOlderSave(market, 100);
        }
        return record(...args);
      };
      ok(await sync());
      expect(tries).toBe(2);
      expect((await store.find(market, 'fa', 'header.search'))?.status).toBe('needs-approval');
      expect(await judgedRelease()).toBe(101);
      // One that goes on saving keeps the gate closed.
      store.recordClaimsJudged = async (...args) => {
        await store.noteOlderSave(market, 100);
        return record(...args);
      };
      ok(await sync());
      expect(await judgedRelease()).toBeNull();
    });

    it('keeps the flag "Needs human review" on a text that it takes back, and sets it for a new claim', async () => {
      const ai = { model: 'm', run: 'r', doubts: [], note: null };
      const approved = { authorAccountId: null, ai, approvedByAccountId: OTHER };
      storeLive('fa', 'header.search', 'جستجوی حلال', approved);
      ok(await sync());
      expect(await store.find(market, 'fa', 'header.search')).toMatchObject({
        status: 'draft',
        needsHumanReview: true,
      });
    });

    it('leaves a flag that a person ended while the texts were judged', async () => {
      storeLive('fa', 'header.search', 'جستجوی حلال', { needsHumanReview: true });
      const hold = store.holdKey.bind(store);
      store.holdKey = async (...args) => {
        const row = (await store.find(market, 'fa', 'header.search'))!;
        await store.markHumanReviewed(market, row.id, row.version);
        return hold(...args);
      };
      ok(await sync());
      expect(await store.find(market, 'fa', 'header.search')).toMatchObject({
        status: 'needs-approval',
        needsHumanReview: false,
      });
    });

    it('notes nothing when a newer release starts between two batches', async () => {
      const bulk = Object.fromEntries(
        Array.from({ length: TAKE_BACK_TEXTS + 1 }, (_, n) => [`t${n}`, `Text ${n}`]),
      );
      manifest = manifestOf(101, { ...SITE, bulk });
      for (const key of Object.keys(bulk)) storeLive('fa', `bulk.${key}`, 'حلال');
      const update = store.update.bind(store);
      store.update = async (...args) => {
        await store.startSync(market, 102);
        return update(...args);
      };
      ok(await sync());
      expect(store.revisions).toHaveLength(TAKE_BACK_TEXTS);
      expect(await judgedRelease()).toBeNull();
    });

    it('tries a batch again after a lock timeout, and gives up in the end', async () => {
      storeLive('fa', 'header.search', 'جستجوی حلال');
      const hold = store.holdKey.bind(store);
      let failures = 2;
      store.holdKey = (...args) => {
        failures -= 1;
        return failures >= 0
          ? Promise.reject(new TransactionConflictError('55P03'))
          : hold(...args);
      };
      ok(await sync());
      expect((await store.find(market, 'fa', 'header.search'))?.status).toBe('needs-approval');
      storeLive('fa', 'header.search', 'جستجوی حلال');
      failures = 100;
      await expect(sync()).rejects.toThrow(TransactionConflictError);
    });

    it('leaves a text alone that somebody saved after the page was read', async () => {
      storeLive('fa', 'header.search', 'جستجوی حلال');
      const hold = store.holdKey.bind(store);
      store.holdKey = async (...args) => {
        store.holdKey = hold;
        ok(await save({ language: 'fa', key: 'header.search', text: 'جستجو', expectedVersion: 1 }));
        return hold(...args);
      };
      ok(await sync());
      expect(await store.find(market, 'fa', 'header.search')).toMatchObject({
        status: 'reviewed',
        text: 'جستجو',
        version: 2,
      });
    });
  });

  it('refuses a save judged against English that a sync has moved since', async () => {
    const find = store.find.bind(store);
    // Between the read of the key and the write, a newer release changes its English.
    store.find = async (...args) => {
      store.find = find;
      manifest = manifestOf(101, { ...SITE, header: { ...SITE.header, search: 'Search all' } });
      ok(await sync());
      return find(...args);
    };
    const saved = await save({
      language: 'fa',
      key: 'header.search',
      text: 'جستجو',
      expectedVersion: 0,
    });
    expect(failure(saved)).toEqual({ code: 'translations.conflict' });
    expect(await store.find(market, 'fa', 'header.search')).toBeNull();
  });

  describe('panel texts (the admin and the seller panel)', () => {
    const PANELS = {
      admin: { nav: { home: 'Home' }, tax: { save: 'Save rate' } },
      seller: { nav: { home: 'Home' }, help: { steps: ['Open', 'Close'] } },
    };
    const KEYS = [
      'admin-panel.nav.home',
      'admin-panel.tax.save',
      'seller-panel.help.steps.0',
      'seller-panel.help.steps.1',
      'seller-panel.nav.home',
    ];
    const SECRET = 'متن پنل';

    beforeEach(async () => {
      manifest = manifestOf(101, SITE, PANELS);
      expect(ok(await sync())).toMatchObject({ inserted: 5, changed: 0, obsolete: 0 });
      for (const key of KEYS) {
        ok(await save({ language: 'fa', key, text: SECRET, expectedVersion: 0 }));
      }
      ok(await approve({ language: 'fa', key: 'admin-panel.tax.save', expectedVersion: 1 }));
      ok(await save({ language: 'fa', key: 'header.search', text: 'جستجو', expectedVersion: 0 }));
    });

    it('never leave through the public catalogue, whatever their status', async () => {
      const found = ok(await list({ language: 'fa', search: SECRET }));
      expect(found.rows.map((row) => [row.key, row.status])).toEqual(
        KEYS.map((key) => [key, 'reviewed']),
      );
      expect(ok(await catalogue('fa'))?.messages).toEqual({ 'header.search': 'جستجو' });
      const controller = new PublicCatalogueController(
        new ReadTranslationCatalogue(gate, deps),
        new ReadCatalogueVersion(gate, deps),
        { execute: () => Promise.resolve({ ok: true, value: ['en', 'fa'] }) } as never,
      );
      const response = { setHeader: jest.fn(), status: jest.fn() };
      const body = await controller.catalogueOf(anonymous(), 'fa', undefined, response as never);
      expect(JSON.stringify(body)).not.toContain(SECRET);
      expect(JSON.stringify(body)).not.toMatch(/(?:admin|seller)-panel/u);
    });

    it('never leave through the staff preview or the page texts', async () => {
      expect([...(await store.previewTexts(market, 'fa', CATALOGUE_KINDS)).keys()]).toEqual([
        'header.search',
      ]);
      for (const prefix of ['admin-panel.', 'seller-panel.', 'admin-panel.nav.']) {
        const read = await new ReadPageTexts(gate, deps).execute(anonymous(), {
          language: 'fa',
          prefix,
        });
        expect(read.ok ? read.value : null).toBeNull();
        const written = await new SyncPageTexts(gate, deps).execute(system(), {
          prefix,
          texts: [{ key: `${prefix}x`, english: 'X' }],
        });
        expect(failure(written)).toMatchObject({ code: 'validation.failed' });
      }
    });

    it('do not count in the coverage of the site', async () => {
      const [fa] = ok(await new ViewTranslationCoverage(gate, deps).execute(admin(), {}));
      expect(fa).toMatchObject({ language: 'fa', total: 5, percent: 20 });
      expect(fa?.counts).toMatchObject({ reviewed: 1, missing: 4 });
    });

    it('become Obsolete, and come back, with the release like the texts of the site', async () => {
      manifest = manifestOf(102, SITE, { ...PANELS, seller: { help: { steps: ['Open'] } } });
      expect(ok(await sync())).toMatchObject({ obsolete: 2 });
      expect((await store.find(market, 'fa', 'seller-panel.nav.home'))?.status).toBe('obsolete');
      manifest = manifestOf(103, SITE, PANELS);
      expect(ok(await sync())).toMatchObject({ revived: 2 });
      expect(await store.find(market, 'fa', 'seller-panel.nav.home')).toMatchObject({
        status: 'changed',
        text: SECRET,
      });
    });
  });

  describe('page texts (storefront information pages)', () => {
    const syncPage = (prefix: unknown, texts: unknown, context = system()) =>
      new SyncPageTexts(gate, deps).execute(context, { prefix, texts });
    const pageTexts = (language: string, prefix: string) =>
      new ReadPageTexts(gate, deps).execute(anonymous(), { language, prefix });
    const HELP = [
      { key: 'page.help.p1.b0', english: 'Who we are' },
      { key: 'page.help.p1.b1', english: 'Read our <l1>returns policy</l1>.' },
    ];

    it('keeps the page keys exactly the published texts, and a release sync leaves them alone', async () => {
      expect(ok(await syncPage('page.help.', HELP))).toEqual({
        inserted: 2,
        changed: 0,
        revived: 0,
        obsolete: 0,
      });
      expect(store.keyRows.get(market.marketId)?.get('page.help.p1.b0')?.kind).toBe('page');
      // The same texts again change nothing (a repeated delivery is harmless).
      expect(ok(await syncPage('page.help.', HELP))).toEqual({
        inserted: 0,
        changed: 0,
        revived: 0,
        obsolete: 0,
      });
      ok(
        await save({
          language: 'fa',
          key: 'page.help.p1.b0',
          text: 'ما که هستیم',
          expectedVersion: 0,
        }),
      );
      // The page texts are not the site's catalogue; they are read with their page.
      expect(ok(await catalogue('fa'))?.messages).toEqual({});
      expect(ok(await pageTexts('fa', 'page.help.'))).toEqual({
        language: 'fa',
        texts: { 'page.help.p1.b0': 'ما که هستیم' },
      });
      // A new release neither obsoletes nor overwrites them.
      manifest = manifestOf(200, SITE);
      ok(await sync());
      expect(store.keyRows.get(market.marketId)?.get('page.help.p1.b0')?.state).toBe('active');
      // The English moves: the translation is Changed and no longer served; a text gone from
      // the page is Obsolete.
      expect(
        ok(await syncPage('page.help.', [{ key: 'page.help.p1.b0', english: 'About us' }])),
      ).toEqual({ inserted: 0, changed: 1, revived: 0, obsolete: 1 });
      expect(ok(await pageTexts('fa', 'page.help.'))?.texts).toEqual({});
      expect(store.keyRows.get(market.marketId)?.get('page.help.p1.b1')?.state).toBe('obsolete');
      // Another page's keys are untouched by this page's sync.
      ok(await syncPage('page.about.', [{ key: 'page.about.p2.b0', english: 'Hello' }]));
      expect(store.keyRows.get(market.marketId)?.get('page.help.p1.b0')?.state).toBe('active');
    });

    it('is a sync of the system alone, with page keys under the page prefix only', async () => {
      expect(failure(await syncPage('page.help.', HELP, admin()))).toEqual({
        code: 'access.denied',
      });
      for (const [prefix, texts] of [
        ['header.', [{ key: 'header.x', english: 'X' }]],
        // Nobody translates a legal page (ADR-0068 decision 7).
        ['legal.terms.', [{ key: 'legal.terms.p1.b0', english: 'X' }]],
        ['page.help.', [{ key: 'page.about.p1.b0', english: 'X' }]],
        ['page.help.', [{ key: 'page.help.p1.b0', english: '' }]],
        ['page.help.', [HELP[0], HELP[0]]],
        ['page.help.', 'nope'],
      ] as const) {
        expect(failure(await syncPage(prefix, texts))).toMatchObject({ code: 'validation.failed' });
      }
    });

    it("keeps a showcase's own texts under its id, read with up to 8 showcases at once", async () => {
      const A = 'showcase.01990000-0000-7000-8000-00000000aaaa.';
      const B = 'showcase.01990000-0000-7000-8000-00000000bbbb.';
      ok(
        await syncPage(A, [
          { key: `${A}title`, english: 'Weekend deals' },
          { key: `${A}fallback-title`, english: 'New arrivals' },
        ]),
      );
      ok(await syncPage(B, [{ key: `${B}title`, english: 'Fresh picks' }]));
      expect(store.keyRows.get(market.marketId)?.get(`${A}title`)).toMatchObject({
        kind: 'page',
        state: 'active',
      });
      for (const [key, text] of [
        [`${A}title`, 'تخفیف‌های آخر هفته'],
        [`${B}title`, 'منتخب تازه'],
      ] as const) {
        ok(await save({ language: 'fa', key, text, expectedVersion: 0 }));
      }
      // Page texts, never the site's catalogue.
      expect(ok(await catalogue('fa'))?.messages).toEqual({});
      const read = (prefixes: unknown) =>
        new ReadPageTexts(gate, deps).execute(anonymous(), { language: 'fa', prefixes });
      expect(ok(await read([A, B]))?.texts).toEqual({
        [`${A}title`]: 'تخفیف‌های آخر هفته',
        [`${B}title`]: 'منتخب تازه',
      });
      // A published title moves: its translation is Changed and English shows until reviewed.
      ok(await syncPage(A, [{ key: `${A}title`, english: 'Weekend specials' }]));
      expect(ok(await read([A]))?.texts).toEqual({});
      // No prefix, more than 8, or one that is not a page's: nothing.
      expect(ok(await read([]))).toBeNull();
      expect(ok(await read(Array.from({ length: 9 }, () => A)))).toBeNull();
      expect(ok(await read([A, 'header.']))).toBeNull();
      // An upper-case or short id is not a showcase prefix.
      expect(
        failure(await syncPage('showcase.ABC.', [{ key: 'showcase.ABC.title', english: 'X' }])),
      ).toMatchObject({ code: 'validation.failed' });
      expect(
        failure(await syncPage(A, [{ key: `${B}title`, english: 'Another showcase' }])),
      ).toMatchObject({ code: 'validation.failed' });
    });

    it('says which page keys are Reviewed, for every Published language', async () => {
      ok(await syncPage('page.help.', HELP));
      const key = 'page.help.p1.b0';
      const ask = async (keys: unknown) =>
        ok(await new ReadReviewedPageKeys(gate, deps).execute(anonymous(), { keys }));
      expect(await ask([key])).toEqual({ fa: [] });
      ok(await save({ language: 'fa', key, text: 'ما', expectedVersion: 0 }));
      expect(await ask([key, 'page.help.p1.b1', 'page.gone.x'])).toEqual({ fa: [key] });
      expect(await ask([])).toEqual({ fa: [] });
      // The English moved: the translation is Changed, no longer what buyers read.
      ok(await syncPage('page.help.', [{ key, english: 'Who we are now' }]));
      expect(await ask([key])).toEqual({ fa: [] });
      // A key of the site's own catalogue, something else, or too many: nothing.
      expect(await ask(['header.search'])).toBeNull();
      expect(await ask(key)).toBeNull();
      expect(await ask(Array.from({ length: 3001 }, () => key))).toBeNull();
    });

    it('reads nothing for the default language, a language not Published or a bad prefix', async () => {
      ok(await syncPage('page.help.', HELP));
      addLanguage('ar', 'draft');
      expect(ok(await pageTexts(deps.defaults.defaultLanguage(market), 'page.help.'))).toBeNull();
      expect(ok(await pageTexts('ar', 'page.help.'))).toBeNull();
      expect(ok(await pageTexts('fa', 'header.'))).toBeNull();
    });
  });

  describe('save', () => {
    it('makes an ordinary text Reviewed at once, with a revision and an audit row', async () => {
      const { row } = ok(
        await save({ language: 'fa', key: 'header.search', text: 'جستجو', expectedVersion: 0 }),
      );
      expect(row).toMatchObject({ status: 'reviewed', version: 1, sensitive: false, mine: true });
      expect(store.revisions).toHaveLength(1);
      expect(audit.rows.map((r) => r.action)).toEqual(['languages.translation.saved']);
      expect(ok(await catalogue('fa'))?.messages).toEqual({ 'header.search': 'جستجو' });
    });

    it('saves as a Draft that buyers never see', async () => {
      const { row } = ok(
        await save({
          language: 'fa',
          key: 'header.search',
          text: 'جستجو',
          asDraft: true,
          expectedVersion: 0,
        }),
      );
      expect(row.status).toBe('draft');
      expect(ok(await catalogue('fa'))?.messages).toEqual({});
    });

    it('holds a text with a claim word for a second person', async () => {
      const claim = ok(
        await save({
          language: 'fa',
          key: 'assistant.quick-halal',
          text: 'گوشت حلال را نشان بده',
          expectedVersion: 0,
        }),
      );
      expect(claim.row).toMatchObject({ status: 'needs-approval', sensitive: true });
      expect(ok(await catalogue('fa'))?.messages).toEqual({});
    });

    it('refuses a text that brings a claim the English does not make', async () => {
      const refused = failure(
        await save({
          language: 'fa',
          key: 'header.search',
          text: 'جستجوی حلال',
          expectedVersion: 0,
        }),
      );
      expect(refused).toMatchObject({
        code: 'translations.rejected',
        problems: [{ code: 'claim.new-claim' }],
      });
      expect(await store.find(market, 'fa', 'header.search')).toBeNull();
    });

    it('knows the ordinary words of the language, and its claims', async () => {
      addLanguage('ms');
      const saveMalay = (text: string) =>
        save({ language: 'ms', key: 'header.search', text, expectedVersion: 0 });
      expect(failure(await saveMalay('Produk disahkan'))).toMatchObject({
        problems: [{ code: 'claim.new-claim' }],
      });
      expect(ok(await saveMalay('Pesanan disahkan')).row).toMatchObject({
        status: 'reviewed',
        sensitive: false,
      });
    });

    it('refuses what the ICU checks refuse, naming the problem and never the text', async () => {
      const refused = failure(
        await save({ language: 'fa', key: 'footer.copyright', text: 'حق نشر', expectedVersion: 0 }),
      );
      expect(refused).toMatchObject({ code: 'translations.rejected' });
      const problems = (refused as unknown as { problems: { code: string; detail?: string }[] })
        .problems;
      expect(problems).toEqual(
        expect.arrayContaining([
          { code: 'icu.placeholder-missing', detail: 'year' },
          { code: 'icu.tags', detail: 'b' },
        ]),
      );
      expect(JSON.stringify(refused)).not.toContain('حق نشر');
    });

    it('needs every plural form of the language', async () => {
      const refused = failure(
        await save({
          language: 'fa',
          key: 'header.cart',
          text: '{count, plural, =0 {خالی} other {# مورد}}',
          expectedVersion: 0,
        }),
      );
      expect((refused as unknown as { problems: unknown[] }).problems).toEqual([
        { code: 'icu.plural-forms', detail: 'count:one' },
      ]);
      ok(
        await save({
          language: 'fa',
          key: 'header.cart',
          text: '{count, plural, =0 {خالی} one {# مورد} other {# مورد}}',
          expectedVersion: 0,
        }),
      );
    });

    it('refuses a stale version, and a first save that was beaten', async () => {
      ok(await save({ language: 'fa', key: 'header.search', text: 'جستجو', expectedVersion: 0 }));
      expect(
        failure(
          await save({ language: 'fa', key: 'header.search', text: 'بگرد', expectedVersion: 0 }),
        ),
      ).toEqual({ code: 'translations.conflict' });
      const next = ok(
        await save({ language: 'fa', key: 'header.search', text: 'بگرد', expectedVersion: 1 }),
      );
      expect(next.row.version).toBe(2);
    });

    it('refuses a language the Market has not added, the default language and an unknown key', async () => {
      expect(
        failure(
          await save({ language: 'ar', key: 'header.search', text: 'بحث', expectedVersion: 0 }),
        ),
      ).toEqual({ code: 'languages.not-found' });
      expect(
        failure(
          await save({
            language: defaultLanguage,
            key: 'header.search',
            text: 'x',
            expectedVersion: 0,
          }),
        ),
      ).toMatchObject({ code: 'validation.failed' });
      expect(
        failure(await save({ language: 'fa', key: 'nope.nothing', text: 'x', expectedVersion: 0 })),
      ).toEqual({ code: 'translations.key-not-found' });
    });

    it('validates the input and refuses an acting-as session and a non-admin', async () => {
      const invalid = failure(await save({ language: 'fa', key: 'header.search' }));
      expect(invalid).toMatchObject({ code: 'validation.failed' });
      expect((invalid as unknown as { fields: unknown[] }).fields).toEqual([
        { path: 'text', code: 'type' },
        { path: 'expectedVersion', code: 'type' },
      ]);
      const base = admin();
      const actingAs = {
        ...base,
        actor: { ...base.actor, actingAs: { adminAccountId: ADMIN } },
      } as unknown as CallContext;
      expect(
        failure(
          await save(
            { language: 'fa', key: 'header.search', text: 'جستجو', expectedVersion: 0 },
            actingAs,
          ),
        ),
      ).toEqual({ code: 'access.denied' });
      expect(
        failure(
          await save(
            { language: 'fa', key: 'header.search', text: 'جستجو', expectedVersion: 0 },
            admin(ADMIN, 'customer'),
          ),
        ),
      ).toEqual({ code: 'access.denied' });
    });

    it('lets a translator write a Draft language, which buyers cannot read', async () => {
      addLanguage('ar', 'draft');
      ok(
        await save({
          language: 'ar',
          key: 'header.search',
          text: 'بحث',
          expectedVersion: 0,
        }),
      );
      expect(ok(await catalogue('ar'))).toBeNull();
      expect(ok(await version('ar'))).toBeNull();
    });
  });

  describe('second approval', () => {
    const sensitive = () =>
      save({
        language: 'fa',
        key: 'assistant.quick-halal',
        text: 'گوشت حلال را نشان بده',
        expectedVersion: 0,
      });

    it('lets a second person approve, and the text then reaches buyers', async () => {
      ok(await sensitive());
      const { row } = ok(
        await approve({ language: 'fa', key: 'assistant.quick-halal', expectedVersion: 1 }),
      );
      expect(row).toMatchObject({ status: 'reviewed', version: 2 });
      expect(ok(await catalogue('fa'))?.messages).toEqual({
        'assistant.quick-halal': 'گوشت حلال را نشان بده',
      });
      expect(audit.rows.map((r) => r.action)).toEqual([
        'languages.translation.saved',
        'languages.translation.approved',
      ]);
    });

    it('never lets the author approve their own text', async () => {
      ok(await sensitive());
      expect(
        failure(
          await approve(
            { language: 'fa', key: 'assistant.quick-halal', expectedVersion: 1 },
            admin(ADMIN),
          ),
        ),
      ).toEqual({ code: 'translations.own-text' });
    });

    it('refuses a text that does not wait, a stale version and an ordinary text', async () => {
      ok(await sensitive());
      expect(
        failure(
          await approve({ language: 'fa', key: 'assistant.quick-halal', expectedVersion: 5 }),
        ),
      ).toEqual({ code: 'translations.conflict' });
      ok(await save({ language: 'fa', key: 'header.search', text: 'جستجو', expectedVersion: 0 }));
      expect(
        failure(await approve({ language: 'fa', key: 'header.search', expectedVersion: 1 })),
      ).toEqual({ code: 'translations.not-awaiting-approval' });
    });

    it('sends a re-saved text back to the queue and clears the earlier approver', async () => {
      ok(await sensitive());
      ok(await approve({ language: 'fa', key: 'assistant.quick-halal', expectedVersion: 1 }));
      const again = ok(
        await save(
          {
            language: 'fa',
            key: 'assistant.quick-halal',
            text: 'گوشت حلال را نمایش بده',
            expectedVersion: 2,
          },
          admin(OTHER),
        ),
      );
      expect(again.row).toMatchObject({ status: 'needs-approval' });
      expect(
        (await store.find(market, 'fa', 'assistant.quick-halal'))?.approvedByAccountId,
      ).toBeNull();
    });

    it('is listed for an approver, and only what waits', async () => {
      ok(await sensitive());
      ok(await save({ language: 'fa', key: 'header.search', text: 'جستجو', expectedVersion: 0 }));
      const queue = ok(
        await new ListTranslationsToApprove(gate, deps).execute(admin(OTHER), { language: 'fa' }),
      );
      expect(queue.rows.map((r) => r.key)).toEqual(['assistant.quick-halal']);
      expect(queue.rows[0]).toMatchObject({ approvableByYou: true, mine: false });
    });
  });

  describe('list and coverage', () => {
    it('lists every active key with Missing for the untranslated, and counts per status', async () => {
      ok(await save({ language: 'fa', key: 'header.search', text: 'جستجو', expectedVersion: 0 }));
      ok(
        await save({
          language: 'fa',
          key: 'footer.copyright',
          text: 'حق نشر {year} <b>موندپک</b>',
          asDraft: true,
          expectedVersion: 0,
        }),
      );
      const all = ok(await list({ language: 'fa' }));
      expect(all.total).toBe(5);
      expect(all.counts).toMatchObject({ missing: 3, reviewed: 1, draft: 1 });
      expect(all.areas).toEqual(['assistant', 'footer', 'header', 'labels']);
      const missing = ok(await list({ language: 'fa', status: ['missing'] }));
      expect(missing.rows.map((r) => r.key)).toEqual([
        'assistant.quick-halal',
        'header.cart',
        'labels.halal',
      ]);
      expect(missing.counts.reviewed).toBe(1);
    });

    it('filters by area, search and my edits, sorts, and pages', async () => {
      ok(await save({ language: 'fa', key: 'header.search', text: 'جستجو', expectedVersion: 0 }));
      expect(ok(await list({ language: 'fa', area: 'header' })).total).toBe(2);
      expect(ok(await list({ language: 'fa', search: 'جست' })).rows.map((r) => r.key)).toEqual([
        'header.search',
      ]);
      expect(ok(await list({ language: 'fa', mine: true })).total).toBe(1);
      expect(ok(await list({ language: 'fa' }, admin(OTHER))).rows.every((r) => !r.mine)).toBe(
        true,
      );
      const page = ok(await list({ language: 'fa', page: 2, pageSize: 2, sort: 'key' }));
      expect(page.rows.map((r) => r.key)).toEqual(['header.cart', 'header.search']);
      expect(ok(await list({ language: 'fa', sort: 'updated' })).rows[0]?.key).toBe(
        'header.search',
      );
    });

    it('validates the query', async () => {
      expect(failure(await list({ language: 'fa', pageSize: 500 }))).toMatchObject({
        code: 'validation.failed',
        fields: [{ path: 'pageSize', code: 'value' }],
      });
      expect(failure(await list({ language: 'fa', status: ['nope'] }))).toMatchObject({
        code: 'validation.failed',
      });
      expect(failure(await list({ language: defaultLanguage }))).toMatchObject({
        code: 'validation.failed',
      });
    });

    it('answers the coverage of each added language', async () => {
      addLanguage('ar', 'draft');
      ok(await save({ language: 'fa', key: 'header.search', text: 'جستجو', expectedVersion: 0 }));
      const coverage = ok(await new ViewTranslationCoverage(gate, deps).execute(admin(), {}));
      expect(coverage.map((c) => c.language)).toEqual(['fa', 'ar']);
      expect(coverage[0]).toMatchObject({ total: 5, percent: 20 });
      expect(coverage[0]?.counts).toMatchObject({ reviewed: 1, missing: 4 });
      expect(coverage[1]).toMatchObject({ percent: 0 });
    });
  });

  describe('catalogue and its version', () => {
    it('batches changes made within the window into one version', async () => {
      ok(await save({ language: 'fa', key: 'header.search', text: 'جستجو', expectedVersion: 0 }));
      expect(ok(await version('fa'))).toEqual({ language: 'fa', version: 1 });
      clock.set(T0.add({ seconds: 1 }));
      ok(await save({ language: 'fa', key: 'header.search', text: 'بگرد', expectedVersion: 1 }));
      clock.set(T0.add({ seconds: 2 }));
      ok(
        await save({ language: 'fa', key: 'header.search', text: 'جستجو کن', expectedVersion: 2 }),
      );
      // Still inside the window: no new version yet.
      expect(ok(await version('fa'))).toEqual({ language: 'fa', version: 1 });
      clock.set(T0.add({ seconds: 6 }));
      expect(ok(await version('fa'))).toEqual({ language: 'fa', version: 2 });
      expect(ok(await version('fa'))).toEqual({ language: 'fa', version: 2 });
      expect(ok(await catalogue('fa'))).toMatchObject({
        version: 2,
        messages: { 'header.search': 'جستجو کن' },
      });
    });

    it('moves at once for the first change after a quiet window', async () => {
      ok(await save({ language: 'fa', key: 'header.search', text: 'جستجو', expectedVersion: 0 }));
      clock.set(T0.add({ seconds: 60 }));
      ok(await save({ language: 'fa', key: 'header.search', text: 'بگرد', expectedVersion: 1 }));
      expect(ok(await version('fa'))).toEqual({ language: 'fa', version: 2 });
    });

    it('answers null for the default language and an unknown one', async () => {
      expect(ok(await catalogue(defaultLanguage))).toBeNull();
      expect(ok(await catalogue('zz'))).toBeNull();
      expect(ok(await catalogue('../etc'))).toBeNull();
    });

    it('serves it through the public route and 404s for a language not published', async () => {
      ok(await save({ language: 'fa', key: 'header.search', text: 'جستجو', expectedVersion: 0 }));
      const controller = new PublicCatalogueController(
        new ReadTranslationCatalogue(gate, deps),
        new ReadCatalogueVersion(gate, deps),
        { execute: () => Promise.resolve({ ok: true, value: ['en', 'fa'] }) } as never,
      );
      const response = { setHeader: jest.fn(), status: jest.fn() };
      const body = await controller.catalogueOf(anonymous(), 'fa', undefined, response as never);
      expect(body).toMatchObject({ language: 'fa', messages: { 'header.search': 'جستجو' } });
      expect(response.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-cache');
      await expect(
        controller.catalogueOf(anonymous(), 'ar', undefined, response as never),
      ).rejects.toMatchObject({
        status: 404,
      });
      await expect(
        controller.versionOf(anonymous(), 'ar', undefined, response as never),
      ).rejects.toMatchObject({
        status: 404,
      });
    });
  });
});
