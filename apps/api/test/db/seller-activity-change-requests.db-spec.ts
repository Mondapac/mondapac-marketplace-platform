import { Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { PrismaSellerActivityChangeRequestRepository } from '../../src/modules/sellers/infrastructure/prisma-seller-activity-change-request.repository';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { sqlState } from './sql-state';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// Seller activity change requests (business activities v2 phase 3) on PostgreSQL, for both Market
// fixtures: the CHECKs, one open request per seller, the repository (create, compare-and-set
// decision, queue filters and store-name search, Market isolation) and the least-privilege grants
// as the application role (no delete, no update of the request itself).

const T0 = Temporal.Instant.from('2026-12-19T00:00:00Z');
const T1 = Temporal.Instant.from('2026-12-19T01:00:00Z');
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));

describe.each(TEST_MARKETS)(
  'seller activity change requests in market %s (database integration)',
  (code) => {
    const market = marketOf(code);
    const other = marketOf(otherMarketOf(code));
    const created: string[] = [];
    let persistence: Persistence;
    let repository: PrismaSellerActivityChangeRequestRepository;
    let sql: Client;
    let owner: Client;

    beforeAll(async () => {
      persistence = createPersistence();
      repository = new PrismaSellerActivityChangeRequestRepository(persistence.service);
      sql = new Client({ connectionString: testDatabaseUrl() });
      owner = new Client({ connectionString: ownerTestDatabaseUrl() });
      await Promise.all([sql.connect(), owner.connect()]);
    });
    afterAll(async () => {
      for (const sellerId of created) {
        for (const table of ['seller_activity_change_requests', 'seller_files']) {
          await owner.query(`DELETE FROM sellers.${table} WHERE seller_id = $1`, [sellerId]);
        }
      }
      await Promise.all([sql.end(), owner.end(), persistence.close()]);
    });

    const inUnitOf =
      (target: typeof market) =>
      <T>(work: () => Promise<T>): Promise<T> =>
        persistence.unitOfWork
          .run(target, async () => ({ ok: true as const, value: await work() }))
          .then((result) => {
            if (!result.ok) throw new Error('unit failed');
            return result.value;
          });
    const inUnit = inUnitOf(market);

    async function insertSeller(
      target = market,
      storeName: string | null = null,
    ): Promise<Id<'Seller'>> {
      const sellerId = uuid7();
      created.push(sellerId);
      const key = storeName === null ? null : storeName.toLowerCase();
      await sql.query(
        `INSERT INTO sellers.seller_files
           (seller_id, market_id, tenant_id, origin, approval_required_at_registration,
            draft_complete, last_changed_at, version, created_at, store_name, store_name_key)
         VALUES ($1, $2, $3, 'self', true, false, now(), 1, now(), $4, $5)`,
        [sellerId, target.marketId, target.tenantId, storeName, key],
      );
      return sellerId as Id<'Seller'>;
    }

    const insertRow = (sellerId: string, overrides: Record<string, unknown> = {}) => {
      const main = uuid7();
      const row = {
        id: uuid7(),
        market_id: market.marketId,
        tenant_id: market.tenantId,
        seller_id: sellerId,
        status: 'open',
        version: 1,
        before_main_id: null,
        before_extra_ids: [],
        requested_main_id: main,
        requested_extra_ids: [],
        note: '',
        requested_by: uuid7(),
        requested_at: T0.toString(),
        ...overrides,
      };
      const columns = Object.keys(row);
      return sqlState(
        sql,
        `INSERT INTO sellers.seller_activity_change_requests (${columns.join(', ')})
         VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
        Object.values(row),
      );
    };

    const entryOf = (sellerId: Id<'Seller'>, at = T0) => ({
      id: uuid7() as Id<'SellerActivityChangeRequest'>,
      sellerId,
      before: { mainActivityId: null, extraActivityIds: [] },
      requested: {
        mainActivityId: uuid7() as Id<'BusinessActivity'>,
        extraActivityIds: [uuid7() as Id<'BusinessActivity'>],
      },
      note: 'We now bake bread.',
      by: uuid7() as Id<'Account'>,
      at,
    });

    it('keeps the CHECKs: status, note, reason, decision columns and the extras', async () => {
      const sellerId = await insertSeller();
      const main = uuid7();
      expect(await insertRow(sellerId, { status: 'pending' })).toBe('23514');
      expect(await insertRow(sellerId, { note: ' padded ' })).toBe('23514');
      expect(await insertRow(sellerId, { note: 'x'.repeat(501) })).toBe('23514');
      expect(await insertRow(sellerId, { version: 0 })).toBe('23514');
      expect(
        await insertRow(sellerId, { requested_main_id: main, requested_extra_ids: [main] }),
      ).toBe('23514');
      expect(
        await insertRow(sellerId, {
          requested_extra_ids: Array.from({ length: 10 }, () => uuid7()),
        }),
      ).toBe('23514');
      expect(await insertRow(sellerId, { requested_extra_ids: null })).toBe('23514');
      // An open request carries no decision; a closed one carries who and when.
      expect(await insertRow(sellerId, { decided_by: uuid7(), decided_at: T1.toString() })).toBe(
        '23514',
      );
      expect(await insertRow(sellerId, { status: 'approved' })).toBe('23514');
      // A turn-down needs a reason; a reason is 1 to 300 characters, trimmed.
      expect(
        await insertRow(sellerId, {
          status: 'turned-down',
          decided_by: uuid7(),
          decided_at: T1.toString(),
        }),
      ).toBe('23514');
      expect(
        await insertRow(sellerId, {
          status: 'turned-down',
          decided_by: uuid7(),
          decided_at: T1.toString(),
          decision_reason: 'x'.repeat(301),
        }),
      ).toBe('23514');
      expect(await insertRow(sellerId, { market_id: 'bad' })).toBe('23514');
      expect(await insertRow(uuid7())).toBe('23503');
    });

    it('holds at most one open request per seller, any number of closed ones', async () => {
      const sellerId = await insertSeller();
      expect(await insertRow(sellerId)).toBeNull();
      expect(await insertRow(sellerId)).toBe('23505');
      for (const status of ['approved', 'withdrawn']) {
        expect(
          await insertRow(sellerId, { status, decided_by: uuid7(), decided_at: T1.toString() }),
        ).toBeNull();
      }
    });

    it('creates, decides once at the version read, and keeps the Market apart', async () => {
      const sellerId = await insertSeller(market, 'Bakers Lane');
      const entry = entryOf(sellerId);
      await inUnit(() => repository.create(market, entry));
      const found = await inUnit(() => repository.findById(market, entry.id));
      expect(found).toMatchObject({
        status: 'open',
        version: 1,
        note: 'We now bake bread.',
        requested: entry.requested,
        before: { mainActivityId: null, extraActivityIds: [] },
      });
      expect(await inUnitOf(other)(() => repository.findById(other, entry.id))).toBeNull();
      expect((await inUnit(() => repository.findOpen(market, sellerId)))?.id).toBe(entry.id);
      expect(await inUnit(() => repository.countSince(market, sellerId, T0))).toBe(1);
      expect(await inUnit(() => repository.countSince(market, sellerId, T1))).toBe(0);

      const decision = {
        status: 'turned-down' as const,
        by: uuid7() as Id<'Account'>,
        at: T1,
        reason: 'Not this month.',
      };
      expect(await inUnit(() => repository.decide(market, entry.id, 2, decision))).toBe(false);
      expect(await inUnitOf(other)(() => repository.decide(other, entry.id, 1, decision))).toBe(
        false,
      );
      expect(await inUnit(() => repository.decide(market, entry.id, 1, decision))).toBe(true);
      expect(await inUnit(() => repository.decide(market, entry.id, 2, decision))).toBe(false);
      const closed = await inUnit(() => repository.findById(market, entry.id));
      expect(closed).toMatchObject({
        status: 'turned-down',
        version: 2,
        decisionReason: 'Not this month.',
      });
      expect(await inUnit(() => repository.findOpen(market, sellerId))).toBeNull();
    });

    it('filters the queue by status, activity, seller, time and store-name prefix', async () => {
      const bakery = await insertSeller(market, 'Zeta Bakery');
      const butcher = await insertSeller(market, 'Zeta Butcher');
      const first = entryOf(bakery, T0);
      const second = entryOf(butcher, T1);
      await inUnit(() => repository.create(market, first));
      await inUnit(() => repository.create(market, second));
      const base = {
        statuses: ['open' as const],
        storeNameKey: null,
        activityId: null,
        sellerId: null,
        from: null,
        to: null,
      };
      const ours = { ...base, storeNameKey: 'zeta b' };
      const oldest = await inUnit(() =>
        repository.page(market, ours, { key: 'requested', direction: 'asc' }, 0, 10),
      );
      expect(oldest.map((row) => row.id)).toEqual([first.id, second.id]);
      expect(
        await inUnit(() => repository.count(market, { ...base, storeNameKey: 'zeta bu' })),
      ).toBe(1);
      expect(
        await inUnit(() =>
          repository.count(market, { ...ours, activityId: second.requested.extraActivityIds[0]! }),
        ),
      ).toBe(1);
      expect(await inUnit(() => repository.count(market, { ...ours, sellerId: bakery }))).toBe(1);
      expect(await inUnit(() => repository.count(market, { ...ours, from: T1 }))).toBe(1);
      expect(
        await inUnit(() => repository.count(market, { ...ours, statuses: ['approved'] })),
      ).toBe(0);
      const ids = await inUnit(() =>
        repository.ids(market, ours, { key: 'decided', direction: 'desc' }, 10),
      );
      expect(new Set(ids)).toEqual(new Set([first.id, second.id]));
      expect(
        (await inUnit(() => repository.byIds(market, [second.id]))).map((row) => row.id),
      ).toEqual([second.id]);
      expect(await inUnitOf(other)(() => repository.count(other, ours))).toBe(0);
    });

    it('lets the application role insert and decide, never delete or rewrite a request', async () => {
      const sellerId = await insertSeller();
      const id = uuid7();
      expect(await insertRow(sellerId, { id })).toBeNull();
      expect(
        await sqlState(sql, 'DELETE FROM sellers.seller_activity_change_requests WHERE id = $1', [
          id,
        ]),
      ).toBe('42501');
      expect(
        await sqlState(
          sql,
          'UPDATE sellers.seller_activity_change_requests SET note = $2 WHERE id = $1',
          [id, 'changed'],
        ),
      ).toBe('42501');
      expect(
        await sqlState(
          sql,
          `UPDATE sellers.seller_activity_change_requests
             SET status = 'withdrawn', version = 2, decided_by = $2, decided_at = now()
           WHERE id = $1`,
          [id, uuid7()],
        ),
      ).toBeNull();
    });
  },
);
