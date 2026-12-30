import { encodeAuditFields, err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { StepUpProofConsumer } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { LANGUAGES_AUDIT_ACTIONS } from '../domain/audit';
import { parseReason } from '../domain/market-language';
import { SUPPORTED_LANGUAGE_CODES } from '../domain/supported-languages';
import { ConfigMarketDefaultLanguage } from '../infrastructure/config-market-default-language';
import type { ReadPageTexts } from './use-cases/read-page-texts.use-case';
import type { ReadReviewedPageKeys } from './use-cases/read-reviewed-page-keys.use-case';
import type { SyncPageTexts } from './use-cases/sync-page-texts.use-case';
import { LanguagesFacadeImplementation } from '../presentation/languages.facade';
import type { LanguagesDependencies } from './languages-dependencies';
import type { PublishGateAnswer } from './ports/publish-gate';
import { InMemoryMarketLanguages } from './testing/in-memory-market-languages';
import { InMemorySignOffs } from './testing/in-memory-sign-offs';
import { InMemoryPanelLanguages, siteGateOf } from './testing/in-memory-panel-languages';
import { RecordingLanguagesOutbox } from './testing/recording-languages-outbox';
import { AddLanguage } from './use-cases/add-language.use-case';
import { PublishLanguage } from './use-cases/publish-language.use-case';
import type { ReadMailCatalogue } from './use-cases/read-mail-catalogue.use-case';
import type { ReadTranslationCatalogue } from './use-cases/read-translation-catalogue.use-case';
import { ReadContentLanguages } from './use-cases/read-content-languages.use-case';
import { ReadMarketLanguages } from './use-cases/read-market-languages.use-case';
import { RemoveLanguage } from './use-cases/remove-language.use-case';
import { TurnOffLanguage } from './use-cases/turn-off-language.use-case';
import { ViewLanguageHistory } from './use-cases/view-language-history.use-case';
import { ViewMarketLanguages } from './use-cases/view-market-languages.use-case';

// The Market's buyer languages in memory on both Market fixtures (ADR-0057 decisions 5 to 7): add
// a Draft, publish only with a green gate and a fresh two-step code, turn off with a reason and no
// code, remove a Draft never published; a stale version, an acting-as session and a non-admin are
// refused; the facade answers the default language when the store cannot be read.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-06T02:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);

class RecordingAudit implements AuditWriter {
  readonly rows: AuditEntry[] = [];
  record(context: CallContext, entry: AuditEntry): Promise<void> {
    const definition = LANGUAGES_AUDIT_ACTIONS.find((d) => d.action === entry.action);
    if (definition === undefined) throw new Error(`audit: unknown action ${entry.action}`);
    if (!definition.actors.includes(context.actor.kind)) throw new Error('audit: actor');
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

describe.each([['AU'], ['ZZ']] as const)('buyer languages of market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const defaultLanguage = markets.get(market.marketId).defaultLocale;
  const admin = (population: 'admin' | 'seller' | 'customer' = 'admin') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: ADMIN,
        sessionId: id<'Session'>(0x61),
        sellerId: population === 'seller' ? id<'Seller'>(0x51) : null,
      }),
      `lang-${population}-abcd`,
    );
  const actingAs = (context: CallContext) =>
    ({
      ...context,
      actor: { ...context.actor, actingAs: { adminAccountId: ADMIN } },
    }) as unknown as CallContext;
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });

  let store: InMemoryMarketLanguages;
  let audit: RecordingAudit;
  let outbox: RecordingLanguagesOutbox;
  let gateAnswer: PublishGateAnswer;
  let proofLeft: boolean;
  let spent: string[];
  let deps: LanguagesDependencies;
  let signOffs: InMemorySignOffs;

  const stepUp: StepUpProofConsumer = {
    consume: (_context, actionKey) => {
      if (!proofLeft) return Promise.resolve(err({ code: 'second-factor.required', actionKey }));
      spent.push(actionKey);
      return Promise.resolve(ok({ sessionId: id<'Session'>(0x61), verifiedAt: T0 }));
    },
  };

  beforeEach(() => {
    const clock = new FixedClock(T0);
    store = new InMemoryMarketLanguages();
    signOffs = new InMemorySignOffs();
    audit = new RecordingAudit();
    outbox = new RecordingLanguagesOutbox();
    gateAnswer = { ready: true, checksLeft: 0 };
    proofLeft = true;
    spent = [];
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      languages: store,
      panels: new InMemoryPanelLanguages(store),
      defaults: new ConfigMarketDefaultLanguage(markets),
      gate: siteGateOf(() => Promise.resolve(gateAnswer)),
      signOffs,
      audit,
      outbox,
      stepUp,
      ids: new SequenceIdGenerator(clock),
      clock,
    };
  });

  const signNative = async (reviewer: Id<'Account'>) => {
    const row = (await store.find(market, 'fa'))!;
    await signOffs.addNativeReview(market, {
      id: id<'NativeReview'>(0x71),
      languageId: row.id,
      language: 'fa',
      reviewer,
      signedAt: T0,
    });
  };
  const add = (language: unknown, context = admin()) =>
    new AddLanguage(gate, deps).execute(context, { language });
  const publish = (language: string, expectedVersion: unknown, context = admin()) =>
    new PublishLanguage(gate, deps).execute(context, {
      language,
      expectedVersion,
      withoutNativeReview: true,
    });
  const turnOff = (
    language: string,
    expectedVersion: unknown,
    reason: unknown,
    context = admin(),
  ) => new TurnOffLanguage(gate, deps).execute(context, { language, expectedVersion, reason });
  const remove = (language: string, expectedVersion: unknown, context = admin()) =>
    new RemoveLanguage(gate, deps).execute(context, { language, expectedVersion });
  const view = () => new ViewMarketLanguages(gate, deps).execute(admin(), {});
  const facade = () =>
    new LanguagesFacadeImplementation(
      new ReadMarketLanguages(gate, deps),
      new ConfigMarketDefaultLanguage(markets),
      { execute: () => Promise.resolve(ok(null)) } as unknown as ReadTranslationCatalogue,
      { execute: () => Promise.resolve(ok(null)) } as unknown as ReadMailCatalogue,
      {
        sync: { execute: () => Promise.resolve(ok({})) } as unknown as SyncPageTexts,
        read: { execute: () => Promise.resolve(ok(null)) } as unknown as ReadPageTexts,
        reviewed: { execute: () => Promise.resolve(ok(null)) } as unknown as ReadReviewedPageKeys,
      },
      {} as ConstructorParameters<typeof LanguagesFacadeImplementation>[5],
    );

  it('starts with the default language alone, always Published, and the registry to add', async () => {
    const result = await view();
    if (!result.ok) throw new Error(result.error.code);
    expect(result.value.defaultLanguage).toBe(defaultLanguage);
    expect(result.value.languages).toEqual([
      expect.objectContaining<Record<string, unknown>>({
        code: defaultLanguage,
        state: 'published',
        isDefault: true,
      }),
    ]);
    expect(result.value.addable.map((entry) => entry.code)).toEqual(
      SUPPORTED_LANGUAGE_CODES.filter((language) => language !== defaultLanguage),
    );
  });

  it('adds, lists and reads the history of every language of the registry', async () => {
    const others = SUPPORTED_LANGUAGE_CODES.filter((language) => language !== defaultLanguage);
    for (const language of others) {
      expect(await add(language)).toMatchObject({
        ok: true,
        value: { language: { code: language, state: 'draft', version: 1 } },
      });
      expect(
        await new ViewLanguageHistory(gate, deps).execute(admin(), { language }),
      ).toMatchObject({ ok: true, value: [expect.objectContaining({ toState: 'draft' })] });
    }
    const result = await view();
    if (!result.ok) throw new Error(result.error.code);
    expect(result.value.languages.map((entry) => entry.code)).toEqual([defaultLanguage, ...others]);
    expect(result.value.addable).toEqual([]);
    expect(audit.rows.map((row) => row.after)).toEqual(
      others.map((language) => expect.objectContaining({ language }) as unknown),
    );
  });

  it('refuses Tagalog: Filipino is `fil` only', async () => {
    expect(await add('tl')).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
  });

  it('adds a Draft with history, audit and event, and refuses it twice or the default', async () => {
    const added = await add('fa');
    expect(added).toMatchObject({
      ok: true,
      value: {
        language: {
          code: 'fa',
          state: 'draft',
          version: 1,
        },
      },
    });
    expect(await add('fa')).toEqual({ ok: false, error: { code: 'languages.conflict' } });
    expect(await add(defaultLanguage)).toEqual({
      ok: false,
      error: {
        code: 'validation.failed',
        fields: [{ path: 'language', code: 'default-language' }],
      },
    });
    expect(await add('xx')).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'language', code: 'value' }] },
    });
    expect(outbox.events.map((event) => [event.type, event.payload, event.marketId])).toEqual([
      ['languages.language-added.v1', { language: 'fa' }, code],
    ]);
    expect(audit.rows.map((row) => row.action)).toEqual(['languages.market-language.added']);
    expect(store.historyRows.get(code)).toEqual([
      expect.objectContaining<Record<string, unknown>>({
        fromState: null,
        toState: 'draft',
        version: 1,
        changedBy: ADMIN,
      }),
    ]);
  });

  it('publishes only with a green gate, spending the code after the version check', async () => {
    await add('ar');
    gateAnswer = { ready: false, checksLeft: 4 };
    expect(await publish('ar', 1)).toEqual({
      ok: false,
      error: { code: 'languages.gate-not-ready', checksLeft: 4 },
    });
    gateAnswer = { ready: true, checksLeft: 0 };
    expect(await publish('ar', 7)).toEqual({ ok: false, error: { code: 'languages.conflict' } });
    proofLeft = false;
    expect(await publish('ar', 1)).toEqual({
      ok: false,
      error: { code: 'second-factor.required', actionKey: 'languages.language.publish' },
    });
    expect(spent).toEqual([]);
    proofLeft = true;
    const published = await publish('ar', 1);
    expect(published).toMatchObject({
      ok: true,
      value: {
        language: {
          state: 'published',
          version: 2,
          everPublished: true,
        },
      },
    });
    expect(spent).toEqual(['languages.language.publish']);
    expect(await publish('ar', 2)).toEqual({
      ok: false,
      error: { code: 'languages.state-invalid' },
    });
    expect(outbox.events.map((event) => event.type)).toEqual([
      'languages.language-added.v1',
      'languages.language-published.v1',
    ]);
  });

  it('fails closed when the gate cannot answer, and spends no code', async () => {
    await add('fa');
    deps = { ...deps, gate: siteGateOf(() => Promise.reject(new Error('down'))) };
    expect(await publish('fa', 1)).toEqual({
      ok: false,
      error: { code: 'languages.gate-not-ready', checksLeft: 1 },
    });
    expect(spent).toEqual([]);
  });

  it('refuses the native reviewer of the language as its publisher, before any code is spent', async () => {
    await add('fa');
    gateAnswer = { ready: true, checksLeft: 0, nativeReviewer: ADMIN };
    expect(await publish('fa', 1)).toEqual({
      ok: false,
      error: { code: 'languages.native-reviewer-cannot-publish' },
    });
    expect(spent).toEqual([]);
    // The gate answered before the review was signed: the publish reads it again in its own unit.
    gateAnswer = { ready: true, checksLeft: 0 };
    await signNative(ADMIN);
    expect(await publish('fa', 1)).toEqual({
      ok: false,
      error: { code: 'languages.native-reviewer-cannot-publish' },
    });
    expect(spent).toEqual([]);
    signOffs.native.clear();
    await signNative(id<'Account'>(0xbe));
    gateAnswer = { ready: true, checksLeft: 0, nativeReviewer: id<'Account'>(0xbe) };
    expect(await publish('fa', 1)).toMatchObject({ ok: true });
    expect(audit.rows.at(-1)?.after).toMatchObject({ state: 'published', nativeReviewed: true });
  });

  it('publishes without a native review only when the admin says so, and keeps that', async () => {
    await add('fa');
    const without = (withoutNativeReview?: unknown) =>
      new PublishLanguage(gate, deps).execute(admin(), {
        language: 'fa',
        expectedVersion: 1,
        withoutNativeReview,
      });
    for (const nativeReviewer of [undefined, null]) {
      gateAnswer = { ready: true, checksLeft: 0, nativeReviewer };
      for (const said of [undefined, false]) {
        expect(await without(said)).toEqual({
          ok: false,
          error: { code: 'languages.native-review-missing' },
        });
      }
    }
    expect(await without('yes')).toMatchObject({ error: { code: 'validation.failed' } });
    expect(spent).toEqual([]);
    expect(await without(true)).toMatchObject({ ok: true });
    expect(audit.rows.at(-1)?.after).toMatchObject({ state: 'published', nativeReviewed: false });
  });

  it('keeps the legal pages required for an admin, whatever the gate says beside it', async () => {
    await add('fa');
    gateAnswer = { ready: false, checksLeft: 1, onlyLegalPagesLeft: true, nativeReviewer: null };
    expect(
      await new PublishLanguage(gate, deps).execute(admin(), {
        language: 'fa',
        expectedVersion: 1,
        withoutNativeReview: true,
        beforeLegalPages: true,
      } as never),
    ).toEqual({ ok: false, error: { code: 'languages.gate-not-ready', checksLeft: 1 } });
  });

  it('turns a published language off with a reason and no code, and publishes it again', async () => {
    await add('fa');
    await publish('fa', 1);
    spent = [];
    expect(await turnOff('fa', 2, '  ')).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'reason', code: 'value' }] },
    });
    const off = await turnOff('fa', 2, ' Wrong halal wording on the cart page ');
    expect(off).toMatchObject({
      ok: true,
      value: {
        language: {
          state: 'turned-off',
          version: 3,
        },
      },
    });
    expect(spent).toEqual([]);
    const history = await new ViewLanguageHistory(gate, deps).execute(admin(), { language: 'fa' });
    if (!history.ok) throw new Error(history.error.code);
    expect(history.value[0]).toEqual(
      expect.objectContaining<Record<string, unknown>>({
        fromState: 'published',
        toState: 'turned-off',
        reason: 'Wrong halal wording on the cart page',
      }),
    );
    expect(await turnOff('fa', 3, 'again')).toEqual({
      ok: false,
      error: { code: 'languages.state-invalid' },
    });
    expect(await publish('fa', 3)).toMatchObject({
      ok: true,
      value: {
        language: {
          state: 'published',
          version: 4,
        },
      },
    });
    expect(outbox.events.map((event) => event.type)).toEqual([
      'languages.language-added.v1',
      'languages.language-published.v1',
      'languages.language-turned-off.v1',
      'languages.language-published.v1',
    ]);
  });

  it('removes only a Draft never published, keeping its history; it can be added again', async () => {
    await add('fa');
    expect(await remove('fa', 1)).toEqual({ ok: true, value: { language: null } });
    expect(await remove('fa', 1)).toEqual({ ok: false, error: { code: 'languages.not-found' } });
    await add('fa');
    await publish('fa', 1);
    await turnOff('fa', 2, 'Translation not ready');
    expect(await remove('fa', 3)).toEqual({
      ok: false,
      error: { code: 'languages.state-invalid' },
    });
    const history = await new ViewLanguageHistory(gate, deps).execute(admin(), { language: 'fa' });
    if (!history.ok) throw new Error(history.error.code);
    expect(history.value.map((row) => row.toState)).toEqual([
      'turned-off',
      'published',
      'draft',
      'removed',
      'draft',
    ]);
  });

  it('refuses every change in acting-as, from a seller or a customer, and never the default', async () => {
    for (const context of [actingAs(admin()), admin('seller'), admin('customer')]) {
      expect(await add('fa', context)).toEqual({ ok: false, error: { code: 'access.denied' } });
    }
    await add('fa');
    await publish('fa', 1);
    expect(await turnOff('fa', 2, 'reason', actingAs(admin()))).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
    // English is the AU default (never a row) and a language ZZ never added.
    expect(await turnOff('en', 1, 'reason')).toEqual({
      ok: false,
      error: { code: 'languages.not-found' },
    });
  });

  it('names every language of the Market for an admin page, and never a shorter list', async () => {
    await add('ar');
    await publish('ar', 1);
    await turnOff('ar', 2, 'Not ready');
    const writable = [defaultLanguage, 'fa'];
    const read = (context = admin(), unitOfWork = deps.unitOfWork) =>
      new ReadContentLanguages(gate, {
        ...deps,
        unitOfWork,
        locales: { writable: () => writable },
      }).execute(context);
    const answer = await read();
    if (!answer.ok) throw new Error(answer.error.code);
    expect(answer.value.map(({ code: language, state }) => [language, state])).toEqual([
      [defaultLanguage, 'published'],
      // Listed by the Market file only: no row yet, so a Draft.
      ['fa', 'draft'],
      ['ar', 'turned-off'],
    ]);
    expect(answer.value[1]).toEqual({
      code: 'fa',
      nativeName: 'فارسی',
      englishName: 'Persian',
      direction: 'rtl',
      state: 'draft',
      isDefault: false,
      writable: true,
    });
    expect(answer.value[2]).toMatchObject({ direction: 'rtl', writable: false });
    for (const population of ['seller', 'customer'] as const) {
      expect(await read(admin(population))).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
    }
    const broken = {
      run: () => Promise.reject(new Error('down')),
    } as unknown as LanguagesDependencies['unitOfWork'];
    expect(await read(admin(), broken)).toEqual({
      ok: false,
      error: { code: 'access.unavailable' },
    });
  });

  it('answers the facade: default first, Published to choose, Draft and Published to write', async () => {
    const languages = facade();
    const anonymous = testCallContext(market, 'anonymous');
    expect(await languages.publishedLanguages(anonymous)).toEqual([defaultLanguage]);
    await add('ar');
    await add('fa');
    await publish('fa', 1);
    expect(await languages.publishedLanguages(admin('customer'))).toEqual([defaultLanguage, 'fa']);
    expect(await languages.writableLanguages(admin())).toEqual([defaultLanguage, 'fa', 'ar']);
    store.failing = true;
    expect(await languages.publishedLanguages(anonymous)).toEqual([defaultLanguage]);
    // The system actor is not admitted by the rule: the safe value too.
    store.failing = false;
    expect(await languages.writableLanguages(testCallContext(market, 'system'))).toEqual([
      defaultLanguage,
    ]);
  });
});

describe('a turn-off reason', () => {
  it('is trimmed, 1 to 500 characters, with no control or bidi-control characters', () => {
    expect(parseReason('  ok  ')).toBe('ok');
    expect(parseReason('')).toBeNull();
    expect(parseReason('x'.repeat(501))).toBeNull();
    expect(parseReason('x'.repeat(500))).toHaveLength(500);
    expect(parseReason('bad ‮ text')).toBeNull();
    expect(parseReason('bad \u0007 text')).toBeNull();
    expect(parseReason('bad \u200F text')).toBeNull();
    expect(parseReason('bad \u061C text')).toBeNull();
    // ZWNJ is part of Persian spelling.
    expect(parseReason('می\u200Cخواهم')).toBe('می\u200Cخواهم');
    expect(parseReason(42)).toBeNull();
  });
});
