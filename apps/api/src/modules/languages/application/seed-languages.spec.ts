import { encodeAuditFields, err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { buildManifest, fingerprintOf } from '@mondapac/translation-kit';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { LANGUAGES_AUDIT_ACTIONS } from '../domain/audit';
import { ConfigMarketDefaultLanguage } from '../infrastructure/config-market-default-language';
import type { MarketLanguageSeed, SeededText } from './ports/language-seed';
import type { PublishGateAnswer } from './ports/publish-gate';
import type { SeedLanguagesDependencies } from './seed-languages-flow';
import { InMemoryMarketLanguages } from './testing/in-memory-market-languages';
import { InMemoryPanelLanguages, siteGateOf } from './testing/in-memory-panel-languages';
import { InMemoryTranslations } from './testing/in-memory-translations';
import { fullTranslatorAccess } from './testing/in-memory-translator-scopes';
import { RecordingLanguagesOutbox } from './testing/recording-languages-outbox';
import type { TranslationsDependencies } from './translations-dependencies';
import { AddLanguage } from './use-cases/add-language.use-case';
import { MarkPanelPagesSeen } from './use-cases/mark-panel-pages-seen.use-case';
import { ReadPanelTexts } from './use-cases/read-panel-texts.use-case';
import { RemoveLanguage } from './use-cases/remove-language.use-case';
import { SaveTranslation } from './use-cases/save-translation.use-case';
import { SeedStartingLanguages } from './use-cases/seed-starting-languages.use-case';
import { SyncPageTexts } from './use-cases/sync-page-texts.use-case';
import { SyncTranslationKeys } from './use-cases/sync-translation-keys.use-case';
import { TurnOffLanguage } from './use-cases/turn-off-language.use-case';
import { TurnOffPanelLanguage } from './use-cases/turn-off-panel-language.use-case';

// The languages that a Market starts with, in memory on both Market fixtures (ADR-0068 decision 5, amended
// 30 Dec 2026): the texts of the release go live by the owner's order and never by a person, each language is
// published once through its gate, and what a person did stays.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-30T14:00:00Z');
const CHECKED = Temporal.Instant.from('2026-12-30T12:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);
const ORDER = 'owner-order-test';

class RecordingAudit implements AuditWriter {
  readonly rows: { readonly actor: string; readonly entry: AuditEntry }[] = [];
  record(context: CallContext, entry: AuditEntry): Promise<void> {
    const definition = LANGUAGES_AUDIT_ACTIONS.find((d) => d.action === entry.action);
    if (definition === undefined) throw new Error(`audit: unknown action ${entry.action}`);
    if (!(definition.actors as readonly string[]).includes(context.actor.kind)) {
      throw new Error(`audit: ${entry.action} by ${context.actor.kind}`);
    }
    if (definition.after !== null) {
      const checked = encodeAuditFields(definition.after, entry.after, {
        isKnownPermissionKey: () => false,
      });
      if (!checked.ok) throw new Error(`audit: ${JSON.stringify(checked.error)}`);
    }
    this.rows.push({ actor: context.actor.kind, entry });
    return Promise.resolve();
  }
}

const manifestOf = (release: number, search = 'Search') =>
  buildManifest({
    site: { header: { search }, consent: { title: 'Your choice' } },
    identityMail: {},
    notifications: new Map(),
    panels: {
      admin: { nav: { home: 'Home' }, tax: { save: 'Save rate' } },
      seller: { nav: { home: 'Home' } },
    },
    release,
  });
const WORDS: Readonly<Record<string, string>> = {
  Search: 'جستجو',
  'Search again': 'جستجوی دوباره',
  'Your choice': 'انتخاب شما',
  Home: 'خانه',
  'Save rate': 'ذخیرهٔ نرخ',
  'About us': 'دربارهٔ ما',
};
const ALL_SURFACES: MarketLanguageSeed = {
  order: ORDER,
  beforeLegalPages: false,
  releaseCheck: {
    name: 'release-check-test',
    at: CHECKED,
    panels: [
      { language: 'fa', surface: 'seller-panel' },
      { language: 'fa', surface: 'admin-panel' },
    ],
  },
  languages: [{ language: 'fa', surfaces: ['site', 'seller-panel', 'admin-panel'] }],
};

describe.each([['AU'], ['ZZ']] as const)('starting languages of market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const admin = () =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ADMIN,
        sessionId: id<'Session'>(0x61),
        sellerId: null,
      }),
      'seed-admin-abcdefgh',
    );
  const system = () => testCallContext(market, 'system');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });

  let languages: InMemoryMarketLanguages;
  let panels: InMemoryPanelLanguages;
  let store: InMemoryTranslations;
  let audit: RecordingAudit;
  let outbox: RecordingLanguagesOutbox;
  let manifest: ReturnType<typeof manifestOf>;
  let seed: MarketLanguageSeed | null;
  let words: Record<string, string>;
  let siteGate: PublishGateAnswer;
  let deps: SeedLanguagesDependencies & TranslationsDependencies;

  const value = <T, E>(result: { ok: true; value: T } | { ok: false; error: E }): T => {
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const sync = async () => value(await new SyncTranslationKeys(gate, deps).execute(system(), {}));
  /** As a worker that has just started does it. */
  const run = async (context = system()) =>
    new SeedStartingLanguages(gate, deps).execute(context, {});
  const row = (key: string) => store.find(market, 'fa', key);
  const stateOf = async () => ({
    site: (await languages.find(market, 'fa'))?.state ?? null,
    seller: (await panels.find(market, 'fa', 'seller-panel'))?.state ?? null,
    admin: (await panels.find(market, 'fa', 'admin-panel'))?.state ?? null,
  });
  const history = () => languages.historyRows.get(market.marketId) ?? [];

  beforeEach(async () => {
    const clock = new FixedClock(T0);
    languages = new InMemoryMarketLanguages();
    panels = new InMemoryPanelLanguages(languages);
    store = new InMemoryTranslations();
    audit = new RecordingAudit();
    outbox = new RecordingLanguagesOutbox();
    manifest = manifestOf(100);
    seed = ALL_SURFACES;
    words = { ...WORDS };
    siteGate = { ready: true, checksLeft: 0 };
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      languages,
      panels,
      translations: store,
      defaults: new ConfigMarketDefaultLanguage(markets),
      gate: siteGateOf(() => Promise.resolve(siteGate)),
      audit,
      outbox,
      // Nobody is there to give a code.
      signOffs: { nativeReview: () => Promise.resolve(null) },
      stepUp: {
        consume: (_context: CallContext, actionKey: string) =>
          Promise.resolve(err({ code: 'second-factor.required', actionKey })),
      },
      ids: new SequenceIdGenerator(clock),
      clock,
      manifest: { current: () => manifest },
      translators: fullTranslatorAccess,
      seed: {
        forMarket: () => seed,
        texts: () => ({
          find(_key: string, fingerprint: string): SeededText | null {
            const english = Object.keys(words).find((text) => fingerprintOf(text) === fingerprint);
            return english === undefined
              ? null
              : {
                  text: words[english]!,
                  model: 'model-x',
                  run: 'run-1',
                  doubts: [],
                  review: english === 'Search',
                };
          },
        }),
      },
    } as unknown as typeof deps;
    await sync();
  });

  it('loads every text and publishes each surface once, by the order and by no person', async () => {
    expect(value(await run())).toEqual({
      outcome: 'done',
      written: 5,
      refused: 0,
      missing: 0,
      published: 3,
      unpublished: 0,
    });
    expect(await stateOf()).toEqual({
      site: 'published',
      seller: 'published',
      admin: 'published',
    });
    // Also a text that takes two people otherwise, and one on the panels' sensitive list.
    for (const key of ['header.search', 'consent.title', 'admin-panel.tax.save']) {
      expect(await row(key)).toMatchObject({
        status: 'reviewed',
        version: 2,
        authorAccountId: null,
        ai: { model: 'model-x', run: 'run-1' },
        approvedByAccountId: null,
        approvedByOrder: ORDER,
      });
    }
    expect(store.revisions.filter(({ key }) => key === 'consent.title')).toMatchObject([
      { version: 1, action: 'save', status: 'draft', changedBy: null, changedByOrder: null },
      { version: 2, action: 'approve', status: 'reviewed', changedBy: null, changedByOrder: ORDER },
    ]);
    expect(history().every(({ changedBy }) => typeof changedBy === 'object')).toBe(true);
    expect(audit.rows.every(({ actor }) => actor === 'system')).toBe(true);
    expect((await panels.find(market, 'fa', 'admin-panel'))?.pagesSeen).toEqual({
      at: CHECKED,
      by: { releaseCheck: 'release-check-test' },
    });
    // The users of the panel read the sensitive text too.
    const texts = await new ReadPanelTexts(gate, deps).execute(admin(), { language: 'fa' });
    expect(JSON.stringify(value(texts))).toContain('ذخیرهٔ نرخ');
  });

  it('flags what the release’s file asks a specialist to look at, and publishes it all the same', async () => {
    expect(value(await run())).toMatchObject({ published: 3 });
    const flagged = [...store.rows.get(market.marketId)!.values()].filter(
      (one) => one.needsHumanReview,
    );
    expect(flagged.map(({ key, status }) => [key, status])).toEqual([
      // By the rule for its key, and because the file asks for it.
      ['consent.title', 'reviewed'],
      ['header.search', 'reviewed'],
    ]);
    const publishes = audit.rows.filter(
      ({ entry }) => entry.action === 'languages.market-language.state-changed',
    );
    expect(publishes.map(({ entry }) => entry.after)).toMatchObject([{ nativeReviewed: false }]);
  });

  it('changes nothing when it runs again, also in a new process', async () => {
    value(await run());
    const before = JSON.stringify([
      store.revisions.length,
      history().length,
      audit.rows.length,
      outbox.events.length,
    ]);
    const again = value(await run());
    expect(again).toMatchObject({ outcome: 'done', written: 0, published: 0, unpublished: 0 });
    // The judge of the stored texts leaves them live too.
    await sync();
    expect(await row('consent.title')).toMatchObject({ status: 'reviewed', version: 2 });
    expect(
      JSON.stringify([
        store.revisions.length,
        history().length,
        audit.rows.length,
        outbox.events.length,
      ]),
    ).toBe(before);
  });

  it('keeps the words of a person and fills only what is missing', async () => {
    value(await new AddLanguage(gate, deps).execute(admin(), { language: 'fa' }));
    value(
      await new SaveTranslation(gate, deps).execute(admin(), {
        language: 'fa',
        key: 'header.search',
        text: 'بگرد',
        expectedVersion: 0,
      }),
    );
    expect(value(await run())).toMatchObject({ written: 4, published: 3 });
    expect(await row('header.search')).toMatchObject({ text: 'بگرد', authorAccountId: ADMIN });
  });

  it('puts the release’s text in the place of an AI draft that nobody approved', async () => {
    value(await run());
    const live = (await row('header.search'))!;
    const draft = { ...live, status: 'draft' as const, approvedByOrder: null, text: 'پیش‌نویس' };
    store.rows.get(market.marketId)!.set('fa\u0000header.search', draft);
    // Published already: a draft that came in since is a person's to approve.
    expect(value(await run())).toMatchObject({ written: 0 });
    languages.rows.set(market.marketId, [
      { ...languages.rows.get(market.marketId)![0]!, state: 'draft', firstPublishedAt: null },
    ]);
    expect(value(await run())).toMatchObject({ written: 1, published: 1 });
    expect(await row('header.search')).toMatchObject({ text: 'جستجو', status: 'reviewed' });
  });

  it('makes the same waiting words live and keeps the flag a person took away', async () => {
    value(await run());
    const live = (await row('header.search'))!;
    expect(live.needsHumanReview).toBe(true);
    const later = T0.add({ hours: 1 });
    store.rows.get(market.marketId)!.set('fa\u0000header.search', {
      ...live,
      status: 'draft',
      approvedByOrder: null,
      needsHumanReview: false,
      ai: { ...live.ai!, note: 'Read twice' },
      // Saved by a node whose clock runs ahead.
      createdAt: later,
      updatedAt: later,
    });
    languages.rows.set(market.marketId, [
      { ...languages.rows.get(market.marketId)![0]!, state: 'draft', firstPublishedAt: null },
    ]);
    expect(value(await run())).toMatchObject({ written: 1, published: 1 });
    expect(await row('header.search')).toMatchObject({
      status: 'reviewed',
      needsHumanReview: false,
      ai: { note: 'Read twice' },
      updatedAt: later,
    });
  });

  it('brings the new text of a release whose English moved, on a published language too', async () => {
    value(await run());
    manifest = manifestOf(200, 'Search again');
    expect(value(await run())).toMatchObject({ outcome: 'waiting', written: 0 });
    await sync();
    expect((await row('header.search'))?.status).toBe('changed');
    expect(value(await run())).toMatchObject({ outcome: 'done', written: 1, published: 0 });
    expect(await row('header.search')).toMatchObject({ text: 'جستجوی دوباره', status: 'reviewed' });
  });

  it('never brings back what a person turned off or removed', async () => {
    value(await run());
    value(
      await new TurnOffLanguage(gate, deps).execute(admin(), {
        language: 'fa',
        expectedVersion: 2,
        reason: 'A wrong text',
      }),
    );
    value(
      await new TurnOffPanelLanguage(gate, deps).execute(admin(), {
        language: 'fa',
        surface: 'seller-panel',
        expectedVersion: 2,
        reason: 'A wrong text',
      }),
    );
    expect(value(await run())).toMatchObject({ published: 0, unpublished: 0, written: 0 });
    expect(await stateOf()).toEqual({
      site: 'turned-off',
      seller: 'turned-off',
      admin: 'published',
    });
  });

  it('does not add a language again that a person removed', async () => {
    value(await new AddLanguage(gate, deps).execute(admin(), { language: 'fa' }));
    value(
      await new RemoveLanguage(gate, deps).execute(admin(), { language: 'fa', expectedVersion: 1 }),
    );
    expect(value(await run())).toMatchObject({ outcome: 'done', written: 0, published: 0 });
    expect(await languages.find(market, 'fa')).toBeNull();
  });

  it('leaves the publishing of a language that a person removed and added again to them', async () => {
    const add = async () =>
      value(await new AddLanguage(gate, deps).execute(admin(), { language: 'fa' }));
    await add();
    value(
      await new RemoveLanguage(gate, deps).execute(admin(), { language: 'fa', expectedVersion: 1 }),
    );
    await add();
    expect(value(await run())).toMatchObject({ outcome: 'done', written: 0, published: 0 });
    expect(await stateOf()).toEqual({ site: 'draft', seller: null, admin: null });
  });

  it('does not tick a panel again after an admin took the look back', async () => {
    siteGate = { ready: false, checksLeft: 2 };
    delete words['Save rate'];
    value(await run());
    const panel = (await panels.find(market, 'fa', 'admin-panel'))!;
    expect(panel.pagesSeen).not.toBeNull();
    value(
      await new MarkPanelPagesSeen(gate, deps).execute(admin(), {
        language: 'fa',
        surface: 'admin-panel',
        seen: false,
        expectedVersion: panel.version,
      }),
    );
    words['Save rate'] = WORDS['Save rate']!;
    expect(value(await run())).toMatchObject({ written: 1, published: 0 });
    expect(await panels.find(market, 'fa', 'admin-panel')).toMatchObject({
      state: 'draft',
      pagesSeen: null,
    });
  });

  it('does not publish what an admin published and turned off while the texts were loaded', async () => {
    const insert = store.insertSeeded.bind(store);
    store.insertSeeded = async (...args) => {
      const [first, ...rest] = languages.rows.get(market.marketId)!;
      languages.rows.set(market.marketId, [{ ...first!, state: 'turned-off' }, ...rest]);
      return insert(...args);
    };
    expect(value(await run())).toMatchObject({ unpublished: 1 });
    expect((await stateOf()).site).toBe('turned-off');
  });

  it('does not publish a language that was removed and added again while the texts were loaded', async () => {
    const insert = store.insertSeeded.bind(store);
    store.insertSeeded = async (...args) => {
      const [first, ...rest] = languages.rows.get(market.marketId)!;
      const again = '01a2c7ae-0000-7000-8000-000000000001' as Id<'MarketLanguage'>;
      languages.rows.set(market.marketId, [{ ...first!, id: again }, ...rest]);
      return insert(...args);
    };
    expect((await run()).ok).toBe(true);
    expect((await stateOf()).site).toBe('draft');
  });

  it('goes live before the legal pages only when the owner said so, and records it', async () => {
    siteGate = { ready: false, checksLeft: 1, onlyLegalPagesLeft: true };
    const site = async () => (await languages.find(market, 'fa'))?.state;
    value(await run());
    expect(await site()).toBe('draft');
    seed = { ...seed!, beforeLegalPages: true };
    // Anything else that is left still keeps the language back.
    siteGate = { ready: false, checksLeft: 1, onlyLegalPagesLeft: false };
    value(await run());
    expect(await site()).toBe('draft');
    siteGate = { ready: false, checksLeft: 1, onlyLegalPagesLeft: true };
    value(await run());
    expect(await site()).toBe('published');
    expect(
      audit.rows.find(({ entry }) => entry.action === 'languages.market-language.state-changed')
        ?.entry.after,
    ).toMatchObject({ state: 'published', legalPagesSigned: false });
  });

  it('publishes nothing behind a gate that is not green, and tries again', async () => {
    siteGate = { ready: false, checksLeft: 2 };
    delete words['Save rate'];
    expect(value(await run())).toMatchObject({ missing: 1, published: 1, unpublished: 2 });
    expect(await stateOf()).toMatchObject({ site: 'draft', seller: 'published', admin: 'draft' });
    siteGate = { ready: true, checksLeft: 0 };
    words['Save rate'] = WORDS['Save rate']!;
    expect(value(await run())).toMatchObject({ written: 1, published: 2, unpublished: 0 });
  });

  it('publishes no panel whose pages nobody looked at', async () => {
    seed = { ...ALL_SURFACES, releaseCheck: null };
    expect(value(await run())).toMatchObject({ published: 1, unpublished: 2 });
    expect(await stateOf()).toEqual({ site: 'published', seller: null, admin: null });
  });

  it('refuses a text that says more than its English', async () => {
    words['Search'] = 'جستجوی گوشت حلال';
    expect(value(await run())).toMatchObject({ refused: 1, written: 4 });
    expect(await row('header.search')).toBeNull();
  });

  it('fills a page that an admin publishes later, in the same process', async () => {
    const worker = new SeedStartingLanguages(gate, deps);
    value(await worker.execute(system(), {}));
    value(
      await new SyncPageTexts(gate, deps).execute(system(), {
        prefix: 'page.about.',
        texts: [{ key: 'page.about.b0', english: 'About us' }],
      }),
    );
    expect(value(await worker.execute(system(), {}))).toMatchObject({ written: 1 });
    expect(await row('page.about.b0')).toMatchObject({ status: 'reviewed', text: 'دربارهٔ ما' });
  });

  it('does nothing for a Market without a seed, and is not an admin’s to run', async () => {
    seed = null;
    expect(value(await run())).toMatchObject({ outcome: 'none' });
    expect(await run(admin())).toEqual(err({ code: 'access.denied' }));
    expect(ok(await languages.list(market))).toEqual(ok([]));
  });
});
