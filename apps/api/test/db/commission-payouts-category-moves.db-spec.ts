import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type {
  CategoryMove,
  OfferCategory,
} from '../../src/modules/commission-payouts/domain/offer-category';
import { PrismaOfferCategoryRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-offer-category.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// What an Offer pays its commission by, and the changes its seller was told of (ADR-0077), as the
// application role in both Market fixtures: written, read back, and what the table refuses.

const T0 = Temporal.Instant.from('2027-01-10T02:00:00Z');
const START = T0.add({ hours: 730 });
const [CHECK, REFUSED, DENIED] = ['23514', '23001', '42501'];

describe.each(TEST_MARKETS)('moved products in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const ids = new UuidV7IdGenerator(new FixedClock(T0));
  const [from, to, root] = [1, 2, 3].map(() => ids.next<'Category'>()) as [
    Id<'Category'>,
    Id<'Category'>,
    Id<'Category'>,
  ];
  let db: Persistence;
  let store: PrismaOfferCategoryRepository;
  let sql: Client;
  let owner: Client;

  const clean = async () => {
    await owner.query('DELETE FROM commission_payouts.offer_categories');
    await owner.query('BEGIN');
    await owner.query('ALTER TABLE commission_payouts.category_moves DISABLE TRIGGER USER');
    await owner.query('DELETE FROM commission_payouts.category_moves');
    await owner.query('ALTER TABLE commission_payouts.category_moves ENABLE TRIGGER USER');
    await owner.query('COMMIT');
  };
  beforeAll(async () => {
    db = createPersistence();
    store = new PrismaOfferCategoryRepository(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await sql.connect();
    await owner.connect();
  });
  beforeEach(clean);
  afterAll(async () => {
    await clean();
    await db.close();
    await sql.end();
    await owner.end();
  });

  const inUnit = async <T>(work: () => Promise<T>, target: MarketContext = market): Promise<T> => {
    const result: Result<T, never> = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const offer = (over: Partial<OfferCategory> = {}): OfferCategory => ({
    ...{ offerId: ids.next<'Offer'>(), sellerId: ids.next<'Seller'>() },
    ...{ path: [from, root], names: ['Dates', 'Pantry'], since: null, move: null },
    ...over,
  });
  const move = (over: Partial<CategoryMove> = {}): CategoryMove => ({
    ...{ id: ids.next<'CategoryMove'>(), sellerId: ids.next<'Seller'>() },
    ...{ from: 'Pantry > Dates', to: 'Pantry > Sweets', beforeBps: -200, afterBps: 300 },
    ...{ products: 3, createdAt: T0, startsAt: START, cancelled: null },
    ...over,
  });
  const refusedWith = (work: Promise<unknown>, state: string) =>
    expect(work).rejects.toMatchObject({ code: state });

  it('writes Offers down in the place of what was there, and forgets them, in one Market', async () => {
    // Ids made in one millisecond are in no order.
    const [first, second] = [offer(), offer()].sort((a, b) => (a.offerId < b.offerId ? -1 : 1)) as [
      OfferCategory,
      OfferCategory,
    ];
    const theirs = offer({ since: ids.next<'ProductRevision'>() });
    await inUnit(() => store.replace(market, [first, second]));
    await inUnit(() => store.replace(other, [theirs]), other);
    const change = move();
    const moved = { ...second, move: { id: change.id, path: [to, root], startsAt: START } };
    await inUnit(async () => {
      await store.addMove(market, change);
      await store.replace(market, [moved]);
    });
    const all = [first, second, theirs].map(({ offerId }) => offerId);
    expect([...(await inUnit(() => store.of(market, all))).values()]).toEqual(
      expect.arrayContaining([first, moved]),
    );
    expect(await inUnit(() => store.between(market, first.offerId, null))).toEqual([
      second.offerId,
    ]);
    expect(await inUnit(() => store.between(market, null, first.offerId))).toEqual([first.offerId]);
    await inUnit(() => store.remove(market, [first.offerId]));
    expect(await inUnit(() => store.clear(market))).toBe(1);
    expect([...(await inUnit(() => store.of(other, all), other)).values()]).toEqual([theirs]);
  });

  it('finds the changes no Offer waits for, and cancels one once', async () => {
    const [waited, left, started] = [move(), move(), move({ startsAt: T0.add({ hours: 720 }) })];
    const now = T0.add({ hours: 720 });
    await inUnit(async () => {
      for (const change of [waited, left, started]) await store.addMove(market, change);
      await store.replace(market, [
        offer({ move: { id: waited.id, path: [to, root], startsAt: START } }),
      ]);
    });
    expect(await inUnit(() => store.withoutOffers(market, now))).toEqual([
      { id: left.id, beforeBps: -200, products: 3 },
    ]);
    expect(await inUnit(() => store.withoutOffers(other, now), other)).toEqual([]);
    const cancelled = { at: now, told: true };
    await inUnit(() => store.cancelMove(market, left.id, cancelled));
    await inUnit(() => store.cancelMove(market, left.id, { at: now, told: false }));
    expect(await inUnit(() => store.withoutOffers(market, now))).toEqual([]);
    expect(await inUnit(() => store.waitingMoves(market, now))).toEqual(
      [waited, { ...left, cancelled }].sort((a, b) => (a.id < b.id ? -1 : 1)),
    );
  });

  it('refuses a change with less than 30 days, and one that is written again', async () => {
    const early = move({ startsAt: T0.add({ hours: 719 }) });
    await expect(inUnit(() => store.addMove(market, early))).rejects.toThrow(
      'category_moves_notice_check',
    );
    const change = move();
    await inUnit(() => store.addMove(market, change));
    const update = (set: string, client = owner) =>
      client.query(`UPDATE commission_payouts.category_moves SET ${set} WHERE id = $1`, [
        change.id,
      ]);
    await refusedWith(update('after_bps = 0'), REFUSED);
    await refusedWith(update('after_bps = 0', sql), DENIED);
    await refusedWith(update('cancelled_at = starts_at, cancelled_told = true'), CHECK);
    await refusedWith(update('cancelled_at = created_at'), CHECK);
    await refusedWith(update("cancelled_at = '-infinity', cancelled_told = false"), CHECK);
    await refusedWith(
      owner.query('DELETE FROM commission_payouts.category_moves WHERE id = $1', [change.id]),
      REFUSED,
    );
    await refusedWith(
      sql.query('UPDATE commission_payouts.offer_categories SET names = path::text[]'),
      DENIED,
    );
  });

  it('refuses an Offer without a category, and a new path without a change', async () => {
    const insert = (path: string, names: string, movedPath: string) =>
      sql.query(
        `INSERT INTO commission_payouts.offer_categories
           (market_id, offer_id, tenant_id, seller_id, path, names, moved_path)
         VALUES ($1, $2, $3, $4, ${path}, ${names}, ${movedPath})`,
        [market.marketId, ids.next<'Offer'>(), market.tenantId, ids.next<'Seller'>()],
      );
    const none = "'{}'";
    await refusedWith(insert(none, none, none), CHECK);
    await refusedWith(insert(`ARRAY['${from}'::uuid]`, none, none), CHECK);
    await refusedWith(insert(`ARRAY['${from}'::uuid]`, "'{Dates}'", 'NULL'), CHECK);
    await refusedWith(insert(`ARRAY['${from}'::uuid]`, "'{Dates}'", `ARRAY['${to}'::uuid]`), CHECK);
    await insert(`ARRAY['${from}'::uuid]`, "'{Dates}'", none);
  });
});
