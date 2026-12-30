import { encodeAuditFields, err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { buildManifest } from '@mondapac/translation-kit';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { StepUpProofConsumer } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { LANGUAGES_AUDIT_ACTIONS } from '../domain/audit';
import { ConfigMarketDefaultLanguage } from '../infrastructure/config-market-default-language';
import {
  AdminPanelTextsController,
  panelTextsEtag,
  signInTextsEtag,
  SellerSignInTextsController,
} from '../presentation/panel-texts.controller';
import type { PanelLanguagesDependencies } from './panel-languages-dependencies';
import { InMemoryMarketLanguages } from './testing/in-memory-market-languages';
import { InMemoryPanelLanguages, siteGateOf } from './testing/in-memory-panel-languages';
import { InMemoryTranslations } from './testing/in-memory-translations';
import { fullTranslatorAccess } from './testing/in-memory-translator-scopes';
import { RecordingLanguagesOutbox } from './testing/recording-languages-outbox';
import type { TranslationsDependencies } from './translations-dependencies';
import { ApproveTranslation } from './use-cases/approve-translation.use-case';
import { MarkPanelPagesSeen } from './use-cases/mark-panel-pages-seen.use-case';
import { PublishPanelLanguage } from './use-cases/publish-panel-language.use-case';
import { ReadCatalogueVersion } from './use-cases/read-catalogue-version.use-case';
import { ReadPanelLanguages } from './use-cases/read-panel-languages.use-case';
import { ReadPanelSignInTexts } from './use-cases/read-panel-sign-in-texts.use-case';
import { ReadPanelTextsVersion } from './use-cases/read-panel-texts-version.use-case';
import { ReadPanelTexts } from './use-cases/read-panel-texts.use-case';
import { RemoveLanguage } from './use-cases/remove-language.use-case';
import { SaveTranslation } from './use-cases/save-translation.use-case';
import { SyncTranslationKeys } from './use-cases/sync-translation-keys.use-case';
import { TurnOffPanelLanguage } from './use-cases/turn-off-panel-language.use-case';
import { ViewLanguageHistory } from './use-cases/view-language-history.use-case';
import { ViewLanguageSurfaces } from './use-cases/view-language-surfaces.use-case';
import { ViewPanelLanguageGate } from './use-cases/view-panel-language-gate.use-case';

// The languages of the two panels in memory on both Market fixtures (ADR-0068 decisions 3 and 4): each
// panel has its own gate, state, history and version; its texts go to its own signed-in users, and the
// texts before sign-in to anyone.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-25T02:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);
const OTHER = id<'Account'>(0xae);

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
  site: { header: { search: 'Search' } },
  identityMail: {},
  notifications: new Map(),
  panels: {
    admin: { nav: { home: 'Home' }, tax: { save: 'Save rate' } },
    seller: { nav: { home: 'Home' }, identity: { 'sign-in': { title: 'Sign in' } } },
  },
  release: 100,
});
const ADMIN_KEYS = ['admin-panel.nav.home', 'admin-panel.tax.save'];
const SELLER_KEYS = ['seller-panel.nav.home', 'seller-panel.identity.sign-in.title'];

describe.each([['AU'], ['ZZ']] as const)('panel languages of market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const as = (
    population: 'admin' | 'seller' | 'customer' = 'admin',
    accountId: Id<'Account'> = ADMIN,
  ) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId,
        sessionId: id<'Session'>(0x61),
        sellerId: population === 'seller' ? id<'Seller'>(0x51) : null,
      }),
      `pl-${population}-abcdefgh`,
    );
  const anonymous = () => testCallContext(market, 'anonymous');
  const actingAs = (context: CallContext) =>
    ({
      ...context,
      actor: { ...context.actor, actingAs: { adminAccountId: ADMIN } },
    }) as unknown as CallContext;
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });

  let clock: FixedClock;
  let languages: InMemoryMarketLanguages;
  let panels: InMemoryPanelLanguages;
  let store: InMemoryTranslations;
  let audit: RecordingAudit;
  let outbox: RecordingLanguagesOutbox;
  let proofLeft: boolean;
  let spent: string[];
  let deps: PanelLanguagesDependencies & TranslationsDependencies;

  const stepUp: StepUpProofConsumer = {
    consume: (_context, actionKey) => {
      if (!proofLeft) return Promise.resolve(err({ code: 'second-factor.required', actionKey }));
      spent.push(actionKey);
      return Promise.resolve(ok({ sessionId: id<'Session'>(0x61), verifiedAt: T0 }));
    },
  };
  const value = <T, E>(result: { ok: true; value: T } | { ok: false; error: E }): T => {
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };

  beforeEach(async () => {
    clock = new FixedClock(T0);
    languages = new InMemoryMarketLanguages();
    panels = new InMemoryPanelLanguages(languages);
    store = new InMemoryTranslations();
    audit = new RecordingAudit();
    outbox = new RecordingLanguagesOutbox();
    proofLeft = true;
    spent = [];
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      languages,
      panels,
      translations: store,
      defaults: new ConfigMarketDefaultLanguage(markets),
      gate: siteGateOf(() => Promise.resolve({ ready: false, checksLeft: 4 })),
      audit,
      outbox,
      stepUp,
      ids: new SequenceIdGenerator(clock),
      clock,
      manifest: { current: () => MANIFEST },
      translators: fullTranslatorAccess,
    } as unknown as typeof deps;
    languages.rows.set(market.marketId, [
      {
        id: id<'MarketLanguage'>(0x700),
        language: 'fa',
        state: 'draft',
        version: 1,
        firstPublishedAt: null,
        addedAt: T0,
        updatedAt: T0,
      },
    ]);
    value(await new SyncTranslationKeys(gate, deps).execute(testCallContext(market, 'system'), {}));
  });

  const save = (key: string, text = 'متن پنل', expectedVersion = 0) =>
    new SaveTranslation(gate, deps).execute(as(), { language: 'fa', key, text, expectedVersion });
  const approve = (key: string) =>
    new ApproveTranslation(gate, deps).execute(as('admin', OTHER), {
      language: 'fa',
      key,
      expectedVersion: 1,
    });
  const panelGate = (surface: unknown, language: unknown = 'fa') =>
    new ViewPanelLanguageGate(gate, deps).execute(as(), { language, surface });
  const seen = (surface: string, expectedVersion: unknown, tick: unknown = true, context = as()) =>
    new MarkPanelPagesSeen(gate, deps).execute(context, {
      language: 'fa',
      surface,
      seen: tick,
      expectedVersion,
    });
  const publish = (surface: unknown, expectedVersion: unknown, context = as(), language = 'fa') =>
    new PublishPanelLanguage(gate, deps).execute(context, { language, surface, expectedVersion });
  const turnOff = (surface: string, expectedVersion: number, reason: unknown = 'A wrong text') =>
    new TurnOffPanelLanguage(gate, deps).execute(as(), {
      language: 'fa',
      surface,
      expectedVersion,
      reason,
    });
  const offered = (panel: 'admin' | 'seller') =>
    new ReadPanelLanguages(gate, deps).execute(anonymous(), { panel });
  const texts = (context: CallContext) =>
    new ReadPanelTexts(gate, deps).execute(context, { language: 'fa' });
  const translateAll = async () => {
    for (const key of [...ADMIN_KEYS, ...SELLER_KEYS]) value(await save(key));
    value(await approve('admin-panel.tax.save'));
  };
  const publishBoth = async () => {
    await translateAll();
    for (const surface of ['admin-panel', 'seller-panel']) {
      value(await seen(surface, 0));
      value(await publish(surface, 1));
    }
  };

  describe('the gate of a panel', () => {
    it('counts the texts of that panel, asks for the second person and for the pages', async () => {
      value(await save('admin-panel.nav.home'));
      value(await save('admin-panel.tax.save'));
      expect(value(await panelGate('admin-panel'))).toMatchObject({
        state: 'draft',
        version: 0,
        pagesSeen: null,
        ready: false,
        checksLeft: 3,
        checks: [
          // The money text waits for a second person, so it is not Reviewed yet.
          { id: 'panel-texts', done: false, progress: { done: 1, total: 2 } },
          { id: 'sensitive-texts', done: false, progress: { done: 0, total: 1 } },
          { id: 'pages-seen', done: false },
        ],
      });
      value(await approve('admin-panel.tax.save'));
      value(await seen('admin-panel', 0));
      expect(value(await panelGate('admin-panel'))).toMatchObject({ ready: true, checksLeft: 0 });
      // The other panel has not moved.
      expect(value(await panelGate('seller-panel'))).toMatchObject({ ready: false, checksLeft: 2 });
    });

    it('answers only for an added language on a panel', async () => {
      expect(await panelGate('admin-panel', 'ar')).toEqual({
        ok: false,
        error: { code: 'languages.not-found' },
      });
      expect(await panelGate('site', 'en')).toEqual({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [
            { path: 'language', code: 'default-language' },
            { path: 'surface', code: 'value' },
          ],
        },
      });
    });
  });

  describe('pages seen', () => {
    it('is ticked and taken back, each audited', async () => {
      expect(value(await seen('admin-panel', 0))).toMatchObject({
        version: 1,
        state: 'draft',
        pagesSeen: { at: T0, by: ADMIN },
      });
      expect(value(await seen('admin-panel', 1, false))).toMatchObject({
        version: 2,
        pagesSeen: null,
      });
      expect(audit.rows.map((row) => row.after)).toEqual([
        { language: 'fa', surface: 'admin-panel', seen: true, version: 1, releaseCheck: null },
        { language: 'fa', surface: 'admin-panel', seen: false, version: 2, releaseCheck: null },
      ]);
      expect(outbox.events).toHaveLength(0);
    });

    it('refuses an old version, a bad input, a language that is gone and acting-as', async () => {
      value(await seen('admin-panel', 0));
      expect(await seen('admin-panel', 0)).toMatchObject({
        ok: false,
        error: { code: 'languages.conflict' },
      });
      expect(await seen('admin-panel', 1, 'yes')).toMatchObject({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'seen', code: 'type' }] },
      });
      expect(await seen('admin-panel', 1, true, actingAs(as()))).toMatchObject({ ok: false });
      languages.rows.set(market.marketId, []);
      expect(await seen('admin-panel', 1)).toMatchObject({
        ok: false,
        error: { code: 'languages.not-found' },
      });
    });

    it('cannot be taken back while the language is published', async () => {
      await publishBoth();
      expect(await seen('admin-panel', 2, false)).toEqual({
        ok: false,
        error: { code: 'languages.state-invalid' },
      });
    });
  });

  describe('publish and turn off', () => {
    it('publishes on one panel alone, with history, audit and one event', async () => {
      await translateAll();
      value(await seen('seller-panel', 0));
      audit.rows.length = 0;
      expect(value(await publish('seller-panel', 1))).toMatchObject({
        state: 'published',
        version: 2,
        everPublished: true,
      });
      expect(spent).toEqual(['languages.language.publish']);
      expect(audit.rows.map((row) => row.after)).toEqual([
        { language: 'fa', surface: 'seller-panel', state: 'published', version: 2 },
      ]);
      expect(outbox.events).toMatchObject([
        {
          type: 'languages.panel-language-published.v1',
          payload: { language: 'fa', surface: 'seller-panel' },
        },
      ]);
      expect(value(await offered('seller'))).toEqual(['en', 'fa']);
      expect(value(await offered('admin'))).toEqual(['en']);
      const history = async (surface?: string) =>
        value(
          await new ViewLanguageHistory(gate, deps).execute(as(), { language: 'fa', surface }),
        ).map((row) => [row.surface, row.fromState, row.toState]);
      expect(await history('seller-panel')).toEqual([['seller-panel', 'draft', 'published']]);
      expect(await history()).toEqual([]);
    });

    it('spends no code while the gate is not green, and none without one', async () => {
      value(await seen('admin-panel', 0));
      expect(await publish('admin-panel', 1)).toEqual({
        ok: false,
        error: { code: 'languages.gate-not-ready', checksLeft: 2 },
      });
      expect(spent).toEqual([]);
      await translateAll();
      proofLeft = false;
      expect(await publish('admin-panel', 1)).toMatchObject({
        ok: false,
        error: { code: 'second-factor.required', actionKey: 'languages.language.publish' },
      });
      expect(value(await offered('admin'))).toEqual(['en']);
    });

    it('refuses an old version, a second publish, English and acting-as', async () => {
      await publishBoth();
      expect(await publish('admin-panel', 1)).toMatchObject({
        ok: false,
        error: { code: 'languages.conflict' },
      });
      expect(await publish('admin-panel', 2)).toMatchObject({
        ok: false,
        error: { code: 'languages.state-invalid' },
      });
      expect(await publish('admin-panel', 1, as(), 'en')).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
      expect(await publish('admin-panel', 2, actingAs(as()))).toMatchObject({ ok: false });
      expect(await publish('admin-panel', 2, as('seller'))).toMatchObject({
        ok: false,
        error: { code: 'access.denied' },
      });
    });

    it('turns off with a reason, and asks for the pages again before the next publish', async () => {
      await publishBoth();
      expect(await turnOff('admin-panel', 2, '  ')).toMatchObject({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'reason', code: 'value' }] },
      });
      spent.length = 0;
      expect(value(await turnOff('admin-panel', 2))).toMatchObject({
        state: 'turned-off',
        version: 3,
        pagesSeen: null,
      });
      expect(spent).toEqual([]);
      expect(outbox.events.at(-1)).toMatchObject({
        type: 'languages.panel-language-turned-off.v1',
        payload: { language: 'fa', surface: 'admin-panel' },
      });
      expect(JSON.stringify(outbox.events)).not.toContain('A wrong text');
      expect(value(await offered('admin'))).toEqual(['en']);
      expect(value(await offered('seller'))).toEqual(['en', 'fa']);
      expect(await publish('admin-panel', 3)).toEqual({
        ok: false,
        error: { code: 'languages.gate-not-ready', checksLeft: 1 },
      });
    });

    it('keeps a language in the Market while a panel shows it or has shown it', async () => {
      await publishBoth();
      const remove = () =>
        new RemoveLanguage(gate, deps).execute(as(), { language: 'fa', expectedVersion: 1 });
      expect(await remove()).toEqual({ ok: false, error: { code: 'languages.state-invalid' } });
      value(await turnOff('admin-panel', 2));
      value(await turnOff('seller-panel', 2));
      expect(await remove()).toEqual({ ok: false, error: { code: 'languages.state-invalid' } });
    });

    it('lets a Draft go together with its panel Drafts', async () => {
      value(await seen('admin-panel', 0));
      value(
        await new RemoveLanguage(gate, deps).execute(as(), { language: 'fa', expectedVersion: 1 }),
      );
      expect(await panels.list(market)).toEqual([]);
    });
  });

  it('shows the site and both panels side by side', async () => {
    await translateAll();
    value(await seen('seller-panel', 0));
    value(await publish('seller-panel', 1));
    const view = value(await new ViewLanguageSurfaces(gate, deps).execute(as(), {}));
    expect(view.defaults).toEqual({
      site: markets.get(market.marketId).defaultLocale,
      panels: 'en',
    });
    expect(
      view.languages.map((row) => [
        row.code,
        row.surfaces.map((s) => [s.surface, s.state, s.version, s.ready, s.checksLeft]),
      ]),
    ).toEqual([
      [
        'fa',
        [
          ['site', 'draft', 1, false, 4],
          ['seller-panel', 'published', 2, true, 0],
          ['admin-panel', 'draft', 0, false, 1],
        ],
      ],
    ]);
  });

  describe('the texts of a panel', () => {
    it("go to the panel's own users: each reads one panel, never the other", async () => {
      await publishBoth();
      const read = async (context: CallContext) =>
        Object.keys(value(await texts(context))?.messages ?? {});
      expect(await read(as('admin'))).toEqual(ADMIN_KEYS);
      expect((await read(as('seller'))).sort()).toEqual([...SELLER_KEYS].sort());
      expect(await texts(as('customer'))).toEqual({ ok: false, error: { code: 'access.denied' } });
      expect(await texts(anonymous())).toMatchObject({
        ok: false,
        error: { code: 'access.unauthenticated' },
      });
    });

    it('are nothing while the panel has not published the language, whatever the site says', async () => {
      await translateAll();
      languages.rows.set(
        market.marketId,
        languages.rows
          .get(market.marketId)!
          .map((row) => ({ ...row, state: 'published' as const, firstPublishedAt: T0 })),
      );
      expect(value(await texts(as('admin')))).toBeNull();
      const signIn = await new ReadPanelSignInTexts(gate, deps).execute(anonymous(), {
        panel: 'seller',
        language: 'fa',
      });
      expect(value(signIn)).toBeNull();
    });

    it('leave out a sensitive text that no second person approved', async () => {
      await publishBoth();
      // As when its key joins the sensitive list after the text was saved.
      const rows = store.rows.get(market.marketId)!;
      const [at, row] = [...rows].find(([, r]) => r.key === 'admin-panel.tax.save')!;
      rows.set(at, { ...row, approvedByAccountId: null });
      expect(Object.keys(value(await texts(as('admin')))?.messages ?? {})).toEqual([
        'admin-panel.nav.home',
      ]);
    });

    it('are public only for the pages before sign-in', async () => {
      await publishBoth();
      const read = async (panel: 'admin' | 'seller') =>
        value(
          await new ReadPanelSignInTexts(gate, deps).execute(anonymous(), {
            panel,
            language: 'fa',
          }),
        )?.messages;
      expect(await read('seller')).toEqual({ 'seller-panel.identity.sign-in.title': 'متن پنل' });
      expect(await read('admin')).toEqual({});
    });

    it('move the version of their own panel, and never the one of the site', async () => {
      await publishBoth();
      const versions = async () => [
        value(await new ReadPanelTextsVersion(gate, deps).execute(as('admin'), { language: 'fa' }))
          ?.version,
        value(await new ReadPanelTextsVersion(gate, deps).execute(as('seller'), { language: 'fa' }))
          ?.version,
        value(await new ReadCatalogueVersion(gate, deps).execute(anonymous(), { language: 'fa' }))
          ?.version,
      ];
      languages.rows.set(
        market.marketId,
        languages.rows
          .get(market.marketId)!
          .map((row) => ({ ...row, state: 'published' as const, firstPublishedAt: T0 })),
      );
      const settle = () => clock.advance(Temporal.Duration.from({ minutes: 5 }));
      settle();
      const [admin, seller, site] = await versions();
      value(await save('admin-panel.nav.home', 'خانه', 1));
      settle();
      const after = await versions();
      expect(after[0]).toBeGreaterThan(admin!);
      expect(after.slice(1)).toEqual([seller, site]);
    });

    it('keep a private copy with the reader alone, and answer 304 for a known version', async () => {
      await publishBoth();
      const controller = new AdminPanelTextsController(
        new ReadPanelTexts(gate, deps),
        new ReadPanelTextsVersion(gate, deps),
      );
      const response = { setHeader: jest.fn(), status: jest.fn() };
      const body = await controller.textsOf(as(), 'fa', undefined, response as never);
      expect(body?.messages).toHaveProperty(['admin-panel.nav.home']);
      expect(response.setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-cache');
      expect(response.setHeader).toHaveBeenCalledWith('Vary', 'X-Market-Id, Cookie');
      const etag = panelTextsEtag('fa', body!.version);
      expect(etag).toMatch(/^"fa\.\d+\.[0-9a-f]{8}"$/u);
      expect(response.setHeader).toHaveBeenCalledWith('ETag', etag);
      expect(await controller.textsOf(as(), 'fa', etag, response as never)).toBeUndefined();
      expect(await controller.versionOf(as(), 'fa', etag, response as never)).toBeUndefined();
      expect(response.status.mock.calls).toEqual([[304], [304]]);
      await expect(
        controller.textsOf(as(), 'ar', undefined, response as never),
      ).rejects.toMatchObject({ status: 404 });
    });

    it('offer the published languages to a visitor, and English when the store is down', async () => {
      await publishBoth();
      const controller = new SellerSignInTextsController(
        new ReadPanelLanguages(gate, deps),
        new ReadPanelSignInTexts(gate, deps),
      );
      const response = { setHeader: jest.fn(), status: jest.fn() };
      expect(await controller.languagesOf(anonymous(), response as never)).toEqual({
        languages: ['en', 'fa'],
      });
      const body = await controller.textsOf(anonymous(), 'fa', undefined, response as never);
      expect(Object.keys(body?.messages ?? {})).toEqual(['seller-panel.identity.sign-in.title']);
      // The tag names the closed list too: a release that changes it is read again.
      const etag = signInTextsEtag('seller', 'fa', body!.version);
      expect(etag).not.toBe(signInTextsEtag('admin', 'fa', body!.version));
      expect(response.setHeader).toHaveBeenCalledWith('ETag', etag);
      expect(await controller.textsOf(anonymous(), 'fa', etag, response as never)).toBeUndefined();
      panels.failing = true;
      expect(await controller.languagesOf(anonymous(), response as never)).toEqual({
        languages: ['en'],
      });
    });
  });
});
