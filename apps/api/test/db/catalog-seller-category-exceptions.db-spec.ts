import { randomUUID } from 'node:crypto';
import { Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import type { SellerCategoryExceptionRecord } from '../../src/modules/catalog/application/business-activities/seller-category-exceptions';
import { PrismaSellerCategoryExceptionRepository } from '../../src/modules/catalog/infrastructure/prisma-seller-category-exception.repository';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { sqlState } from './sql-state';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// Per-seller category exceptions (business activities v2 phase 4) on PostgreSQL, for both Market
// fixtures: the CHECKs and the unique seller and category, the repository (live categories by the
// end, add skipping a taken pair, replace an ended one, remove only the seller's own) and Market
// isolation. The grants are checked by the privilege test (expected-privileges.ts).

const T0 = Temporal.Instant.from('2026-12-19T00:00:00Z');
const T1 = Temporal.Instant.from('2026-12-19T01:00:00Z');
const T2 = Temporal.Instant.from('2026-12-19T02:00:00Z');
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));
const tag = (): string => randomUUID().replaceAll('-', '').slice(0, 10);

describe.each(TEST_MARKETS)(
  'catalog seller category exceptions in market %s (database integration)',
  (code) => {
    const market = marketOf(code);
    const other = marketOf(otherMarketOf(code));
    const categories: string[] = [];
    let persistence: Persistence;
    let repository: PrismaSellerCategoryExceptionRepository;
    let sql: Client;
    let owner: Client;

    beforeAll(async () => {
      persistence = createPersistence();
      repository = new PrismaSellerCategoryExceptionRepository(persistence.service);
      sql = new Client({ connectionString: testDatabaseUrl() });
      owner = new Client({ connectionString: ownerTestDatabaseUrl() });
      await Promise.all([sql.connect(), owner.connect()]);
    });
    afterAll(async () => {
      await owner.query(
        `DELETE FROM catalog.category_exceptions WHERE category_id = ANY($1::uuid[])`,
        [categories],
      );
      await owner.query(`DELETE FROM catalog.platform_categories WHERE id = ANY($1::uuid[])`, [
        categories,
      ]);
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

    async function insertCategory(target = market): Promise<Id<'Category'>> {
      const id = uuid7();
      categories.push(id);
      await sql.query(
        `INSERT INTO catalog.platform_categories
           (id, market_id, tenant_id, slug, status, created_by_kind, version, created_at)
         VALUES ($1, $2, $3, $4, 'active', 'seed', 1, $5)`,
        [id, target.marketId, target.tenantId, `ex-${tag()}`, T0.toString()],
      );
      return id as Id<'Category'>;
    }

    const record = (
      sellerId: Id<'Seller'>,
      categoryId: Id<'Category'>,
      endsAt: Temporal.Instant | null = null,
    ): SellerCategoryExceptionRecord => ({
      id: uuid7() as Id<'SellerCategoryException'>,
      sellerId,
      categoryId,
      reason: 'Sells bread from a partner bakery',
      endsAt,
      createdByAccountId: uuid7() as Id<'Account'>,
      createdAt: T0,
    });

    const insertRow = async (overrides: Record<string, unknown>) => {
      const row = {
        id: uuid7(),
        market_id: market.marketId,
        tenant_id: market.tenantId,
        seller_id: uuid7(),
        category_id: await insertCategory(),
        reason: 'ok',
        ends_at: null,
        created_by_account_id: uuid7(),
        created_at: T1.toString(),
        ...overrides,
      };
      const columns = Object.keys(row);
      return sqlState(
        sql,
        `INSERT INTO catalog.category_exceptions (${columns.join(', ')})
         VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
        Object.values(row),
      );
    };

    it('keeps the CHECKs: reason, end after creation, and a known category', async () => {
      expect(await insertRow({ reason: '' })).toBe('23514');
      expect(await insertRow({ reason: ' padded ' })).toBe('23514');
      expect(await insertRow({ reason: 'x'.repeat(301) })).toBe('23514');
      expect(await insertRow({ reason: 'two\nlines' })).toBe('23514');
      expect(await insertRow({ ends_at: T0.toString() })).toBe('23514');
      expect(await insertRow({ ends_at: T1.toString() })).toBe('23514');
      expect(await insertRow({ category_id: uuid7() })).toBe('23503');
      expect(await insertRow({ ends_at: T2.toString() })).toBeNull();
    });

    it('stores, lists and answers the live categories by their end', async () => {
      const sellerId = uuid7() as Id<'Seller'>;
      const forever = await insertCategory();
      const later = await insertCategory();
      const ended = await insertCategory();
      const rows = [
        record(sellerId, forever),
        record(sellerId, later, T2),
        record(sellerId, ended, T1),
      ];
      expect(await inUnit(() => repository.add(market, rows))).toBe(3);

      const listed = await inUnit(() => repository.listForSeller(market, sellerId));
      expect(listed.map((row) => row.categoryId).sort()).toEqual([forever, later, ended].sort());
      expect(listed.find((row) => row.categoryId === later)?.endsAt?.equals(T2)).toBe(true);
      const live = await inUnit(() => repository.liveCategoryIds(market, sellerId, T1));
      expect([...live].sort()).toEqual([forever, later].sort());
      const atT2 = await inUnit(() => repository.liveCategoryIds(market, sellerId, T2));
      expect(atT2).toEqual([forever]);
    });

    it('skips a seller and category already held, and replaces an ended one', async () => {
      const sellerId = uuid7() as Id<'Seller'>;
      const category = await insertCategory();
      expect(await inUnit(() => repository.add(market, [record(sellerId, category, T1)]))).toBe(1);
      expect(await inUnit(() => repository.add(market, [record(sellerId, category)]))).toBe(0);
      // Not ended yet at T0: nothing removed.
      expect(await inUnit(() => repository.removeEnded(market, sellerId, [category], T0))).toBe(0);
      expect(await inUnit(() => repository.removeEnded(market, sellerId, [category], T1))).toBe(1);
      expect(await inUnit(() => repository.add(market, [record(sellerId, category)]))).toBe(1);
      expect(await inUnit(() => repository.liveCategoryIds(market, sellerId, T2))).toEqual([
        category,
      ]);
    });

    it("removes only the seller's own exception", async () => {
      const sellerId = uuid7() as Id<'Seller'>;
      const row = record(sellerId, await insertCategory());
      await inUnit(() => repository.add(market, [row]));
      const stranger = uuid7() as Id<'Seller'>;
      expect(await inUnit(() => repository.remove(market, stranger, row.id))).toBeNull();
      const removed = await inUnit(() => repository.remove(market, sellerId, row.id));
      expect(removed?.id).toBe(row.id);
      expect(await inUnit(() => repository.remove(market, sellerId, row.id))).toBeNull();
      expect(await inUnit(() => repository.listForSeller(market, sellerId))).toEqual([]);
    });

    it("never reads or removes another Market's exception", async () => {
      const sellerId = uuid7() as Id<'Seller'>;
      const row = record(sellerId, await insertCategory(other));
      await inUnitOf(other)(() => repository.add(other, [row]));
      expect(await inUnit(() => repository.listForSeller(market, sellerId))).toEqual([]);
      expect(await inUnit(() => repository.liveCategoryIds(market, sellerId, T1))).toEqual([]);
      expect(await inUnit(() => repository.remove(market, sellerId, row.id))).toBeNull();
      expect(await inUnitOf(other)(() => repository.listForSeller(other, sellerId))).toHaveLength(
        1,
      );
    });
  },
);
