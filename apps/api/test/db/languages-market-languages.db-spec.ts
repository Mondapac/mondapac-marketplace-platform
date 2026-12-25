import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, IdGenerator, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { LanguagesDependencies } from '../../src/modules/languages/application/languages-dependencies';
import { AddLanguage } from '../../src/modules/languages/application/use-cases/add-language.use-case';
import { PublishLanguage } from '../../src/modules/languages/application/use-cases/publish-language.use-case';
import { ReadMarketLanguages } from '../../src/modules/languages/application/use-cases/read-market-languages.use-case';
import { RemoveLanguage } from '../../src/modules/languages/application/use-cases/remove-language.use-case';
import { TurnOffLanguage } from '../../src/modules/languages/application/use-cases/turn-off-language.use-case';
import { ViewLanguageHistory } from '../../src/modules/languages/application/use-cases/view-language-history.use-case';
import { LANGUAGES_EVENTS } from '../../src/modules/languages/domain/events';
import { SUPPORTED_LANGUAGE_CODES } from '../../src/modules/languages';
import { ConfigMarketDefaultLanguage } from '../../src/modules/languages/infrastructure/config-market-default-language';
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
      defaults: new ConfigMarketDefaultLanguage(markets),
      gate: { check: () => Promise.resolve({ ready: true, checksLeft: 0 }) },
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
});
