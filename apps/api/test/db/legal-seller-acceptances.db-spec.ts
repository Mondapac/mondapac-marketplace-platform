import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { LegalPageVersion } from '../../src/modules/legal';
import { AcceptSellerDocuments } from '../../src/modules/legal/application/use-cases/accept-seller-documents.use-case';
import { PrismaSellerAcceptanceRepository } from '../../src/modules/legal/infrastructure/prisma-seller-acceptance.repository';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { sha256ContentHash } from '../../src/platform/hashing/content-hash';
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
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The seller's acceptances as the application role, in both Market fixtures: two rows per
// acceptance, one per version under concurrent writes, never read across Markets or sellers; no
// role changes a row or empties the table, and the CHECKs refuse a row that proves nothing.

const T0 = Temporal.Instant.from('2026-12-25T09:00:00Z');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

describe.each(TEST_MARKETS)('seller acceptances in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const terms = (versionNo: number): LegalPageVersion => ({
    versionId: ids.next<'StorefrontPageVersion'>(),
    versionNo,
    publishedAt: T0,
    textHash: sha256ContentHash(new TextEncoder().encode(`terms ${versionNo}`)),
  });
  let published = terms(1);
  let db: Persistence;
  let acceptances: PrismaSellerAcceptanceRepository;
  let accept: AcceptSellerDocuments;
  let owner: Client;
  let app: Client;

  beforeAll(async () => {
    db = createPersistence();
    acceptances = new PrismaSellerAcceptanceRepository(db.service);
    accept = new AcceptSellerDocuments(gate, {
      unitOfWork: db.unitOfWork,
      acceptances,
      pages: { publishedVersion: () => Promise.resolve(published) },
      ids,
      clock,
    });
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
    app = new Client({ connectionString: testDatabaseUrl() });
    await app.connect();
  });
  afterAll(async () => {
    await db.close();
    await owner.end();
    await app.end();
  });
  beforeEach(() => {
    published = terms(1);
    clock.set(T0);
  });

  const member = (sellerId: Id<'Seller'>) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'seller',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId,
      }),
      'acc-db-abcd',
    );
  const rowsOf = async (sellerId: string) =>
    (
      await owner.query<Record<string, unknown>>(
        `SELECT * FROM legal.seller_acceptances WHERE seller_id = $1 ORDER BY document DESC, version_no`,
        [sellerId],
      )
    ).rows;
  const read = async <T>(target: typeof market, work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()), {
      readOnly: true,
    });
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };

  it('writes the two rows and reads them for this Market and seller only', async () => {
    const sellerId = ids.next<'Seller'>();
    const caller = member(sellerId);
    expect(await accept.execute(caller, { sellerTerms: 1, licenceStatement: 1 })).toMatchObject({
      ok: true,
    });
    const rows = await rowsOf(sellerId);
    expect(rows).toMatchObject([
      {
        market_id: code,
        document: 'seller-terms',
        version_no: 1,
        page_version_id: published.versionId,
        text_hash: published.textHash,
        correlation_id: 'acc-db-abcd',
      },
      { market_id: code, document: 'licence-statement', version_no: 1, page_version_id: null },
    ]);
    const find = (target: typeof market, seller: Id<'Seller'>) =>
      read(target, () => acceptances.find(target, seller, 'seller-terms', 1));
    expect(await find(market, sellerId)).toMatchObject({ sellerId, acceptedAt: T0 });
    expect(await find(other, sellerId)).toBeNull();
    expect(await find(market, ids.next<'Seller'>())).toBeNull();
  });

  it('keeps the first acceptance when the same version is accepted at the same time', async () => {
    const sellerId = ids.next<'Seller'>();
    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        accept.execute(member(sellerId), { sellerTerms: 1, licenceStatement: 1 }),
      ),
    );
    expect(results[0]!.ok).toBe(true);
    for (const result of results) expect(result).toEqual(results[0]);
    expect(await rowsOf(sellerId)).toHaveLength(2);
  });

  it('finds acceptances by id, of this seller and Market only', async () => {
    const sellerId = ids.next<'Seller'>();
    const first = await accept.execute(member(sellerId), { sellerTerms: 1, licenceStatement: 1 });
    if (!first.ok) throw new Error('refused');
    published = terms(2);
    await accept.execute(member(sellerId), { sellerTerms: 2, licenceStatement: 1 });
    const wanted = [first.value.sellerTerms.id, first.value.licenceStatement.id];
    const found = (target: typeof market, seller: Id<'Seller'>) =>
      read(target, () => acceptances.findByIds(target, seller, wanted));
    expect((await found(market, sellerId)).map((row) => row.id).sort()).toEqual([...wanted].sort());
    expect(await found(market, ids.next<'Seller'>())).toEqual([]);
    expect(await found(other, sellerId)).toEqual([]);
  });

  it('lets no role change a row or empty the table, and deletes those of one seller of one Market', async () => {
    const sellerId = ids.next<'Seller'>();
    await accept.execute(member(sellerId), { sellerTerms: 1, licenceStatement: 1 });
    const update = 'UPDATE legal.seller_acceptances SET version_no = 9';
    const truncate = 'TRUNCATE legal.seller_acceptances';
    // The owner of the table meets the triggers; the application has no grant for either.
    for (const sql of [update, truncate]) {
      await expect(owner.query(sql)).rejects.toMatchObject({ code: '23001' });
    }
    for (const sql of [update, truncate]) {
      await expect(app.query(sql)).rejects.toMatchObject({ code: '42501' });
    }
    expect(await rowsOf(sellerId)).toHaveLength(2);

    // The purge of an application that was never approved (seller sign-up PR 0.6b).
    const kept = ids.next<'Seller'>();
    await accept.execute(member(kept), { sellerTerms: 1, licenceStatement: 1 });
    await expect(app.query('DELETE FROM legal.seller_acceptances')).rejects.toMatchObject({
      code: '23001',
    });
    const erase = (target: typeof market) =>
      db.unitOfWork.run(target, async () => ok(await acceptances.deleteOf(target, sellerId, T0)));
    expect(await erase(market)).toEqual({ ok: true, value: 2 });
    expect(await erase(market)).toEqual({ ok: true, value: 0 });
    expect(await rowsOf(sellerId)).toEqual([]);
    await expect(
      app.query(
        `INSERT INTO legal.seller_acceptances
         SELECT (jsonb_populate_record(a, jsonb_build_object('id', $1::uuid, 'seller_id', $2::uuid))).*
           FROM legal.seller_acceptances a WHERE seller_id = $3 LIMIT 1`,
        [ids.next(), sellerId, kept],
      ),
    ).rejects.toMatchObject({ code: '23001' });
    expect(await rowsOf(kept)).toHaveLength(2);
  });

  it.each([
    ['an unknown document', { document: 'privacy' }, 'document_check'],
    ['terms without their page version', { page_version_id: null }, 'page_version_check'],
    ['a statement with a page version', { document: 'licence-statement' }, 'page_version_check'],
    ['a malformed Market', { market_id: 'au' }, 'market_id_check'],
    ['a malformed tenant', { tenant_id: 'X' }, 'tenant_id_check'],
    ['a malformed correlation id', { correlation_id: 'short' }, 'correlation_id_check'],
    ['version 0', { version_no: 0 }, 'version_no_check'],
    ['a hash of another form', { text_hash: 'abc' }, 'text_hash_check'],
  ])('refuses %s', async (_what, change, constraint) => {
    const row = {
      id: ids.next(),
      market_id: code,
      tenant_id: 'mondapac',
      seller_id: ids.next(),
      account_id: ids.next(),
      document: 'seller-terms',
      version_no: 1,
      page_version_id: ids.next() as string | null,
      text_hash: published.textHash as string,
      accepted_at: new Date(T0.epochMilliseconds),
      correlation_id: 'acc-db-abcd',
      ...change,
    };
    const columns = Object.keys(row);
    await expect(
      owner.query(
        `INSERT INTO legal.seller_acceptances (${columns.join(', ')})
          VALUES (${columns.map((_, index) => `$${index + 1}`).join(', ')})`,
        Object.values(row),
      ),
    ).rejects.toMatchObject({ constraint: `seller_acceptances_${constraint}` });
  });
});
