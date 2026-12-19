import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { FoodPreferencesRecord } from '../../src/modules/customers/application/ports/food-preferences.repository';
import { RecordingAudit } from '../../src/modules/customers/application/testing/in-memory-account-deletion';
import { ReversibleFoodPreferencesCipher } from '../../src/modules/customers/application/testing/in-memory-food-preferences';
import { SaveFoodPreferences } from '../../src/modules/customers/application/use-cases/save-food-preferences.use-case';
import { ViewFoodPreferences } from '../../src/modules/customers/application/use-cases/view-food-preferences.use-case';
import { FOOD_CONSENT_VERSION } from '../../src/modules/customers/domain/food-preferences';
import { PrismaFoodPreferencesRepository } from '../../src/modules/customers/infrastructure/prisma-food-preferences.repository';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The buyer's food preferences store (DA5) as the application role, in both Market fixtures: one
// row per Market and account, save replaces it, remove deletes it, the CHECKs (sealed format,
// consent version and source, dates), and never a read across Markets or customers. The real
// use case on the real unit of work keeps one row under concurrent saves (the account lock).

const T0 = Temporal.Instant.from('2026-12-19T10:00:00Z');
const CHECK = '23514';
const SEALED = `v1.${'A'.repeat(48)}`;
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

describe.each(TEST_MARKETS)('buyer food preferences store in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  let db: Persistence;
  let store: PrismaFoodPreferencesRepository;
  let sql: Client;

  beforeAll(async () => {
    db = createPersistence();
    store = new PrismaFoodPreferencesRepository(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  const value = async <T>(target: MarketContext, work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const code_ = (promise: Promise<unknown>) =>
    promise.then(
      () => 'allowed',
      (error: { code?: string }) => error.code,
    );
  const record = (accountId: Id<'Account'>, minutes = 0): FoodPreferencesRecord => ({
    accountId,
    sealed: SEALED,
    consentVersion: FOOD_CONSENT_VERSION,
    consentSource: 'account',
    consentedAt: T0.add({ minutes }),
    createdAt: T0,
    updatedAt: T0.add({ minutes }),
  });

  it('saves, replaces and removes a profile, and never reads across Markets or customers', async () => {
    const alice = ids.next<'Account'>();
    const bob = ids.next<'Account'>();
    await value(market, () => store.save(market, record(alice)));
    expect(await value(market, () => store.find(market, alice))).toEqual(record(alice));
    expect(await value(market, () => store.find(market, bob))).toBeNull();
    expect(await value(other, () => store.find(other, alice))).toBeNull();

    const resealed = { ...record(alice, 30), sealed: `v1.${'B'.repeat(48)}` };
    await value(market, () => store.save(market, { ...resealed, consentSource: 'assistant' }));
    expect(await value(market, () => store.find(market, alice))).toEqual({
      ...resealed,
      consentSource: 'assistant',
      createdAt: T0,
    });

    expect(await value(market, () => store.remove(market, bob))).toBe(false);
    expect(await value(other, () => store.remove(other, alice))).toBe(false);
    expect(await value(market, () => store.remove(market, alice))).toBe(true);
    expect(await value(market, () => store.remove(market, alice))).toBe(false);
  });

  it('refuses a damaged row, an unknown consent and scope at the database', async () => {
    const insertRow = (
      sealed: string,
      version = FOOD_CONSENT_VERSION as string,
      source = 'account',
      marketId: string = market.marketId,
      consentedAt = 'now()',
      createdAt = 'now()',
    ) =>
      code_(
        sql.query(
          `INSERT INTO customers.food_preferences (market_id, tenant_id, account_id, content_ciphertext, consent_version, consent_source, consented_at, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, ${consentedAt}, ${createdAt}, now())`,
          [marketId, market.tenantId, ids.next(), sealed, version, source],
        ),
      );
    expect(await insertRow('peanut allergy')).toBe(CHECK);
    expect(await insertRow('v1.short')).toBe(CHECK);
    expect(await insertRow(SEALED, 'yes')).toBe(CHECK);
    expect(await insertRow(SEALED, FOOD_CONSENT_VERSION, 'admin')).toBe(CHECK);
    expect(await insertRow(SEALED, FOOD_CONSENT_VERSION, 'account', 'bad mkt')).toBe(CHECK);
    expect(
      await insertRow(
        SEALED,
        FOOD_CONSENT_VERSION,
        'account',
        market.marketId,
        "now() + interval '1 day'",
      ),
    ).toBe(CHECK);
    expect(
      await insertRow(
        SEALED,
        FOOD_CONSENT_VERSION,
        'account',
        market.marketId,
        'now()',
        "now() + interval '1 day'",
      ),
    ).toBe(CHECK);
    expect(await insertRow(SEALED)).toBe('allowed');
  });

  it('keeps one row when a buyer saves from two tabs at the same time', async () => {
    const accountId = ids.next<'Account'>();
    const context = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'customer',
        accountId,
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
      'food-db-race-abcd',
    );
    const deps = {
      unitOfWork: db.unitOfWork,
      foodPreferences: store,
      foodCipher: new ReversibleFoodPreferencesCipher(),
      clock,
      audit: new RecordingAudit(),
    };
    const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
    const save = new SaveFoodPreferences(gate, deps);
    const saved = await Promise.all(
      ['vegetarian', 'gluten-free', 'low-salt', 'lactose-free'].map((diet) =>
        save.execute(context, {
          consent: true,
          consentVersion: FOOD_CONSENT_VERSION,
          allergens: [],
          diets: [diet],
        }),
      ),
    );
    expect(saved.every((result) => result.ok)).toBe(true);
    const read = await new ViewFoodPreferences(gate, deps).execute(context, {});
    expect(read.ok && read.value.saved && read.value.diets).toHaveLength(1);
    const rows = await sql.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM customers.food_preferences WHERE market_id = $1 AND account_id = $2',
      [market.marketId, accountId],
    );
    expect(rows.rows[0]?.n).toBe(1);
    // Exactly one of the four saves was the first.
    expect(
      deps.audit.entries.filter((e) => (e.after as { firstSave: boolean }).firstSave),
    ).toHaveLength(1);
  });

  it('an erasure delete that waits for the lock removes the row a save committed meanwhile', async () => {
    // The erasure deletes in a READ COMMITTED unit after the lock: it sees the row a save that
    // held the lock committed while it waited (a serializable unit would not, its snapshot
    // being older than the lock).
    const accountId = ids.next<'Account'>();
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const lockTaken = new Promise<void>((resolve) => (locked = resolve));
    const save = db.unitOfWork.run(market, async () => {
      await store.lockAccount(market, accountId);
      locked();
      await held;
      await store.save(market, record(accountId));
      return ok(true);
    });
    await lockTaken;
    const erase = db.unitOfWork.run(market, async () => {
      await store.lockAccount(market, accountId);
      return ok(await store.remove(market, accountId));
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    release();
    expect((await save).ok).toBe(true);
    expect(await erase).toEqual(ok(true));
    expect(await value(market, () => store.find(market, accountId))).toBeNull();
  });
});
