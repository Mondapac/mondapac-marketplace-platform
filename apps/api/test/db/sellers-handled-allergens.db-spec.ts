import { Logger } from '@nestjs/common';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { HandledAllergens } from '../../src/modules/sellers/application/use-cases/handled-allergens.use-case';
import { StoreSettingsRead } from '../../src/modules/sellers/application/use-cases/store-settings-read.use-case';
import { StoreSettingsSaveHandledAllergens } from '../../src/modules/sellers/application/use-cases/store-settings-save-handled-allergens.use-case';
import { SellerFile } from '../../src/modules/sellers/domain/seller-file';
import { HmacRateCounterKeys } from '../../src/modules/sellers/infrastructure/hmac-rate-counter-keys';
import { MarketConfigMinimumOrderPolicy } from '../../src/modules/sellers/infrastructure/market-config-minimum-order-policy';
import { PrismaSellerFileRepository } from '../../src/modules/sellers/infrastructure/prisma-seller-file.repository';
import { PrismaStoreProfileRepository } from '../../src/modules/sellers/infrastructure/prisma-store-profile.repository';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { InMemoryCounters } from '../support/sellers-submit-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The allergens a seller handles on site on PostgreSQL (diet and allergen plan, decision P2), for
// both Market fixtures, as the application role: the column and its four CHECKs, the optimistic
// version, the approved-only batch read behind `handledAllergensOf`, and the save use case end to
// end over the real unit of work.

const T0 = Temporal.Instant.from('2026-10-15T01:00:00Z');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const policy = new MarketConfigMinimumOrderPolicy(markets);
const ACCOUNT = '01928a3c-0000-7000-8000-0000000000a1' as Id<'Account'>;

beforeAll(() => {
  jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
});
afterAll(() => jest.restoreAllMocks());

describe.each(TEST_MARKETS)('the allergens handled on site in market %s', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  let db: Persistence;
  let sql: Client;
  let owner: Client;
  let files: PrismaSellerFileRepository;
  let profiles: PrismaStoreProfileRepository;
  let audits: AuditEntry[];

  beforeAll(async () => {
    db = createPersistence();
    files = new PrismaSellerFileRepository(db.service);
    profiles = new PrismaStoreProfileRepository(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await sql.connect();
    await owner.connect();
  });
  afterAll(async () => {
    await sql.end();
    await owner.end();
    await db.close();
  });
  beforeEach(() => {
    audits = [];
  });

  async function newSeller(m: MarketContext = market, approved = false): Promise<Id<'Seller'>> {
    clock.advance(Temporal.Duration.from({ milliseconds: 2 }));
    const sellerId = ids.next<'Seller'>();
    const created = await db.unitOfWork.run(m, async () =>
      ok(
        await files.addWithRoots(
          m,
          SellerFile.create({
            sellerId,
            marketId: m.marketId,
            origin: 'self',
            approvalRequiredAtRegistration: true,
            now: T0,
          }),
        ),
      ),
    );
    if (!created.ok) throw new Error('unreachable');
    if (approved) {
      const revisionId = ids.next<'BusinessFileRevision'>();
      await owner.query(
        `INSERT INTO sellers.business_file_revisions
          (id, market_id, tenant_id, seller_id, kind, revision_no, status, author_kind, author_account_id,
           content_ciphertext, content_schema_version, content_hash, operating_timezone, service_area_code,
           register_outcome, register_mismatches, created_at, status_changed_at, decided_at)
         VALUES ($1, $2, $3, $4, 'onboarding', 1, 'approved', 'seller', $5, $6, 1, $7, 'Australia/Brisbane', 'open',
                 'not-performed', '{}', $8, $8, $8)`,
        [
          revisionId,
          m.marketId,
          m.tenantId,
          sellerId,
          ACCOUNT,
          `v1.${'A'.repeat(77)}`,
          `hmac-sha256:${'2'.padStart(64, '0')}`,
          T0.toString(),
        ],
      );
      await owner.query(
        "UPDATE sellers.seller_files SET approved_revision_id = $3, public_store_name = 'Shop' WHERE market_id = $1 AND seller_id = $2",
        [m.marketId, sellerId, revisionId],
      );
    }
    return sellerId;
  }

  const inUnit = async <T>(
    work: () => Promise<T>,
    m: MarketContext = market,
    readOnly = true,
  ): Promise<T> => {
    const result = await db.unitOfWork.run(m, async () => ok(await work()), { readOnly });
    if (!result.ok) throw new Error('unreachable');
    return result.value;
  };

  const write = (sellerId: Id<'Seller'>, set: string, params: unknown[] = []) =>
    sql.query(`UPDATE sellers.store_profiles SET ${set} WHERE market_id = $1 AND seller_id = $2`, [
      market.marketId,
      sellerId,
      ...params,
    ]);

  it('a created store profile handles no allergens, and stores a list under the version', async () => {
    const sellerId = await newSeller(market, true);
    expect((await inUnit(() => profiles.find(market, sellerId)))?.handledAllergens).toEqual([]);

    const change = (expectedVersion: number, handledAllergens: readonly string[]) =>
      inUnit(
        () =>
          profiles.saveHandledAllergens(market, sellerId, {
            expectedVersion,
            handledAllergens,
            changedByAccountId: ACCOUNT,
            changedAt: T0,
          }),
        market,
        false,
      );
    expect(await change(1, ['peanut', 'sesame'])).toBe(2);
    expect(await inUnit(() => profiles.find(market, sellerId))).toMatchObject({
      version: 2,
      handledAllergens: ['peanut', 'sesame'],
    });
    // A stale version writes nothing.
    expect(await change(1, ['milk'])).toBeNull();
    expect(await change(2, [])).toBe(3);
    const row = await sql.query(
      'SELECT handled_allergens AS list, handled_allergens_changed_by_account_id AS who FROM sellers.store_profiles WHERE seller_id = $1',
      [sellerId],
    );
    expect(row.rows[0]).toEqual({ list: [], who: ACCOUNT });
  });

  it('refuses rows the four CHECKs forbid', async () => {
    const sellerId = await newSeller(market, true);
    const stamp = `handled_allergens_changed_at = now(), handled_allergens_changed_by_account_id = '${ACCOUNT}'`;
    const many = Array.from({ length: 33 }, (_, index) => `'c${index}'`).join(',');
    const bad: [string, string][] = [
      ['more than 32 codes', `handled_allergens = ARRAY[${many}], ${stamp}`],
      ['a NULL code', `handled_allergens = ARRAY['milk', NULL], ${stamp}`],
      ['a list with no change record', "handled_allergens = ARRAY['milk']"],
      ['a half change record', 'handled_allergens_changed_at = now()'],
    ];
    for (const [name, set] of bad) {
      expect([name, await write(sellerId, set).catch((e: { code: string }) => e.code)]).toEqual([
        name,
        '23514',
      ]);
    }
    await expect(
      write(sellerId, `handled_allergens = ARRAY['milk'], ${stamp}`),
    ).resolves.toBeDefined();
  });

  it('reads the handled allergens in one batch: approved sellers only, this Market only', async () => {
    const none = await newSeller(market, true);
    const set = await newSeller(market, true);
    const pending = await newSeller();
    const foreign = await newSeller(other, true);
    const stamp = `handled_allergens_changed_at = now(), handled_allergens_changed_by_account_id = '${ACCOUNT}'`;
    await write(set, `handled_allergens = ARRAY['egg', 'milk'], ${stamp}`);

    const found = await inUnit(() =>
      profiles.approvedHandledAllergens(market, [none, set, pending, foreign]),
    );

    expect(found).toEqual(
      new Map([
        [none, []],
        [set, ['egg', 'milk']],
      ]),
    );
  });

  describe('the use cases over the real unit of work', () => {
    const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
    const counters = new InMemoryCounters();
    const contextOf = (sellerId: Id<'Seller'>, m: MarketContext = market) =>
      testCallContext(
        m,
        testAuthenticatedActor(m, {
          population: 'seller',
          accountId: ACCOUNT,
          sessionId: ids.next<'Session'>(),
          sellerId,
        }),
      );
    const build = () => {
      const shared = {
        unitOfWork: db.unitOfWork,
        storeProfiles: profiles,
        minimumOrderPolicy: policy,
      };
      return {
        read: new StoreSettingsRead(gate, shared),
        save: new StoreSettingsSaveHandledAllergens(gate, {
          ...shared,
          audit: {
            record: (_context, entry) => {
              audits.push(entry);
              return Promise.resolve();
            },
          },
          counters,
          counterKeys: new HmacRateCounterKeys(new Uint8Array(32).fill(7)),
          clock,
          ids,
          outbox: { append: () => Promise.resolve() },
        }),
        batch: new HandledAllergens(gate, shared),
      };
    };

    it('saves in the shared order, reads back, skips a same save, refuses a stale version, and audits', async () => {
      const sellerId = await newSeller(market, true);
      const { read, save, batch } = build();
      const context = contextOf(sellerId);

      expect(
        await save.execute(context, { expectedVersion: 1, handledAllergens: ['sesame', 'peanut'] }),
      ).toMatchObject({ ok: true, value: { version: 2, handledAllergens: ['peanut', 'sesame'] } });
      expect(await read.execute(context, {})).toMatchObject({
        ok: true,
        value: { version: 2, handledAllergens: ['peanut', 'sesame'] },
      });
      // The same set in another order changes nothing.
      expect(
        await save.execute(context, { expectedVersion: 2, handledAllergens: ['sesame', 'peanut'] }),
      ).toMatchObject({ ok: true, value: { version: 2 } });
      expect(await save.execute(context, { expectedVersion: 1, handledAllergens: [] })).toEqual({
        ok: false,
        error: { code: 'conflict.stale' },
      });
      expect(audits.map((entry) => [entry.action, entry.before, entry.after])).toEqual([
        [
          'sellers.handled-allergens.changed',
          { allergens: [] },
          { allergens: ['peanut', 'sesame'] },
        ],
      ]);
      const anonymous = testCallContext(market, 'anonymous');
      expect(await batch.execute(anonymous, { sellerIds: [sellerId] })).toEqual({
        ok: true,
        value: new Map([[sellerId, ['peanut', 'sesame']]]),
      });
    });

    it('refuses an unknown code, a repeat, a seller not approved, and another Market', async () => {
      const sellerId = await newSeller(market, true);
      const pending = await newSeller();
      const foreign = await newSeller(other, true);
      const { save } = build();

      expect(
        await save.execute(contextOf(sellerId), {
          expectedVersion: 1,
          handledAllergens: ['milk', 'chocolate', 'milk'],
        }),
      ).toEqual({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [
            { path: 'handledAllergens.1', code: 'unknown' },
            { path: 'handledAllergens.2', code: 'duplicate' },
          ],
        },
      });
      expect(
        await save.execute(contextOf(pending), { expectedVersion: 1, handledAllergens: ['milk'] }),
      ).toEqual({ ok: false, error: { code: 'access.denied' } });
      expect(
        await save.execute(contextOf(foreign), { expectedVersion: 1, handledAllergens: ['milk'] }),
      ).toEqual({ ok: false, error: { code: 'file.not-found' } });
      expect(await inUnit(() => profiles.find(market, sellerId))).toMatchObject({ version: 1 });
      expect(audits).toHaveLength(0);
    });
  });
});
