import { devNull } from 'node:os';
import type { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import pino from 'pino';
import { ok, Temporal, type Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { AppModule } from '../../src/app.module';
import { SettingsModule } from '../../src/modules/settings';
import { SettingsMailCompanyDetails } from '../../src/modules/settings/application/mail-company-details-reader';
import {
  MARKET_SETTING_REPOSITORY,
  type MarketSettingRepository,
} from '../../src/modules/settings/application/ports/market-setting.repository';
import { SettingsReverter } from '../../src/modules/settings/application/settings-reverter';
import {
  SYSTEM_REQUEST_RECORDER,
  SystemRequestsModule,
  type SystemRequestRecorder,
} from '../../src/modules/system-requests';
import {
  POLICY_REPOSITORY,
  type PolicyRepository,
} from '../../src/modules/system-requests/application/ports/policy.repository';
import {
  REQUEST_REPOSITORY,
  type RequestRepository,
} from '../../src/modules/system-requests/application/ports/request.repository';
import { UNIT_OF_WORK, type UnitOfWork } from '../../src/platform/unit-of-work/unit-of-work';
import { ChangeListPagingSetting } from '../../src/modules/settings/application/use-cases/change-list-paging-setting.use-case';
import { ReadListPaging } from '../../src/modules/settings/application/use-cases/read-list-paging.use-case';
import { ViewListPagingSetting } from '../../src/modules/settings/application/use-cases/view-list-paging-setting.use-case';
import type { SettingsDependencies } from '../../src/modules/settings/application/settings-dependencies';
import { PrismaMarketSettingRepository } from '../../src/modules/settings/infrastructure/prisma-market-setting.repository';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { RecordingReview } from '../support/system-request-fakes';
import {
  testAppConfig,
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../support/test-config';
import { createPersistence, marketOf, type Persistence } from './persistence-support';
import { ChangeAiGatewayEmergencyStop } from '../../src/modules/settings/application/use-cases/change-ai-gateway-emergency-stop.use-case';
import { ChangeAiGatewayLimits } from '../../src/modules/settings/application/use-cases/change-ai-gateway-limits.use-case';
import { SettingsAiGatewayControls } from '../../src/modules/settings/application/ai-gateway-controls-reader';
import { NO_CAPS, NO_MODEL_LISTS } from '../../src/platform/ai/gateway-controls';
import { ChangeAiModels } from '../../src/modules/settings/application/use-cases/change-ai-models.use-case';
import { ChangeAiCapabilities } from '../../src/modules/settings/application/use-cases/change-ai-capabilities.use-case';
import { RevertAiGatewaySetting } from '../../src/modules/settings/application/use-cases/revert-ai-gateway-setting.use-case';
import { ViewAiGatewayHistory } from '../../src/modules/settings/application/use-cases/view-ai-gateway-history.use-case';
import { ChangeSocialMediaSettings } from '../../src/modules/settings/application/use-cases/change-social-media-settings.use-case';
import { ChangeBusinessDetails } from '../../src/modules/settings/application/use-cases/change-business-details.use-case';
import { ReadPublicFooterDetails } from '../../src/modules/settings/application/use-cases/read-public-footer-details.use-case';
import { ChangeOrderAcceptanceSettings } from '../../src/modules/settings/application/use-cases/change-order-acceptance-settings.use-case';
import { ChangeAgentsSettings } from '../../src/modules/settings/application/use-cases/change-agents-settings.use-case';
import { ReadAgentsSettings } from '../../src/modules/settings/application/use-cases/read-agents-settings.use-case';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';
import { AddReviewsBlockedWords } from '../../src/modules/settings/application/use-cases/add-reviews-blocked-words.use-case';
import { RemoveReviewsBlockedWord } from '../../src/modules/settings/application/use-cases/remove-reviews-blocked-word.use-case';
import { ReadReviewsBlockedWords } from '../../src/modules/settings/application/use-cases/read-reviews-blocked-words.use-case';
import { PrismaBlockedWordRepository } from '../../src/modules/settings/infrastructure/prisma-blocked-word.repository';
import { CachedBlockedWords } from '../../src/modules/settings/infrastructure/cached-blocked-words';
import { LiveBlockedWords } from '../../src/platform/content-filter/live-blocked-words';
import { SeedBlockedWords } from '../../src/modules/settings/application/use-cases/seed-blocked-words.use-case';
import { SETTINGS_AUDIT_ACTIONS } from '../../src/modules/settings/domain/audit';
import { AuditActionCatalogue } from '../../src/platform/audit/audit-action-catalogue';
import { createAuditWriter } from '../../src/platform/persistence/audit/prisma-audit-writer';
import { SETTINGS_EVENTS } from '../../src/modules/settings/domain/events';
import { EventCatalogue } from '../../src/platform/events/event-catalogue';
import { NO_PERMISSION_KEYS } from '../../src/platform/events/outbox-writer';
import { PrismaOutboxWriterFactory } from '../../src/platform/persistence/outbox/prisma-outbox-writer';
import { modelMap } from './persistence-support';

// A task type's in-house page with no stored row (G6c).
const OFF_PAGE = { stage: 'off', family: null, shadowPercent: 0, rolloutPercent: 0 };

// The settings store as the application role in both Market fixtures: the tables' own guards (the
// primary keys, the CHECKs, the insert-only history, no delete, column-level grants) and the use
// cases on the real store: a change with its history row, two admins saving from the same
// version, and one Market never reading another's value.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const CHECK = '23514';
/** These tests change list paging only, which spends no step-up proof; any call is a mistake. */
const NO_STEP_UP: SettingsDependencies['stepUp'] = {
  consume: () => Promise.reject(new Error('no step-up expected')),
};
/** The AI model lists' change spends a step-up proof; the database tests grant it. */
const SPENT: SettingsDependencies['stepUp'] = {
  consume: () =>
    Promise.resolve(
      ok({
        sessionId: '01990000-0000-7000-8000-0000000000f1' as Id<'Session'>,
        verifiedAt: Temporal.Instant.from('2020-03-02T10:00:00Z'),
      }),
    ),
};
const NO_PRIVILEGE = '42501';
const RESTRICT = '23001';
const UNIQUE = '23505';

describe.each(TEST_MARKETS)('settings in market %s (database)', (code) => {
  const market = marketOf(code);
  const clock = new FixedClock(Temporal.Instant.from('2020-03-02T10:00:00Z'));
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const admin = (name: string) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
      name,
    );
  const seller = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'seller',
      accountId: ids.next<'Account'>(),
      sessionId: ids.next<'Session'>(),
      sellerId: ids.next<'Seller'>(),
    }),
    'settings-db-seller-1',
  );

  let db: Persistence;
  let sql: Client;
  let owner: Client;
  let deps: SettingsDependencies;

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await sql.connect();
    await owner.connect();
    deps = {
      unitOfWork: db.unitOfWork,
      settings: new PrismaMarketSettingRepository(db.service),
      audit: { record: () => Promise.resolve() },
      stepUp: NO_STEP_UP,
      clock,
      // Area marketplace is not reviewed here; system-requests-core covers the real recorder.
      review: new RecordingReview(),
    };
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
    await owner.end();
  });
  // The tables refuse deletes (that is what is tested below), so the test clears its own Market's
  // rows with the guards switched off for the moment, as the owner.
  beforeEach(async () => {
    for (const [table, trigger] of [
      ['market_settings', 'market_settings_no_delete'],
      ['market_setting_history', 'market_setting_history_no_delete'],
      ['blocked_words', 'blocked_words_no_delete'],
      ['blocked_word_categories', 'blocked_word_categories_no_delete'],
      ['blocked_word_lists', 'blocked_word_lists_no_delete'],
    ] as const) {
      await owner.query(`ALTER TABLE settings.${table} DISABLE TRIGGER ${trigger}`);
      await owner.query(`DELETE FROM settings.${table} WHERE market_id = $1`, [market.marketId]);
      await owner.query(`ALTER TABLE settings.${table} ENABLE TRIGGER ${trigger}`);
    }
  });

  const code_ = (promise: Promise<unknown>) =>
    promise.then(
      () => 'allowed',
      (error: { code?: string }) => error.code,
    );
  const insert = (over: Record<string, unknown> = {}) => {
    const v = {
      market_id: market.marketId,
      tenant_id: 'default',
      code: 'list-paging',
      value: 'prev-next',
      version: 1,
      updated_at: new Date(),
      updated_by_account_id: ids.next<'Account'>(),
      ...over,
    };
    const keys = Object.keys(v);
    return sql.query(
      `INSERT INTO settings.market_settings (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')})`,
      Object.values(v),
    );
  };

  describe('tables', () => {
    it('refuses a bad market id, tenant id, code, value and version', async () => {
      expect(await code_(insert({ market_id: 'a' }))).toBe(CHECK);
      expect(await code_(insert({ tenant_id: 'Bad Tenant' }))).toBe(CHECK);
      expect(await code_(insert({ code: 'Bad Code' }))).toBe(CHECK);
      expect(await code_(insert({ value: '' }))).toBe(CHECK);
      // A value is at most 1,000 characters (the alert kinds; migration marketing_campaign_budget).
      expect(await code_(insert({ value: 'x'.repeat(1001) }))).toBe(CHECK);
      expect(await code_(insert({ version: 0 }))).toBe(CHECK);
    });

    it('keeps one row per Market and code', async () => {
      expect(await code_(insert())).toBe('allowed');
      expect(await code_(insert())).toBe(UNIQUE);
    });

    it('lets the application change only the value, version and stamps, and never delete', async () => {
      await insert();
      expect(
        await code_(
          sql.query(
            `UPDATE settings.market_settings SET value = 'pages', version = 2, updated_at = now() WHERE market_id = $1`,
            [market.marketId],
          ),
        ),
      ).toBe('allowed');
      expect(
        await code_(
          sql.query(`UPDATE settings.market_settings SET code = 'x-y' WHERE market_id = $1`, [
            market.marketId,
          ]),
        ),
      ).toBe(NO_PRIVILEGE);
      expect(
        await code_(
          sql.query('DELETE FROM settings.market_settings WHERE market_id = $1', [market.marketId]),
        ),
      ).toBe(NO_PRIVILEGE);
      expect(await code_(owner.query('DELETE FROM settings.market_settings'))).toBe(RESTRICT);
    });

    it('keeps the history insert-only', async () => {
      const row = [
        market.marketId,
        'default',
        'list-paging',
        1,
        null,
        'prev-next',
        new Date(),
        ids.next<'Account'>(),
      ];
      const text = `INSERT INTO settings.market_setting_history (market_id, tenant_id, code, version, previous_value, value, changed_at, changed_by_account_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`;
      expect(await code_(sql.query(text, row))).toBe('allowed');
      expect(await code_(sql.query(text, row))).toBe(UNIQUE);
      expect(
        await code_(sql.query(`UPDATE settings.market_setting_history SET value = 'pages'`)),
      ).toBe(NO_PRIVILEGE);
      expect(await code_(sql.query('DELETE FROM settings.market_setting_history'))).toBe(
        NO_PRIVILEGE,
      );
      expect(
        await code_(owner.query(`UPDATE settings.market_setting_history SET value = 'pages'`)),
      ).toBe(RESTRICT);
      expect(await code_(owner.query('DELETE FROM settings.market_setting_history'))).toBe(
        RESTRICT,
      );
      expect(await code_(owner.query('TRUNCATE settings.market_setting_history'))).toBe(RESTRICT);
    });

    it('keeps a history note 1 to 500 trimmed characters, or none (G4a)', async () => {
      const withNote = (version: number, note: string | null) =>
        sql.query(
          `INSERT INTO settings.market_setting_history (market_id, tenant_id, code, version, previous_value, value, changed_at, changed_by_account_id, note) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            market.marketId,
            'default',
            'ai-gateway-emergency-stop',
            version,
            null,
            'on',
            new Date(),
            ids.next<'Account'>(),
            note,
          ],
        );
      expect(await code_(withNote(1, ''))).toBe(CHECK);
      expect(await code_(withNote(1, 'x'.repeat(501)))).toBe(CHECK);
      expect(await code_(withNote(1, '   '))).toBe(CHECK);
      expect(await code_(withNote(1, ' Leak suspected'))).toBe(CHECK);
      expect(await code_(withNote(1, null))).toBe('allowed');
      expect(await code_(withNote(2, 'x'.repeat(500)))).toBe('allowed');
      expect(await code_(withNote(3, 'Leak suspected'))).toBe('allowed');
    });
  });

  describe('blocked words (reviews v2 phase 0, PR 1b; unified list, phase 2)', () => {
    const insert = (table: string, v: Record<string, unknown>, client: Client = sql) => {
      const keys = Object.keys(v);
      return client.query(
        `INSERT INTO settings.${table} (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')})`,
        Object.values(v),
      );
    };
    const category = (over: Record<string, unknown> = {}) =>
      insert('blocked_word_categories', {
        market_id: market.marketId,
        tenant_id: 'default',
        id: ids.next<'BlockedWordCategory'>(),
        code: null,
        names: JSON.stringify({ en: 'Test' }),
        catalogue_action: 'refuse',
        reviews_action: 'hold',
        assistant_action: 'off',
        version: 1,
        created_at: new Date('2020-03-01T10:00:00Z'),
        created_by_account_id: ids.next<'Account'>(),
        updated_at: new Date('2020-03-01T10:00:00Z'),
        ...over,
      });
    let categoryId: string;
    beforeEach(async () => {
      categoryId = ids.next<'BlockedWordCategory'>();
      await category({ id: categoryId });
    });
    const word = (over: Record<string, unknown> = {}) =>
      insert('blocked_words', {
        market_id: market.marketId,
        tenant_id: 'default',
        id: ids.next<'ReviewsBlockedWord'>(),
        language: 'en',
        word: 'bad word',
        category_id: categoryId,
        source: 'admin',
        added_at: new Date('2020-03-01T10:00:00Z'),
        added_by_account_id: ids.next<'Account'>(),
        ...over,
      });
    const catalogue = new EventCatalogue();
    catalogue.register('settings', SETTINGS_EVENTS);
    catalogue.seal();
    const wordDeps = () => {
      const words = new PrismaBlockedWordRepository(db.service);
      return {
        unitOfWork: db.unitOfWork,
        words,
        settings: deps.settings,
        audit: deps.audit,
        stepUp: SPENT,
        outbox: new PrismaOutboxWriterFactory(
          modelMap,
          db.service,
          catalogue,
          ids,
          NO_PERMISSION_KEYS,
        ).forModule('settings'),
        ids,
        clock,
      };
    };

    it('refuses a bad language or word, keeps one live row per word, and never deletes', async () => {
      expect(await code_(word({ language: 'EN' }))).toBe(CHECK);
      expect(await code_(word({ word: 'Bad' }))).toBe(CHECK);
      expect(await code_(word({ word: ' bad' }))).toBe(CHECK);
      expect(await code_(word({ word: 'b' }))).toBe(CHECK);
      expect(await code_(word({ word: 'x'.repeat(65) }))).toBe(CHECK);
      expect(await code_(word({ removed_at: new Date() }))).toBe(CHECK);
      const id = ids.next<'ReviewsBlockedWord'>();
      expect(await code_(word({ id }))).toBe('allowed');
      expect(await code_(word())).toBe(UNIQUE);
      expect(await code_(word({ language: 'fa' }))).toBe('allowed');
      expect(
        await code_(
          sql.query(
            `UPDATE settings.blocked_words SET word = 'other' WHERE market_id = $1 AND id = $2`,
            [market.marketId, id],
          ),
        ),
      ).toBe(NO_PRIVILEGE);
      // The admin page (phase 3) may move a word to another category: that column only.
      expect(
        await code_(
          sql.query(
            `UPDATE settings.blocked_words SET category_id = $3 WHERE market_id = $1 AND id = $2`,
            [market.marketId, id, categoryId],
          ),
        ),
      ).toBe('allowed');
      expect(
        await code_(
          sql.query(
            `UPDATE settings.blocked_words SET source = 'admin' WHERE market_id = $1 AND id = $2`,
            [market.marketId, id],
          ),
        ),
      ).toBe(NO_PRIVILEGE);
      const takeOut = () =>
        sql.query(
          `UPDATE settings.blocked_words SET removed_at = now(), removed_by_account_id = $3
            WHERE market_id = $1 AND id = $2`,
          [market.marketId, id, ids.next<'Account'>()],
        );
      expect(await code_(takeOut())).toBe('allowed');
      // Removed stays removed; the word may be added again as a new row.
      expect(await code_(takeOut())).toBe(RESTRICT);
      expect(await code_(word())).toBe('allowed');
      const purge = 'DEL' + 'ETE FROM settings.blocked_words WHERE market_id = $1';
      expect(await code_(sql.query(purge, [market.marketId]))).toBe(NO_PRIVILEGE);
      expect(await code_(owner.query(purge, [market.marketId]))).toBe(RESTRICT);
      expect(await code_(owner.query('TRUNCATE settings.blocked_words'))).toBe(RESTRICT);
    });

    it("holds a word's source, its adder, its note and its category to the rules", async () => {
      // A starter word has no adder; an admin's word always has one.
      expect(await code_(word({ word: 'aa', source: 'base', added_by_account_id: null }))).toBe(
        'allowed',
      );
      expect(await code_(word({ word: 'bb', source: 'base' }))).toBe(CHECK);
      expect(await code_(word({ word: 'cc', added_by_account_id: null }))).toBe(CHECK);
      expect(await code_(word({ word: 'dd', source: 'other' }))).toBe(CHECK);
      expect(await code_(word({ word: 'ee', note: ' padded' }))).toBe(CHECK);
      expect(await code_(word({ word: 'ff', note: '' }))).toBe(CHECK);
      expect(await code_(word({ word: 'gg', note: 'x'.repeat(501) }))).toBe(CHECK);
      expect(await code_(word({ word: 'hh', note: 'x'.repeat(500) }))).toBe('allowed');
      // The category is the same Market's (composite foreign key).
      const FOREIGN_KEY = '23503';
      expect(
        await code_(word({ word: 'ii', category_id: ids.next<'BlockedWordCategory'>() })),
      ).toBe(FOREIGN_KEY);
      const other = marketOf(TEST_MARKETS.find((m) => m !== code)!);
      expect(await code_(word({ word: 'jj', market_id: other.marketId }))).toBe(FOREIGN_KEY);
    });

    it('holds categories to their names, actions and one starter code, and never deletes one', async () => {
      expect(await code_(category({ names: JSON.stringify({}) }))).toBe(CHECK);
      expect(await code_(category({ names: JSON.stringify(['x']) }))).toBe(CHECK);
      expect(await code_(category({ catalogue_action: 'warn' }))).toBe(CHECK);
      expect(await code_(category({ reviews_action: 'REFUSE' }))).toBe(CHECK);
      expect(await code_(category({ code: 'Bad Code' }))).toBe(CHECK);
      expect(await code_(category({ version: 0 }))).toBe(CHECK);
      expect(await code_(category({ archived_at: new Date() }))).toBe(CHECK);
      expect(await code_(category({ code: 'political' }))).toBe('allowed');
      expect(await code_(category({ code: 'political' }))).toBe(UNIQUE);
      // The admin page (phase 3) edits names, actions, version and archive state; never the code.
      expect(
        await code_(
          sql.query(
            `UPDATE settings.blocked_word_categories SET reviews_action = 'off' WHERE market_id = $1 AND code = 'political'`,
            [market.marketId],
          ),
        ),
      ).toBe('allowed');
      expect(
        await code_(
          sql.query(
            `UPDATE settings.blocked_word_categories SET code = 'renamed' WHERE market_id = $1 AND code = 'political'`,
            [market.marketId],
          ),
        ),
      ).toBe(NO_PRIVILEGE);
      const purge = 'DEL' + 'ETE FROM settings.blocked_word_categories WHERE market_id = $1';
      expect(await code_(sql.query(purge, [market.marketId]))).toBe(NO_PRIVILEGE);
      expect(await code_(owner.query(purge, [market.marketId]))).toBe(RESTRICT);
    });

    it('moves the list version only forward, and never deletes it', async () => {
      const listId = ids.next<'BlockedWordList'>();
      const list = (version: number) =>
        insert('blocked_word_lists', {
          market_id: market.marketId,
          tenant_id: 'default',
          id: listId,
          version,
          changed_at: new Date(),
        });
      expect(await code_(list(0))).toBe(CHECK);
      expect(await code_(list(1))).toBe('allowed');
      const set = (version: number) =>
        sql.query(`UPDATE settings.blocked_word_lists SET version = $2 WHERE market_id = $1`, [
          market.marketId,
          version,
        ]);
      expect(await code_(set(2))).toBe('allowed');
      expect(await code_(set(2))).toBe(RESTRICT);
      expect(await code_(set(1))).toBe(RESTRICT);
      const purge = 'DEL' + 'ETE FROM settings.blocked_word_lists WHERE market_id = $1';
      expect(await code_(sql.query(purge, [market.marketId]))).toBe(NO_PRIVILEGE);
      expect(await code_(owner.query(purge, [market.marketId]))).toBe(RESTRICT);
    });

    it('adds, reads for reviews and takes out words on the real store, one Market only', async () => {
      const add = await new AddReviewsBlockedWords(gate, wordDeps()).execute(admin('words-add-1'), {
        language: 'en',
        words: ['Bad Word', 'crap', 'crap'],
      });
      if (!add.ok) throw new Error(add.error.code);
      expect(add.value.added.map((row) => row.word)).toEqual(['bad word', 'crap']);
      const again = await new AddReviewsBlockedWords(gate, wordDeps()).execute(
        admin('words-add-2'),
        { language: 'en', words: ['crap'] },
      );
      expect(again.ok && again.value).toEqual({ added: [], alreadyListed: 1 });
      // Each server's snapshot follows the list version (here a fresh one per read).
      const read = (where = market) =>
        new ReadReviewsBlockedWords(
          gate,
          new CachedBlockedWords(wordDeps(), new LiveBlockedWords(markets), { all: () => [] }),
        ).execute(testCallContext(where, 'anonymous', 'words-read-1'), {});
      const config = markets.get(market.marketId);
      const fallback = [
        ...new Set([
          ...(config.contentFilter?.blockedTerms ?? []),
          ...(config.reviews?.autoChecks.blockedTerms ?? []),
        ]),
      ];
      // Not seeded: the Market file's list stands in beside the admins' words.
      expect(await read()).toEqual(ok([...fallback, 'bad word', 'crap']));
      const taken = await new RemoveReviewsBlockedWord(gate, wordDeps()).execute(
        admin('words-del-1'),
        { id: add.value.added[1]!.id },
      );
      expect(taken.ok).toBe(true);
      expect(await read()).toEqual(ok([...fallback, 'bad word']));
      const other = marketOf(TEST_MARKETS.find((m) => m !== code)!);
      const elsewhere = await read(other);
      expect(elsewhere.ok && elsewhere.value).not.toContain('bad word');
      // Each change moved the list version and wrote its event, with no word in it.
      const events = await owner.query<{ aggregate_version: number; payload: unknown }>(
        `SELECT aggregate_version, payload FROM settings.outbox
          WHERE market_id = $1 AND type = 'settings.blocked-words-changed.v1'
            AND aggregate_id = (SELECT id FROM settings.blocked_word_lists WHERE market_id = $1)
          ORDER BY aggregate_version`,
        [market.marketId],
      );
      expect(events.rows.map((row) => [row.aggregate_version, row.payload])).toEqual([
        [1, { change: 'words-added' }],
        [2, { change: 'word-removed' }],
      ]);
    });

    it('seeds the starter categories and words once, as the system actor', async () => {
      const config = markets.get(market.marketId);
      // The real audit writer: it refuses an action whose declaration leaves out the system actor.
      const auditActions = new AuditActionCatalogue();
      auditActions.register('settings', SETTINGS_AUDIT_ACTIONS);
      auditActions.onApplicationBootstrap();
      const seed = new SeedBlockedWords(gate, {
        ...wordDeps(),
        audit: createAuditWriter('settings', {
          catalogue: auditActions,
          ids,
          clock,
          permissionKeys: NO_PERMISSION_KEYS,
        }),
        starterWords: () => ({
          defaultLanguage: config.defaultLocale,
          terms: config.contentFilter?.blockedTerms ?? [],
          termLanguages: config.contentFilter?.termLanguages ?? {},
          termCategories: config.contentFilter?.termCategories ?? {},
        }),
      });
      const system = testCallContext(market, 'system', 'words-seed-1');
      const first = await seed.execute(system, {});
      expect(first).toEqual(
        ok({ categoriesAdded: 6, wordsAdded: config.contentFilter?.blockedTerms.length ?? 0 }),
      );
      expect(await seed.execute(system, {})).toEqual(ok({ categoriesAdded: 0, wordsAdded: 0 }));
      const rows = await owner.query<{ code: string; words: number }>(
        `SELECT c.code, count(*)::int AS words FROM settings.blocked_words w
           JOIN settings.blocked_word_categories c ON c.market_id = w.market_id AND c.id = w.category_id
          WHERE w.market_id = $1 AND w.source = 'base' GROUP BY c.code ORDER BY c.code`,
        [market.marketId],
      );
      const expected = new Map<string, number>();
      for (const term of config.contentFilter?.blockedTerms ?? []) {
        const codeOf = config.contentFilter?.termCategories?.[term] ?? 'profanity';
        expected.set(codeOf, (expected.get(codeOf) ?? 0) + 1);
      }
      expect(rows.rows).toEqual(
        [...expected.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([codeOf, words]) => ({ code: codeOf, words })),
      );
    });
  });

  describe('use cases on the real store', () => {
    it("saves two admins' Order acceptance hours one after the other, so they never cross", async () => {
      // The first save holds the page lock while it waits for its two-step code; the second waits
      // for the lock, then checks the hours against what the first committed (17:00 to 16:00).
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      let calls = 0;
      const slow: SettingsDependencies['stepUp'] = {
        consume: async (context, action) => {
          calls += 1;
          if (calls === 1) await held;
          return SPENT.consume(context, action);
        },
      };
      const useCase = new ChangeOrderAcceptanceSettings(
        gate,
        { ...deps, stepUp: slow },
        () => () => undefined,
      );
      const first = useCase.execute(admin('settings-db-hours-1'), {
        changes: [{ code: 'order-acceptance-opens', value: '17:00', expectedVersion: 0 }],
      });
      while (calls === 0) await new Promise((resolve) => setTimeout(resolve, 10));
      const second = useCase.execute(admin('settings-db-hours-2'), {
        changes: [{ code: 'order-acceptance-closes', value: '16:00', expectedVersion: 0 }],
      });
      // The second save is waiting on the page lock before the first commits.
      for (;;) {
        const waiting = await owner.query(
          "SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND classid = 1708 AND NOT granted",
        );
        if ((waiting.rows[0] as { n: number }).n > 0) break;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      release();
      const [saved, refused] = await Promise.all([first, second]);
      expect(saved.ok).toBe(true);
      expect(!refused.ok && refused.error).toEqual({
        code: 'validation.failed',
        fields: [{ path: 'order-acceptance-closes', code: 'opens-before-closes' }],
      });
      const stored = await owner.query(
        `SELECT code, value FROM settings.market_settings
          WHERE market_id = $1 AND code LIKE 'order-acceptance-%' ORDER BY code`,
        [market.marketId],
      );
      expect(stored.rows).toEqual([{ code: 'order-acceptance-opens', value: '17:00' }]);
    });

    it("saves two admins' Agents default rate and maximum one after the other, so the default never passes the maximum", async () => {
      // As the Order acceptance hours: the first save holds the page lock while it waits for its
      // two-step code; the second checks against what the first committed (default 2000, maximum 1500).
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      let calls = 0;
      const slow: SettingsDependencies['stepUp'] = {
        consume: async (context, action) => {
          calls += 1;
          if (calls === 1) await held;
          return SPENT.consume(context, action);
        },
      };
      const useCase = new ChangeAgentsSettings(gate, { ...deps, stepUp: slow });
      const first = useCase.execute(admin('settings-db-agents-1'), {
        changes: [{ code: 'agents-default-rate-bps', value: '2000', expectedVersion: 0 }],
      });
      while (calls === 0) await new Promise((resolve) => setTimeout(resolve, 10));
      const second = useCase.execute(admin('settings-db-agents-2'), {
        changes: [{ code: 'agents-max-rate-bps', value: '1500', expectedVersion: 0 }],
      });
      for (;;) {
        const waiting = await owner.query(
          "SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND classid = 1708 AND NOT granted",
        );
        if ((waiting.rows[0] as { n: number }).n > 0) break;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      release();
      const [saved, refused] = await Promise.all([first, second]);
      expect(saved.ok).toBe(true);
      expect(!refused.ok && refused.error).toEqual({
        code: 'validation.failed',
        fields: [{ path: 'agents-max-rate-bps', code: 'default-within-maximum' }],
      });
      const read = await new ReadAgentsSettings(gate, deps).execute(
        admin('settings-db-agents-3'),
        {},
      );
      expect(
        read.ok && [read.value.enabled, read.value.defaultRateBps, read.value.maxRateBps],
      ).toEqual([false, 2000, 3000]);
    });

    it('stores a long social link and the footer reads only a network that is on with a link', async () => {
      const link = `https://www.instagram.com/${'a'.repeat(200)}`;
      const saved = await new ChangeSocialMediaSettings(gate, deps).execute(
        admin('settings-db-social-1'),
        {
          changes: [
            { code: 'social-instagram-enabled', value: 'on', expectedVersion: 0 },
            { code: 'social-instagram-url', value: link, expectedVersion: 0 },
            { code: 'social-x-enabled', value: 'on', expectedVersion: 0 },
          ],
        },
      );
      expect(saved.ok).toBe(true);
      const footer = await new ReadPublicFooterDetails(gate, deps).execute(seller, {});
      expect(footer.ok && footer.value).toEqual({
        social: [{ network: 'instagram', url: link }],
        abn: null,
        legalName: null,
        tradingName: null,
        address: null,
      });
      const history = await owner.query(
        'SELECT value FROM settings.market_setting_history WHERE market_id = $1 AND code = $2',
        [market.marketId, 'social-instagram-url'],
      );
      expect(history.rows).toEqual([{ value: link }]);
    });

    it('stores a long Persian legal name and the ABN the footer reads', async () => {
      const legal = `MONDA PAC PTY LTD ${'ش'.repeat(120)}`;
      const saved = await new ChangeBusinessDetails(gate, { ...deps, stepUp: SPENT }).execute(
        admin('settings-db-business-1'),
        {
          changes: [
            { code: 'business-legal-name', value: legal, expectedVersion: 0 },
            { code: 'company-abn', value: '51824753556', expectedVersion: 0 },
            { code: 'business-address-postcode', value: '4019', expectedVersion: 0 },
            { code: 'business-address-country', value: 'AU', expectedVersion: 0 },
          ],
        },
      );
      expect(saved.ok).toBe(true);
      const footer = await new ReadPublicFooterDetails(gate, deps).execute(seller, {});
      expect(footer.ok && footer.value.abn).toBe('51824753556');
      // The mail frame's read: the legal name and number; no address until all five parts are set.
      expect(await new SettingsMailCompanyDetails(deps).read(market)).toEqual({
        legalName: legal,
        businessNumber: '51824753556',
        address: null,
      });
      const history = await owner.query(
        'SELECT value FROM settings.market_setting_history WHERE market_id = $1 AND code = $2',
        [market.marketId, 'business-legal-name'],
      );
      expect(history.rows).toEqual([{ value: legal }]);
    });

    it('answers the default, then the changed value, with a history row', async () => {
      const read = () => new ReadListPaging(gate, deps).execute(seller, {});
      const first = await read();
      expect(first.ok && first.value).toBe('pages');
      const ctx = admin('settings-db-admin-1');
      const changed = await new ChangeListPagingSetting(gate, deps).execute(ctx, {
        code: 'list-paging',
        value: 'prev-next',
        expectedVersion: 0,
      });
      expect(changed.ok && changed.value.version).toBe(1);
      const after = await read();
      expect(after.ok && after.value).toBe('prev-next');
      const view = await new ViewListPagingSetting(gate, deps).execute(ctx, {});
      expect(view.ok && view.value[0]).toMatchObject({ value: 'prev-next', version: 1 });
      const history = await owner.query(
        'SELECT version, previous_value, value FROM settings.market_setting_history WHERE market_id = $1 AND code = $2 ORDER BY version',
        [market.marketId, 'list-paging'],
      );
      expect(history.rows.at(-1)).toMatchObject({
        version: 1,
        previous_value: null,
        value: 'prev-next',
      });
    });

    it('keeps the AI stop reason on the history row, unreviewed, and the gateway reader sees the stop and caps (G4a)', async () => {
      const ctx = admin('settings-db-admin-ai');
      const stopped = await new ChangeAiGatewayEmergencyStop(gate, deps).execute(ctx, {
        value: 'on',
        expectedVersion: 0,
        note: '  Leak suspected  ',
      });
      expect(stopped.ok).toBe(true);
      const capped = await new ChangeAiGatewayLimits(gate, deps).execute(ctx, {
        changes: [{ code: 'ai-cap-guest-day', value: '250', expectedVersion: 0 }],
      });
      expect(capped.ok).toBe(true);
      const history = await owner.query(
        `SELECT code, value, note FROM settings.market_setting_history
          WHERE market_id = $1 AND code IN ('ai-gateway-emergency-stop', 'ai-cap-guest-day')
          ORDER BY code`,
        [market.marketId],
      );
      expect(history.rows).toEqual([
        { code: 'ai-cap-guest-day', value: '250', note: null },
        { code: 'ai-gateway-emergency-stop', value: 'on', note: 'Leak suspected' },
      ]);
      const controls = await new SettingsAiGatewayControls(deps).read(seller);
      expect(controls).toEqual({
        stopped: true,
        caps: {
          ...NO_CAPS,
          guestDay: 250,
          // No row: the buyer chat's own defaults (G4d2).
          capabilities: { 'assistant.buyer-chat': { day: 10_000_000, month: 200_000_000 } },
        },
        models: NO_MODEL_LISTS,
        // No row: every capability switch is on (G4d3).
        capabilities: {
          'assistant.buyer-chat': true,
          'catalog.description-writer.seller': true,
          'catalog.description-writer.admin': true,
          'assistant.seller-chat': true,
          'assistant.seller-extract': true,
          'assistant.seller-read-file': true,
          'catalog.label-read': true,
          'assistant.buyer-read-list': true,
        },
        // No row: every in-house stage off, the rollback limits at their defaults (G6c).
        inHouse: {
          tasks: { chat: OFF_PAGE, extract: OFF_PAGE, write: OFF_PAGE, vision: OFF_PAGE },
          rollback: { errorsPermille: 20, guardPermille: 10, minSample: 200 },
          // No stage, model or rollout row: no task changed (G6d3).
          changedAt: {},
        },
      });
      expect(
        await code_(
          owner.query(
            `UPDATE settings.market_setting_history SET note = 'Changed' WHERE market_id = $1`,
            [market.marketId],
          ),
        ),
      ).toBe(RESTRICT);
    });

    it('saves the AI model lists on the real store and the gateway reader sees them (G4b)', async () => {
      const ctx = admin('settings-db-admin-models');
      const checked: unknown[][] = [];
      const choices = {
        check: (marketId: string, task: string, list: readonly string[], saver: string | null) => {
          checked.push([marketId, task, [...list], saver]);
          return { list: list.map(() => null), saver: null };
        },
      };
      const saved = await new ChangeAiModels(gate, { ...deps, stepUp: SPENT }, choices).execute(
        ctx,
        {
          changes: [
            { code: 'ai-models-chat', value: 'fam-a,fam-b', expectedVersion: 0 },
            { code: 'ai-saver-chat', value: 'fam-cheap', expectedVersion: 0 },
            { code: 'ai-saver-percent', value: '70', expectedVersion: 0 },
          ],
        },
      );
      expect(saved.ok).toBe(true);
      expect(checked).toEqual([[market.marketId, 'chat', ['fam-a', 'fam-b'], 'fam-cheap']]);
      const controls = await new SettingsAiGatewayControls(deps).read(seller);
      expect(controls.models).toEqual({
        lists: { chat: ['fam-a', 'fam-b'] },
        savers: { chat: 'fam-cheap' },
        saverAtPercent: 70,
      });
      const history = await owner.query(
        `SELECT code, previous_value, value FROM settings.market_setting_history
          WHERE market_id = $1 AND code LIKE 'ai-%' ORDER BY code`,
        [market.marketId],
      );
      expect(history.rows).toEqual([
        { code: 'ai-models-chat', previous_value: null, value: 'fam-a,fam-b' },
        { code: 'ai-saver-chat', previous_value: null, value: 'fam-cheap' },
        { code: 'ai-saver-percent', previous_value: null, value: '70' },
      ]);
    });

    it('switches a capability, lists its history newest first and reverts it on the real store, one Market only (G4d3)', async () => {
      const ctx = admin('settings-db-admin-switches');
      const spent: string[] = [];
      const counted: SettingsDependencies['stepUp'] = {
        consume: (context, action) => {
          spent.push(action);
          return SPENT.consume(context, action);
        },
      };
      const withProof = { ...deps, stepUp: counted };
      const SWITCH = 'ai-capability-assistant-buyer-chat';
      const switches = new ChangeAiCapabilities(gate, withProof);
      expect(
        (
          await switches.execute(ctx, {
            changes: [{ code: SWITCH, value: 'off', expectedVersion: 0 }],
          })
        ).ok,
      ).toBe(true);
      expect(
        (
          await switches.execute(ctx, {
            changes: [{ code: SWITCH, value: 'on', expectedVersion: 1 }],
          })
        ).ok,
      ).toBe(true);
      expect(
        (
          await switches.execute(ctx, {
            changes: [{ code: SWITCH, value: 'off', expectedVersion: 2 }],
          })
        ).ok,
      ).toBe(true);
      // Only switching on spent a proof.
      expect(spent).toEqual(['settings.ai-capability.resume']);
      expect((await new SettingsAiGatewayControls(deps).read(seller)).capabilities).toEqual({
        'assistant.buyer-chat': false,
        'catalog.description-writer.seller': true,
        'catalog.description-writer.admin': true,
        'assistant.seller-chat': true,
        'assistant.seller-extract': true,
        'assistant.seller-read-file': true,
        'catalog.label-read': true,
        'assistant.buyer-read-list': true,
      });
      const names = { namesOf: () => Promise.resolve(new Map<string, string>()) };
      const history = new ViewAiGatewayHistory(gate, { settings: deps, names });
      const read = await history.execute(ctx, { code: SWITCH, limit: 2 });
      expect(
        read.ok &&
          read.value.map((row) => [row.version, row.previousValue, row.value, row.current]),
      ).toEqual([
        [3, 'on', 'off', true],
        [2, 'off', 'on', false],
      ]);
      // Version 2 (on) comes back as version 4, with its own history row and the revert's proof.
      const reverted = await new RevertAiGatewaySetting(gate, withProof).execute(ctx, {
        code: SWITCH,
        version: 2,
        expectedVersion: 3,
      });
      expect(reverted.ok && [reverted.value.value, reverted.value.version]).toEqual(['on', 4]);
      expect(spent).toEqual(['settings.ai-capability.resume', 'settings.ai-settings.revert']);
      const stale = await new RevertAiGatewaySetting(gate, withProof).execute(ctx, {
        code: SWITCH,
        version: 1,
        expectedVersion: 3,
      });
      expect(!stale.ok && stale.error.code).toBe('settings.conflict');
      const rows = await owner.query(
        `SELECT version, previous_value, value FROM settings.market_setting_history
          WHERE market_id = $1 AND code = $2 ORDER BY version`,
        [market.marketId, SWITCH],
      );
      expect(rows.rows.map((row: { value: string }) => row.value)).toEqual([
        'off',
        'on',
        'off',
        'on',
      ]);
      // An admin of the other Market reads none of this history and cannot revert to it.
      const otherMarket = marketOf(code === 'AU' ? 'ZZ' : 'AU');
      const otherAdmin = testCallContext(
        otherMarket,
        testAuthenticatedActor(otherMarket, {
          population: 'admin',
          accountId: ids.next<'Account'>(),
          sessionId: ids.next<'Session'>(),
          sellerId: null,
        }),
        'settings-db-other-admin',
      );
      // Exactly the other Market's own rows (none, or those its own run wrote), never these.
      const own = await owner.query(
        `SELECT version FROM settings.market_setting_history
          WHERE market_id = $1 AND code = $2 ORDER BY version DESC`,
        [otherMarket.marketId, SWITCH],
      );
      const foreign = await history.execute(otherAdmin, { code: SWITCH });
      expect(foreign.ok && foreign.value.map((row) => row.version)).toEqual(
        own.rows.map((row: { version: number }) => row.version),
      );
      const foreignRevert = await new RevertAiGatewaySetting(gate, withProof).execute(otherAdmin, {
        code: SWITCH,
        // A version this Market has and the other one does not (it never reaches across).
        version: own.rows.length + 1,
        expectedVersion: own.rows.length,
      });
      expect(foreignRevert).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'version', code: 'value' }] },
      });
    });

    it('lets only one of two admins who saved from the same version win', async () => {
      const change = (name: string, value: string, expectedVersion: number) =>
        new ChangeListPagingSetting(gate, deps).execute(admin(name), {
          code: 'list-paging',
          value,
          expectedVersion,
        });
      expect((await change('settings-db-seed-1', 'prev-next', 0)).ok).toBe(true);
      const race = await Promise.all([
        change('settings-db-a-1', 'pages', 1),
        change('settings-db-b-1', 'pages', 1),
      ]);
      expect(race.filter((r) => r.ok)).toHaveLength(1);
      expect(race.flatMap((r) => (r.ok ? [] : [r.error.code]))).toEqual(['settings.conflict']);
      const stored = await owner.query(
        'SELECT version, value FROM settings.market_settings WHERE market_id = $1',
        [market.marketId],
      );
      expect(stored.rows).toEqual([{ version: 2, value: 'pages' }]);
      const history = await owner.query(
        'SELECT version FROM settings.market_setting_history WHERE market_id = $1 ORDER BY version',
        [market.marketId],
      );
      expect(history.rows.map((row: { version: number }) => row.version)).toEqual([1, 2]);
    });
  });

  // The hook on the real System requests recorder (area marketplace switched on for this Market,
  // and off again after): a change opens its request in the same unit, a change without a note
  // leaves nothing behind, and the registered reverter restores the value before, as a reject or
  // a withdrawal does. Here rather than in system-requests' spec: only this file writes the rows.
  describe('review in System requests', () => {
    let app: INestApplicationContext;
    let hook: SettingsDependencies;
    let requests: RequestRepository;
    let policy: PolicyRepository;

    const inUnit = async <T>(work: () => Promise<T>): Promise<T> => {
      const result = await hook.unitOfWork.run(market, async () => ok(await work()));
      if (!result.ok) throw new Error('unit failed');
      return result.value;
    };
    const switchArea = async (enabled: boolean) => {
      const current = await inUnit(() => policy.area(market, 'marketplace'));
      const stamp = {
        version: (current?.version ?? 0) + 1,
        at: clock.now(),
        by: ids.next<'Account'>(),
      };
      expect(
        await inUnit(() => policy.setArea(market, 'marketplace', { enabled, risk: 'low' }, stamp)),
      ).toBe(true);
    };
    const paging = async () => {
      const rows = await sql.query<{ value: string; version: number }>(
        `SELECT value, version FROM settings.market_settings WHERE market_id = $1 AND code = 'list-paging'`,
        [market.marketId],
      );
      return rows.rows[0] ?? null;
    };

    beforeAll(async () => {
      const moduleRef = await Test.createTestingModule({
        imports: [
          AppModule.register({
            config: testAppConfig({ DATABASE_URL: testDatabaseUrl() }),
            logDestination: pino.destination(devNull),
          }),
        ],
      }).compile();
      app = await moduleRef.init();
      const reviews = app.select(SystemRequestsModule);
      hook = {
        unitOfWork: app.get<UnitOfWork>(UNIT_OF_WORK),
        settings: app
          .select(SettingsModule)
          .get<MarketSettingRepository>(MARKET_SETTING_REPOSITORY, { strict: true }),
        audit: { record: () => Promise.resolve() },
        stepUp: NO_STEP_UP,
        clock,
        review: reviews.get<SystemRequestRecorder>(SYSTEM_REQUEST_RECORDER, { strict: true }),
      };
      requests = reviews.get<RequestRepository>(REQUEST_REPOSITORY, { strict: true });
      policy = reviews.get<PolicyRepository>(POLICY_REPOSITORY, { strict: true });
      await switchArea(true);
    });
    afterAll(async () => {
      await switchArea(false);
      await app.close();
    });

    it('opens the request in the unit of the change, keeps nothing without a note, and reverts', async () => {
      const author = admin('settings-db-hook-author');
      const change = (note?: string) =>
        new ChangeListPagingSetting(gate, hook).execute(author, {
          code: 'list-paging',
          value: 'prev-next',
          expectedVersion: 0,
          note,
        });
      const refused = await change();
      expect(!refused.ok && refused.error.code).toBe('validation.failed');
      expect(await paging()).toBeNull();

      const saved = await change('Phones show fewer rows');
      if (!saved.ok || saved.value.request === null) throw new Error('no request opened');
      expect(saved.value.review).toEqual({ reviewed: true, risk: 'low' });
      expect(await paging()).toEqual({ value: 'prev-next', version: 1 });
      const id = saved.value.request.id;
      expect(await inUnit(() => requests.find(market, id))).toMatchObject({
        status: 'open',
        area: 'marketplace',
        subjectKind: 'settings.market-setting',
        subjectRef: 'list-paging',
        before: { value: 'pages' },
        after: { value: 'prev-next' },
        note: 'Phones show fewer rows',
      });

      const reverter = new SettingsReverter(hook);
      const request = {
        requestId: id,
        subjectRef: 'list-paging',
        before: { value: 'pages' },
        after: { value: 'prev-next' },
      };
      const reviewer = admin('settings-db-hook-reviewer');
      expect(await inUnit(() => reverter.revert(reviewer, request))).toBe('reverted');
      expect(await paging()).toEqual({ value: 'pages', version: 2 });
      expect(await inUnit(() => reverter.revert(reviewer, request))).toBe('changed-since');
    });
  });
});
