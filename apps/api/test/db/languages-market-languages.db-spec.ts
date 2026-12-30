import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, IdGenerator, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { LanguagesDependencies } from '../../src/modules/languages/application/languages-dependencies';
import type { PanelLanguagesDependencies } from '../../src/modules/languages/application/panel-languages-dependencies';
import type { PanelLanguageRecord } from '../../src/modules/languages/application/ports/panel-language.repository';
import type { TranslatorScopeRecord } from '../../src/modules/languages/application/ports/translator-scope.repository';
import { MarkPanelPagesSeen } from '../../src/modules/languages/application/use-cases/mark-panel-pages-seen.use-case';
import type { PanelSurface } from '../../src/modules/languages/domain/surfaces';
import { PrismaTranslatorScopeRepository } from '../../src/modules/languages/infrastructure/prisma-translator-scope.repository';
import {
  addLanguage,
  changeLanguageState,
} from '../../src/modules/languages/application/languages-flow';
import { markPanelPagesSeen } from '../../src/modules/languages/application/panel-languages-flow';
import { AddLanguage } from '../../src/modules/languages/application/use-cases/add-language.use-case';
import { PublishLanguage } from '../../src/modules/languages/application/use-cases/publish-language.use-case';
import { ReadMarketLanguages } from '../../src/modules/languages/application/use-cases/read-market-languages.use-case';
import { RemoveLanguage } from '../../src/modules/languages/application/use-cases/remove-language.use-case';
import { TurnOffLanguage } from '../../src/modules/languages/application/use-cases/turn-off-language.use-case';
import { ViewLanguageHistory } from '../../src/modules/languages/application/use-cases/view-language-history.use-case';
import { LANGUAGES_EVENTS } from '../../src/modules/languages/domain/events';
import { SUPPORTED_LANGUAGE_CODES } from '../../src/modules/languages';
import { ConfigMarketDefaultLanguage } from '../../src/modules/languages/infrastructure/config-market-default-language';
import { siteGateOf } from '../../src/modules/languages/application/testing/in-memory-panel-languages';
import { PrismaSignOffRepository } from '../../src/modules/languages/infrastructure/prisma-sign-off.repository';
import { PrismaPanelLanguageRepository } from '../../src/modules/languages/infrastructure/prisma-panel-language.repository';
import { PrismaMarketLanguageRepository } from '../../src/modules/languages/infrastructure/prisma-market-language.repository';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { EventCatalogue } from '../../src/platform/events/event-catalogue';
import { NO_PERMISSION_KEYS, type OutboxWriter } from '../../src/platform/events/outbox-writer';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { PrismaOutboxWriterFactory } from '../../src/platform/persistence/outbox/prisma-outbox-writer';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  modelMap,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The Market languages store as the application role, in both Market fixtures (ADR-0057, build
// phase 3): the real use cases on the real unit of work write the row, its insert-only history and
// one event per change, never read across Markets, and let one of two concurrent adds win. The
// CHECKs refuse an unknown state and a turn-off without a reason; the trigger keeps a published
// language from being deleted and its first publish from changing. Only this file writes the
// languages tables; the tests of one Market run in order (`fa`, then `ar`).

const T0 = Temporal.Instant.from('2026-12-06T02:00:00Z');
const CHECK = '23514';
const RESTRICT = '23001';
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

function languagesOutbox(db: Persistence, ids: IdGenerator): OutboxWriter {
  const catalogue = new EventCatalogue();
  catalogue.register('languages', LANGUAGES_EVENTS);
  catalogue.seal();
  return new PrismaOutboxWriterFactory(
    modelMap,
    db.service,
    catalogue,
    ids,
    NO_PERMISSION_KEYS,
  ).forModule('languages');
}

describe.each(TEST_MARKETS)('Market languages store in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  let db: Persistence;
  let sql: Client;
  let deps: LanguagesDependencies;

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    deps = {
      unitOfWork: db.unitOfWork,
      languages: new PrismaMarketLanguageRepository(db.service),
      panels: new PrismaPanelLanguageRepository(db.service),
      defaults: new ConfigMarketDefaultLanguage(markets),
      gate: siteGateOf(() => Promise.resolve({ ready: true, checksLeft: 0 })),
      signOffs: new PrismaSignOffRepository(db.service),
      audit: { record: () => Promise.resolve() },
      outbox: languagesOutbox(db, ids),
      stepUp: {
        consume: () => Promise.resolve(ok({ sessionId: ids.next<'Session'>(), verifiedAt: T0 })),
      },
      ids,
      clock,
    };
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  const admin = (target: MarketContext): CallContext =>
    testCallContext(
      target,
      testAuthenticatedActor(target, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
      'lang-db-abcd',
    );
  const read = (target: MarketContext, scope: 'published' | 'writable') =>
    new ReadMarketLanguages(gate, deps).execute(testCallContext(target, 'anonymous'), { scope });

  it('writes the row, its history and one event per change, scoped to the Market', async () => {
    const context = admin(market);
    const defaultLanguage = markets.get(market.marketId).defaultLocale;
    expect(await new AddLanguage(gate, deps).execute(context, { language: 'fa' })).toMatchObject({
      ok: true,
    });
    clock.advance(Temporal.Duration.from({ seconds: 1 }));
    expect(
      await new PublishLanguage(gate, deps).execute(context, {
        language: 'fa',
        expectedVersion: 1,
        withoutNativeReview: true,
      }),
    ).toMatchObject({ ok: true, value: { language: { state: 'published', version: 2 } } });
    clock.advance(Temporal.Duration.from({ seconds: 1 }));
    expect(
      await new TurnOffLanguage(gate, deps).execute(context, {
        language: 'fa',
        expectedVersion: 2,
        reason: 'Offensive wording found',
      }),
    ).toMatchObject({ ok: true, value: { language: { state: 'turned-off', version: 3 } } });

    expect(await read(market, 'writable')).toEqual({ ok: true, value: [defaultLanguage] });
    // The other Market never sees this Market's languages.
    const elsewhere = await read(other, 'writable');
    expect(elsewhere.ok && elsewhere.value).not.toContain('fa');
    const history = await new ViewLanguageHistory(gate, deps).execute(context, { language: 'fa' });
    expect(history.ok && history.value.map((row) => [row.toState, row.reason])).toEqual([
      ['turned-off', 'Offensive wording found'],
      ['published', null],
      ['draft', null],
    ]);
    const events = await sql.query<{ type: string; aggregate_version: number; payload: unknown }>(
      `SELECT type, aggregate_version, payload FROM languages.outbox
        WHERE market_id = $1 AND aggregate_id = (
          SELECT language_id FROM languages.market_language_history
           WHERE market_id = $1 AND language = 'fa' ORDER BY changed_at DESC LIMIT 1)
        ORDER BY aggregate_version`,
      [market.marketId],
    );
    expect(events.rows).toEqual([
      { type: 'languages.language-added.v1', aggregate_version: 1, payload: { language: 'fa' } },
      {
        type: 'languages.language-published.v1',
        aggregate_version: 2,
        payload: { language: 'fa' },
      },
      {
        type: 'languages.language-turned-off.v1',
        aggregate_version: 3,
        payload: { language: 'fa' },
      },
    ]);

    // The first publish stays and a published language is never deleted, even by hand.
    await expect(
      sql.query(
        `UPDATE languages.market_languages SET first_published_at = now() WHERE market_id = $1`,
        [market.marketId],
      ),
    ).rejects.toMatchObject({ code: RESTRICT });
    await expect(
      sql.query(`DELETE FROM languages.market_languages WHERE market_id = $1`, [market.marketId]),
    ).rejects.toMatchObject({ code: RESTRICT });
    // A Draft never published may be removed; its history stays.
    await new AddLanguage(gate, deps).execute(context, { language: 'ar' });
    expect(
      await new RemoveLanguage(gate, deps).execute(context, { language: 'ar', expectedVersion: 1 }),
    ).toEqual({ ok: true, value: { language: null } });
  });

  it('lets exactly one of two concurrent adds win and refuses a stale publish', async () => {
    const results = await Promise.all([
      new AddLanguage(gate, deps).execute(admin(market), { language: 'ar' }),
      new AddLanguage(gate, deps).execute(admin(market), { language: 'ar' }),
    ]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toEqual([
      { ok: false, error: { code: 'languages.conflict' } },
    ]);
    expect(
      await new PublishLanguage(gate, deps).execute(admin(market), {
        language: 'ar',
        expectedVersion: 5,
        withoutNativeReview: true,
      }),
    ).toEqual({ ok: false, error: { code: 'languages.conflict' } });
  });

  it('stores every language of the registry, the three-letter one too (ADR-0068)', async () => {
    const context = admin(market);
    const present = await read(market, 'writable');
    const taken = present.ok ? present.value : [];
    for (const language of SUPPORTED_LANGUAGE_CODES) {
      if (taken.includes(language) || language === 'fa' || language === 'ar') continue;
      expect(await new AddLanguage(gate, deps).execute(context, { language })).toMatchObject({
        ok: true,
        value: { language: { code: language, state: 'draft' } },
      });
      expect(
        await new RemoveLanguage(gate, deps).execute(context, { language, expectedVersion: 1 }),
      ).toEqual({ ok: true, value: { language: null } });
    }
  });

  it('adds and publishes a language by the owner’s order, with no person’s name (CHECKs)', async () => {
    const system = testCallContext(market, 'system');
    const order = { ownerOrder: 'owner-order-test' };
    const language = 'ko';
    const panels = deps as PanelLanguagesDependencies;
    expect(await addLanguage(deps, system, { language })).toMatchObject({ ok: false });
    expect(await addLanguage(deps, system, { language }, order)).toMatchObject({ ok: true });
    const panel = { language, surface: 'seller-panel' };
    expect(
      await markPanelPagesSeen(
        panels,
        system,
        { ...panel, seen: true, expectedVersion: 0 },
        { ...order, check: { at: T0, by: { releaseCheck: 'release-check-test' } } },
      ),
    ).toMatchObject({ ok: true });
    expect(
      await changeLanguageState(
        deps,
        system,
        'publish',
        { language, expectedVersion: 1, withoutNativeReview: true },
        order,
      ),
    ).toMatchObject({ ok: true, value: { language: { state: 'published', version: 2 } } });
    const site = await sql.query(
      `SELECT added_by_account_id, added_by_order, updated_by_account_id, updated_by_order
         FROM languages.market_languages WHERE market_id = $1 AND language = $2`,
      [market.marketId, language],
    );
    // Every spec file shares this database, and a published language asks for its texts everywhere
    // (a certification type's, for example): it goes off again at once, as in the first test.
    expect(
      await new TurnOffLanguage(gate, deps).execute(admin(market), {
        language,
        expectedVersion: 2,
        reason: 'End of the test',
      }),
    ).toMatchObject({ ok: true, value: { language: { state: 'turned-off' } } });
    expect(site.rows).toEqual([
      {
        added_by_account_id: null,
        added_by_order: 'owner-order-test',
        updated_by_account_id: null,
        updated_by_order: 'owner-order-test',
      },
    ]);
    const seen = await sql.query(
      `SELECT pages_seen_by_account_id, pages_seen_release_check
         FROM languages.panel_languages WHERE market_id = $1 AND language = $2`,
      [market.marketId, language],
    );
    expect(seen.rows).toEqual([
      { pages_seen_by_account_id: null, pages_seen_release_check: 'release-check-test' },
    ]);
    // An admin of the test above had the language before; the order's rows name nobody.
    const history = await sql.query(
      `SELECT to_state, changed_by_account_id FROM languages.market_language_history
        WHERE market_id = $1 AND language = $2 AND changed_by_order = 'owner-order-test'
        ORDER BY version`,
      [market.marketId, language],
    );
    expect(history.rows).toEqual([
      { to_state: 'draft', changed_by_account_id: null },
      { to_state: 'published', changed_by_account_id: null },
    ]);
    for (const statement of [
      `UPDATE languages.market_languages SET updated_by_account_id = NULL WHERE market_id = $1 AND language = $2`,
      `UPDATE languages.market_languages SET updated_by_account_id = NULL, updated_by_order = 'Two words' WHERE market_id = $1 AND language = $2`,
      `UPDATE languages.panel_languages SET pages_seen_release_check = NULL WHERE market_id = $1 AND language = $2`,
    ]) {
      await expect(sql.query(statement, [market.marketId, language])).rejects.toMatchObject({
        code: CHECK,
      });
    }
  });

  it('refuses an unknown state and a turn-off without a reason (CHECKs)', async () => {
    const value = (state: string) =>
      sql.query(
        `INSERT INTO languages.market_languages (id, market_id, tenant_id, language, state, version,
           added_at, added_by_account_id, updated_at, updated_by_account_id)
         VALUES ($1, $2, 'default', 'fa', $3, 1, now(), $4, now(), $4)`,
        [ids.next(), market.marketId, state, ids.next()],
      );
    await expect(value('archived')).rejects.toMatchObject({ code: CHECK });
    // Published needs its first publish.
    await expect(value('published')).rejects.toMatchObject({ code: CHECK });
    await expect(
      sql.query(
        `INSERT INTO languages.market_language_history (id, market_id, tenant_id, language_id,
           language, version, from_state, to_state, reason, changed_at, changed_by_account_id)
         VALUES ($1, $2, 'default', $3, 'fa', 2, 'published', 'turned-off', NULL, now(), $4)`,
        [ids.next(), market.marketId, ids.next(), ids.next()],
      ),
    ).rejects.toMatchObject({ code: CHECK });
  });
  it('never takes a published language back to Draft, and keeps the history insert-only', async () => {
    const id = ids.next();
    const by = ids.next();
    await sql.query(
      `INSERT INTO languages.market_languages (id, market_id, tenant_id, language, state, version,
         first_published_at, added_at, added_by_account_id, updated_at, updated_by_account_id)
       VALUES ($1, $2, 'default', 'de', 'turned-off', 3, now(), now(), $3, now(), $3)`,
      [id, market.marketId, by],
    );
    await expect(
      sql.query(`UPDATE languages.market_languages SET state = 'draft' WHERE id = $1`, [id]),
    ).rejects.toMatchObject({ code: RESTRICT });
    await sql.query(
      `INSERT INTO languages.market_language_history (id, market_id, tenant_id, language_id,
         language, version, from_state, to_state, reason, changed_at, changed_by_account_id)
       VALUES ($1, $2, 'default', $3, 'de', 3, 'published', 'turned-off', 'Wrong text', now(), $4)`,
      [ids.next(), market.marketId, id, by],
    );
    // The login may not change it (no grant); the owner is stopped by the trigger.
    await expect(
      sql.query(`DELETE FROM languages.market_language_history WHERE language_id = $1`, [id]),
    ).rejects.toMatchObject({ code: '42501' });
    const owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
    try {
      await expect(
        owner.query(
          `UPDATE languages.market_language_history SET reason = 'Other' WHERE language_id = $1`,
          [id],
        ),
      ).rejects.toMatchObject({ code: RESTRICT });
      await expect(
        owner.query(`DELETE FROM languages.market_language_history WHERE language_id = $1`, [id]),
      ).rejects.toMatchObject({ code: RESTRICT });
      await expect(
        owner.query(`UPDATE languages.market_languages SET state = 'draft' WHERE id = $1`, [id]),
      ).rejects.toMatchObject({ code: RESTRICT });
    } finally {
      await owner.end();
    }
  });

  describe('the languages of the panels (ADR-0068 decision 4)', () => {
    let store: PrismaPanelLanguageRepository;
    const run = async <T>(work: () => Promise<T>, target = market): Promise<T> => {
      const result = await db.unitOfWork.run<T, never>(target, async () => ok(await work()));
      if (!result.ok) throw new Error('unit');
      return result.value;
    };
    /** An added language of its own for each test: `it` and `el` are used nowhere else here. */
    const added = async (language: string): Promise<void> => {
      const present = await read(market, 'writable');
      if (present.ok && present.value.includes(language)) return;
      expect(await new AddLanguage(gate, deps).execute(admin(market), { language })).toMatchObject({
        ok: true,
      });
    };
    const draft = (language: string, surface: PanelSurface): PanelLanguageRecord => ({
      id: ids.next<'PanelLanguage'>(),
      language,
      surface,
      state: 'draft',
      version: 1,
      firstPublishedAt: null,
      pagesSeen: { at: clock.now(), by: ids.next<'Account'>() },
      addedAt: clock.now(),
      updatedAt: clock.now(),
    });

    beforeAll(() => {
      store = new PrismaPanelLanguageRepository(db.service);
    });

    it('keeps a state per panel, with its history, and never moves the state of the site', async () => {
      await added('it');
      const row = draft('it', 'seller-panel');
      const by = ids.next<'Account'>();
      expect(await run(() => store.add(market, row, by))).toBe(true);
      // Two admins who tick first: one row.
      expect(await run(() => store.add(market, draft('it', 'seller-panel'), by))).toBe(false);
      const publish = {
        id: row.id,
        expectedVersion: 1,
        state: 'published' as const,
        firstPublishedAt: clock.now(),
        pagesSeen: row.pagesSeen,
        at: clock.now(),
        by,
      };
      const history = {
        id: ids.next<'MarketLanguageChange'>(),
        languageId: row.id,
        language: 'it',
        surface: 'seller-panel' as const,
        version: 2,
        fromState: 'draft' as const,
        toState: 'published' as const,
        reason: null,
        changedAt: clock.now(),
        changedBy: by,
      };
      expect(await run(() => store.change(market, publish, history))).toBe(true);
      expect(await run(() => store.change(market, publish, history))).toBe(false);
      expect(await run(() => store.find(market, 'it', 'seller-panel'))).toEqual({
        ...row,
        state: 'published',
        version: 2,
        firstPublishedAt: publish.firstPublishedAt,
      });
      expect(await run(() => store.find(market, 'it', 'admin-panel'))).toBeNull();
      expect(await run(() => store.list(other), other)).not.toContainEqual(
        expect.objectContaining({ id: row.id }),
      );
      const site = await read(market, 'published');
      expect(site.ok && site.value).not.toContain('it');
      const ofPanel = await new ViewLanguageHistory(gate, deps).execute(admin(market), {
        language: 'it',
        surface: 'seller-panel',
      });
      expect(ofPanel.ok && ofPanel.value.map((entry) => entry.toState)).toEqual(['published']);
      const ofSite = await new ViewLanguageHistory(gate, deps).execute(admin(market), {
        language: 'it',
      });
      expect(ofSite.ok && ofSite.value.map((entry) => entry.toState)).not.toContain('published');

      // The database holds the rules of the site for a panel too (trigger).
      for (const statement of [
        `UPDATE languages.panel_languages SET state = 'draft' WHERE id = $1`,
        `UPDATE languages.panel_languages SET first_published_at = now() WHERE id = $1`,
        `DELETE FROM languages.panel_languages WHERE id = $1`,
      ]) {
        await expect(sql.query(statement, [row.id])).rejects.toMatchObject({ code: RESTRICT });
      }
      // Published without anyone who saw the pages (CHECK).
      await expect(
        sql.query(
          `UPDATE languages.panel_languages SET pages_seen_at = NULL, pages_seen_by_account_id = NULL
            WHERE id = $1`,
          [row.id],
        ),
      ).rejects.toMatchObject({ code: CHECK });
    });

    it('keeps the language of a panel in the Market, and lets a Draft go with its panel Drafts', async () => {
      await added('it');
      expect(
        await new RemoveLanguage(gate, deps).execute(admin(market), {
          language: 'it',
          expectedVersion: 1,
        }),
      ).toEqual({ ok: false, error: { code: 'languages.state-invalid' } });
      // The foreign key says the same to a writer that does not ask the panels.
      await expect(
        sql.query(
          `DELETE FROM languages.market_languages WHERE market_id = $1 AND language = 'it'`,
          [market.marketId],
        ),
      ).rejects.toMatchObject({ code: expect.stringMatching(/^2350[13]$|^23001$/) as string });

      await added('el');
      const by = ids.next<'Account'>();
      expect(await run(() => store.add(market, draft('el', 'admin-panel'), by))).toBe(true);
      expect(
        await new RemoveLanguage(gate, deps).execute(admin(market), {
          language: 'el',
          expectedVersion: 1,
        }),
      ).toEqual({ ok: true, value: { language: null } });
      expect(await run(() => store.find(market, 'el', 'admin-panel'))).toBeNull();
    });

    it('lets a removal and a first tick at the same time both end, one after the other', async () => {
      await added('el');
      const context = admin(market);
      const [removed, ticked] = await Promise.all([
        new RemoveLanguage(gate, deps).execute(context, { language: 'el', expectedVersion: 1 }),
        new MarkPanelPagesSeen(gate, deps as PanelLanguagesDependencies).execute(admin(market), {
          language: 'el',
          surface: 'admin-panel',
          seen: true,
          expectedVersion: 0,
        }),
      ]);
      // The Draft is removed with the tick in it, or the tick finds the language gone.
      expect(removed).toMatchObject({ ok: true });
      if (!ticked.ok) {
        expect(['languages.not-found', 'languages.conflict']).toContain(ticked.error.code);
      }
      const left = await sql.query(
        `SELECT 1 FROM languages.panel_languages WHERE market_id = $1 AND language = 'el'`,
        [market.marketId],
      );
      expect(left.rows).toEqual([]);
    });
  });

  describe("a translator's scope (ADR-0068)", () => {
    it('is written once per account and version, per Market, and never by the account itself', async () => {
      const scopes = new PrismaTranslatorScopeRepository(db.service);
      const run = async <T>(work: () => Promise<T>, target = market): Promise<T> => {
        const result = await db.unitOfWork.run<T, never>(target, async () => ok(await work()));
        if (!result.ok) throw new Error('unit');
        return result.value;
      };
      const scope: TranslatorScopeRecord = {
        accountId: ids.next<'Account'>(),
        languages: ['ar', 'fil'],
        surfaces: ['site', 'admin-panel'],
        version: 1,
        addedAt: clock.now(),
        updatedAt: clock.now(),
        updatedBy: ids.next<'Account'>(),
      };
      const put = await Promise.all([1, 2].map(() => run(() => scopes.put(market, scope))));
      expect(put.filter(Boolean)).toHaveLength(1);
      expect(await run(() => scopes.find(market, scope.accountId))).toEqual(scope);
      expect(await run(() => scopes.find(other, scope.accountId), other)).toBeNull();
      const narrower = { ...scope, languages: ['ar'], version: 2 };
      expect(await run(() => scopes.put(market, narrower))).toBe(true);
      expect(await run(() => scopes.put(market, narrower))).toBe(false);
      expect(await run(() => scopes.list(market))).toContainEqual(narrower);

      for (const change of [
        `updated_by_account_id = account_id`,
        `languages = '{}'`,
        `languages = '{fa,NULL}'`,
        `surfaces = '{}'`,
        `surfaces = '{seller}'`,
        `version = 0`,
      ]) {
        await expect(
          sql.query(`UPDATE languages.translator_scopes SET ${change} WHERE account_id = $1`, [
            scope.accountId,
          ]),
        ).rejects.toMatchObject({ code: CHECK });
      }
      expect(await run(() => scopes.remove(market, scope.accountId, 1))).toBe(false);
      expect(await run(() => scopes.remove(market, scope.accountId, 2))).toBe(true);
      expect(await run(() => scopes.find(market, scope.accountId))).toBeNull();
    });
  });
});
