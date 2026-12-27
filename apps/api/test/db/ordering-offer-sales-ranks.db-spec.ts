import { randomUUID } from 'node:crypto';
import { money, ok, Temporal } from '@mondapac/shared-kernel';
import { testReference } from '../support/ordering-fakes';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { CustomerAccountsTiedToStaff } from '../../src/modules/identity/application/use-cases/customer-accounts-tied-to-staff.use-case';
import { PrismaAccountRepository } from '../../src/modules/identity/infrastructure/prisma-account.repository';
import { RebuildOfferSalesRanks } from '../../src/modules/ordering/application/use-cases/rebuild-offer-sales-ranks.use-case';
import { SellerPopularityQuery } from '../../src/modules/ordering/application/use-cases/seller-popularity.use-case';
import { SalesRankedOffersQuery } from '../../src/modules/ordering/application/use-cases/sales-ranked-offers.use-case';
import type { StaffTiesReader } from '../../src/modules/ordering/application/ports/offer-sales-ranks.store';
import type { SalesRankPeriod } from '../../src/modules/ordering/domain/offer-sales-ranks';
import type { OrderState } from '../../src/modules/ordering/domain/order';
import { PrismaOfferSalesRankStore } from '../../src/modules/ordering/infrastructure/prisma-offer-sales-ranks.store';
import { PrismaOrderRepository } from '../../src/modules/ordering/infrastructure/prisma-order.repository';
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
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The sales ranking of showcases phase 1 on PostgreSQL (ordering.offer_sales_ranks), as the
// application role, in both Market fixtures: the 15-minute rebuild ranks Offers by distinct buyer
// accounts of paid orders (3 or more) in 24 hours, 7 days and 30 days; pending and cancelled orders
// and cancelled seller orders do not count; a customer account sharing its address with the
// seller's team does not count for that seller, one sharing it with an admin for nobody (identity's
// real read); Markets stay apart; the table is replaced in full; the read pages Offer ids in rank
// order; the CHECKs and the grants (select, insert, delete only) hold. The same run replaces the
// stores' popularity tiers (ordering.seller_popularity, storefront sellers page phase 3).

const NOW = Temporal.Instant.from('2026-12-22T03:00:00Z');
const CHECK = '23514';
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

describe.each(TEST_MARKETS)('offer sales ranks in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const currency = (target: MarketContext) => (target.marketId === 'AU' ? 'AUD' : 'JPY');
  const clock = new FixedClock(NOW);
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const system = (target: MarketContext) =>
    testCallContext(target, 'system', 'ranks-db-system-abc');
  const anonymous = (target: MarketContext) =>
    testCallContext(target, 'anonymous', 'ranks-db-anon-abcd');
  let db: Persistence;
  let orders: PrismaOrderRepository;
  let store: PrismaOfferSalesRankStore;
  let rebuild: RebuildOfferSalesRanks;
  let query: SalesRankedOffersQuery;
  let ties: CustomerAccountsTiedToStaff;
  let sql: Client;
  let owner: Client;

  beforeAll(async () => {
    db = createPersistence();
    orders = new PrismaOrderRepository(db.service);
    store = new PrismaOfferSalesRankStore(db.service);
    ties = new CustomerAccountsTiedToStaff(gate, {
      unitOfWork: db.unitOfWork,
      accounts: new PrismaAccountRepository(db.service, {} as never), // reads no subject key
    });
    // The facade adapter's job, without Nest: identity's use case with the context unchanged.
    const staffTies: StaffTiesReader = {
      tiedAccounts: async (context: CallContext) => {
        const answer = await ties.execute(context, {});
        if (!answer.ok) throw new Error(answer.error.code);
        return answer.value;
      },
    };
    rebuild = new RebuildOfferSalesRanks(gate, {
      unitOfWork: db.unitOfWork,
      ranks: store,
      staffTies,
      clock,
    });
    query = new SalesRankedOffersQuery(gate, { unitOfWork: db.unitOfWork, ranks: store });
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
    await owner.end();
  });

  const value = async <T>(target: MarketContext, work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };

  type Kind = 'confirmed' | 'pending' | 'cancelled';
  /** One order of the Market with one line per given Offer (one seller order of `sellerId`). */
  const order = (
    target: MarketContext,
    offers: readonly Id<'Offer'>[],
    kind: Kind = 'confirmed',
    confirmedAt: Temporal.Instant = NOW.subtract({ hours: 1 }),
    accountId: Id<'Account'> = ids.next<'Account'>(),
    sellerId: Id<'Seller'> = ids.next<'Seller'>(),
  ): OrderState => {
    const orderId = ids.next<'Order'>();
    const sellerOrderId = ids.next<'SellerOrder'>();
    return {
      id: orderId,
      reference: testReference(),
      marketId: target.marketId,
      accountId,
      status:
        kind === 'confirmed' ? 'confirmed' : kind === 'cancelled' ? 'cancelled' : 'pending-payment',
      cancelReason: kind === 'cancelled' ? 'expired' : null,
      paymentState: kind === 'confirmed' ? 'captured' : 'none',
      total: money(1000n * BigInt(offers.length), currency(target)),
      reservationId: ids.next<'Reservation'>(),
      stripeIdempotencyKey: `checkout-${orderId}`,
      stripePaymentIntentId: kind === 'confirmed' ? `pi_test_${orderId}` : null,
      paymentExpiresAt: NOW.add({ minutes: 30 }),
      createdAt: NOW.subtract({ hours: 48 }),
      confirmedAt: kind === 'confirmed' ? confirmedAt : null,
      cancelledAt: kind === 'cancelled' ? NOW.subtract({ hours: 24 }) : null,
      version: 1,
      taxStrategyId: ids.next<'TaxStrategy'>(),
      platformRegistered: null,
      platformRegistrationPeriodId: null,
      shipToSealed: `v1.ship-to-of-${orderId}`,
      sellerOrders: [
        {
          id: sellerOrderId,
          sellerId,
          position: 1,
          subtotal: 1000n * BigInt(offers.length),
          shipping: 0n,
          discount: 0n,
          shippingDiscount: 0n,
          freeDeliveryReason: null,
          shippingTaxRateBps: null,
          shippingTax: null,
          shippingTaxInclusive: null,
          sellerRegistered: null,
          registrationPeriodId: null,
          total: 1000n * BigInt(offers.length),
          fulfilment: 'to-ship',
          carrier: null,
          trackingRef: null,
          shippedAt: null,
          deliveredAt: null,
          inventoryRecordedAt: null,
          cancelledAt: null,
          ledgerState: 'pending',
          deliveryMethod: 'instant',
          deliveryWindow: null,
          readyAt: null,
          readyPrepMinutes: null,
          acceptedAt: null,
          acceptBy: null,
          acceptTargetAt: null,
          readyDeadlineAt: null,
          collectDeadlineAt: null,
          cancelKind: null,
          rejectReason: null,
          deliveryAttention: null,
          buyerFirst: null,
          deliveryQuote: null,
        },
      ],
      lines: offers.map((offerId) => ({
        id: ids.next<'OrderLine'>(),
        sellerOrderId,
        offerId,
        variantId: ids.next<'Variant'>(),
        quantity: 1,
        unitPrice: money(1000n, currency(target)),
        lineAmount: 1000n,
        discountAmount: 0n,
        discountSellerShare: 0n,
        discountPlatformShare: 0n,
        taxInclusive: true,
        reservationLineId: ids.next<'ReservationLine'>(),
        commissionRateBps: 1500,
        commissionRateReason: 'standard',
        exclusiveSeller: false,
        taxRateBps: 1000,
        taxAmount: 91n,
        taxCategoryCode: 'taxable',
      })),
    };
  };
  const place = async (target: MarketContext, ...placed: OrderState[]) => {
    for (const o of placed) await value(target, () => orders.insert(target, o));
  };
  const offer = () => ids.next<'Offer'>();
  const buyer = () => ids.next<'Account'>();
  /** One confirmed order of `offers` for each of `n` new buyers, `hoursAgo` before now. */
  const sold = (target: MarketContext, offers: readonly Id<'Offer'>[], n: number, hoursAgo = 1) =>
    Array.from({ length: n }, () =>
      order(target, offers, 'confirmed', NOW.subtract({ hours: hoursAgo })),
    );

  const run = async (target: MarketContext = market) => {
    const result = await rebuild.execute(system(target), {});
    if (!result.ok) throw new Error('rebuild refused');
    return result.value;
  };
  /** The whole ranking of a period through the read, page by page. */
  const ranking = async (target: MarketContext, period: SalesRankPeriod, limit = 1000) => {
    const all: string[] = [];
    let afterRank = 0;
    for (;;) {
      const page = await query.execute(anonymous(target), { period, afterRank, limit });
      if (!page.ok) throw new Error('read refused');
      all.push(...page.value.offerIds);
      if (page.value.nextAfterRank === null) return all;
      afterRank = page.value.nextAfterRank;
    }
  };
  /** The ranking restricted to this test's Offers, in rank order (other files share the Market). */
  const ranked = async (target: MarketContext, period: SalesRankPeriod, mine: readonly string[]) =>
    (await ranking(target, period)).filter((id) => mine.includes(id));
  const buyersOf = async (target: MarketContext, period: SalesRankPeriod, offerId: string) =>
    (
      await sql.query<{ buyers: number }>(
        `SELECT buyers FROM ordering.offer_sales_ranks
          WHERE market_id = $1 AND period = $2 AND offer_id = $3`,
        [target.marketId, period, offerId],
      )
    ).rows[0]?.buyers ?? null;

  it('ranks by distinct buyers with at least 3, one account counting once, per period', async () => {
    const [a, b, c, d] = [offer(), offer(), offer(), offer()] as const;
    const repeat = buyer();
    await place(
      market,
      ...sold(market, [a], 4),
      ...sold(market, [b], 3),
      // b also sold to 3 more buyers 3 days ago: in 7d and 30d only.
      ...sold(market, [b], 3, 72),
      // one account, five orders, plus one other buyer: never ranked.
      ...Array.from({ length: 5 }, () =>
        order(market, [c], 'confirmed', NOW.subtract({ hours: 1 }), repeat),
      ),
      ...sold(market, [c], 1),
      // three buyers 20 days ago: 30d only.
      ...sold(market, [d], 3, 20 * 24),
    );

    await run();

    const mine = [a, b, c, d];
    expect(await ranked(market, '24h', mine)).toEqual([a, b]);
    expect(await ranked(market, '7d', mine)).toEqual([b, a]);
    expect(await ranked(market, '30d', mine)).toEqual([b, a, d]);
    expect(await buyersOf(market, '24h', b)).toBe(3);
    expect(await buyersOf(market, '7d', b)).toBe(6);
    expect(await buyersOf(market, '24h', c)).toBeNull();
  });

  it('counts only paid orders and parts that were not cancelled, inside the 30 days up to now', async () => {
    const [a, b, c] = [offer(), offer(), offer()] as const;
    const rejected = order(market, [b]);
    await place(
      market,
      ...sold(market, [a], 2),
      order(market, [a], 'pending'),
      order(market, [a], 'cancelled'),
      ...sold(market, [b], 2),
      rejected,
      // the edges: exactly 30 days ago and now are in; a moment outside is not
      order(market, [c], 'confirmed', NOW.subtract({ hours: 30 * 24 })),
      order(market, [c], 'confirmed', NOW),
      order(market, [c], 'confirmed', NOW.add({ milliseconds: 1 })),
      order(market, [c], 'confirmed', NOW.subtract({ hours: 30 * 24, milliseconds: 1 })),
    );
    // The seller cancelled their part of one paid order of b: that line is no sale.
    await owner.query(
      `UPDATE ordering.seller_orders SET cancelled_at = $3, cancel_kind = 'admin'
        WHERE market_id = $1 AND id = $2`,
      [market.marketId, rejected.sellerOrders[0]!.id, NOW.subtract({ minutes: 1 }).toString()],
    );

    await run();

    expect(await ranked(market, '30d', [a, b, c])).toEqual([]);
    await place(market, ...sold(market, [c], 1, 5 * 24));
    await run();
    expect(await ranked(market, '30d', [a, b, c])).toEqual([c]);
    expect(await ranked(market, '7d', [a, b, c])).toEqual([]);
  });

  it("does not count a buyer sharing an address with the seller's team, or with staff for any seller", async () => {
    const shop = ids.next<'Seller'>();
    const elsewhere = ids.next<'Seller'>();
    const insertAccount = async (population: string, email: string) => {
      const id = randomUUID();
      await owner.query(
        `INSERT INTO identity.accounts (id, market_id, tenant_id, population, email,
           email_normalized, display_name, status, signed_up_at, version, created_at)
         VALUES ($1, $2, 'default', $3, $4, $4, 'Person', 'active', now(), 1, now())`,
        [id, market.marketId, population, email],
      );
      return id as Id<'Account'>;
    };
    const tag = randomUUID().slice(0, 8);
    await owner.query(
      `INSERT INTO identity.seller_access (seller_id, market_id, tenant_id, origin, state,
         state_changed_at, reapply_count, registered_at, version, created_at)
       VALUES ($1, $2, 'default', 'self', 'approved', now(), 0, now(), 1, now())`,
      [shop, market.marketId],
    );
    const member = await insertAccount('seller', `owner-${tag}@shop.example`);
    await owner.query(
      `INSERT INTO identity.seller_memberships (id, market_id, tenant_id, account_id, seller_id,
         state, removed_at, version, created_at)
       VALUES ($1, $2, 'default', $3, $4, 'active', NULL, 1, now())`,
      [randomUUID(), market.marketId, member, shop],
    );
    await insertAccount('admin', `admin-${tag}@platform.example`);
    const ownerAsBuyer = await insertAccount('customer', `owner-${tag}@shop.example`);
    const staffAsBuyer = await insertAccount('customer', `admin-${tag}@platform.example`);
    // The same addresses in the other Market are other people.
    const otherOwner = randomUUID();
    await owner.query(
      `INSERT INTO identity.accounts (id, market_id, tenant_id, population, email,
         email_normalized, display_name, status, signed_up_at, version, created_at)
       VALUES ($1, $2, 'default', 'customer', $3, $3, 'P', 'active', now(), 1, now())`,
      [otherOwner, other.marketId, `owner-${tag}@shop.example`],
    );

    const tied = await ties.execute(system(market), {});
    if (!tied.ok) throw new Error('ties refused');
    expect(
      tied.value.filter((t) => [ownerAsBuyer, staffAsBuyer, otherOwner].includes(t.accountId)),
    ).toEqual(
      expect.arrayContaining([
        { accountId: ownerAsBuyer, sellerId: shop },
        { accountId: staffAsBuyer, sellerId: null },
      ]),
    );
    expect(tied.value.some((t) => t.accountId === otherOwner)).toBe(false);
    expect(JSON.stringify(tied.value)).not.toContain('@');

    const [own, theirs] = [offer(), offer()] as const;
    const when = NOW.subtract({ hours: 1 });
    await place(
      market,
      ...Array.from({ length: 2 }, () => order(market, [own], 'confirmed', when, buyer(), shop)),
      order(market, [own], 'confirmed', when, ownerAsBuyer, shop),
      order(market, [own], 'confirmed', when, staffAsBuyer, shop),
      ...Array.from({ length: 2 }, () =>
        order(market, [theirs], 'confirmed', when, buyer(), elsewhere),
      ),
      order(market, [theirs], 'confirmed', when, ownerAsBuyer, elsewhere),
      order(market, [theirs], 'confirmed', when, staffAsBuyer, elsewhere),
    );

    const result = await run();

    expect(result.excludedOrders).toBeGreaterThanOrEqual(3);
    expect(await ranked(market, '24h', [own, theirs])).toEqual([theirs]);
    expect(await buyersOf(market, '24h', theirs)).toBe(3);
  });

  it('keeps each Market apart and replaces the whole ranking on each run', async () => {
    const [a, b] = [offer(), offer()] as const;
    await owner.query(
      `INSERT INTO ordering.offer_sales_ranks VALUES ($1, 'default', '7d', 4999, $2, 9, $3)`,
      [market.marketId, b, NOW.subtract({ hours: 1 }).toString()],
    );
    await place(market, ...sold(market, [a], 2));
    await place(other, ...sold(other, [a], 3));

    await run(market);
    await run(other);

    expect(await ranked(market, '24h', [a, b])).toEqual([]);
    expect(await ranked(market, '7d', [a, b])).toEqual([]);
    expect(await ranked(other, '24h', [a, b])).toEqual([a]);
    const stamps = await sql.query<{ computed_at: Date }>(
      'SELECT DISTINCT computed_at FROM ordering.offer_sales_ranks WHERE market_id = $1',
      [market.marketId],
    );
    expect(stamps.rows.map((r) => r.computed_at.toISOString())).toEqual([
      NOW.toString().replace('Z', '.000Z'),
    ]);

    // Idempotent: a second run gives the same ranking.
    const before = await ranking(market, '30d');
    await run(market);
    expect(await ranking(market, '30d')).toEqual(before);
  });

  it('pages the read by rank and refuses a bad period, rank or limit', async () => {
    const mine = Array.from({ length: 5 }, () => offer());
    // Buyer counts 7, 6, 5, 4, 3: a known order.
    await place(market, ...mine.flatMap((id, at) => sold(market, [id], 7 - at)));
    await run();

    const all = await ranking(market, '24h');
    expect(all.filter((id) => (mine as readonly string[]).includes(id))).toEqual(mine);
    expect(await ranking(market, '24h', 2)).toEqual(all);
    const first = await query.execute(anonymous(market), {
      period: '24h',
      afterRank: 0,
      limit: 1,
    });
    expect(first).toEqual({ ok: true, value: { offerIds: [all[0]], nextAfterRank: 1 } });
    const past = await query.execute(anonymous(market), {
      period: '24h',
      afterRank: 5000,
      limit: 1000,
    });
    expect(past).toEqual({ ok: true, value: { offerIds: [], nextAfterRank: null } });

    for (const bad of [
      { period: '1y', afterRank: 0, limit: 10 },
      { period: '24h', afterRank: -1, limit: 10 },
      { period: '24h', afterRank: 5001, limit: 10 },
      { period: '24h', afterRank: 0, limit: 0 },
      { period: '24h', afterRank: 0, limit: 1001 },
      { period: '24h', afterRank: 0.5, limit: 10 },
    ]) {
      const refused = await query.execute(anonymous(market), bad as never);
      expect(refused).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    }
  });

  it('refuses a bad period, rank, buyer count or scope, and one rank per Offer and period', async () => {
    const [a, b] = [offer(), offer()] as const;
    const insert = (
      marketId: string,
      tenantId: string,
      period: string,
      rank: number,
      offerId: string,
      buyers: number,
    ) =>
      owner.query(`INSERT INTO ordering.offer_sales_ranks VALUES ($1, $2, $3, $4, $5, $6, now())`, [
        marketId,
        tenantId,
        period,
        rank,
        offerId,
        buyers,
      ]);
    await expect(insert(market.marketId, 'default', '1y', 4990, a, 3)).rejects.toMatchObject({
      code: CHECK,
    });
    await expect(insert(market.marketId, 'default', '30d', 0, a, 3)).rejects.toMatchObject({
      code: CHECK,
    });
    await expect(insert(market.marketId, 'default', '30d', 5001, a, 3)).rejects.toMatchObject({
      code: CHECK,
    });
    await expect(insert(market.marketId, 'default', '30d', 4990, a, 2)).rejects.toMatchObject({
      code: CHECK,
    });
    await expect(insert('au', 'default', '30d', 4990, a, 3)).rejects.toMatchObject({ code: CHECK });
    await expect(insert(market.marketId, 'Default', '30d', 4990, a, 3)).rejects.toMatchObject({
      code: CHECK,
    });
    await insert(market.marketId, 'default', '30d', 4990, a, 3);
    await expect(insert(market.marketId, 'default', '30d', 4991, a, 3)).rejects.toMatchObject({
      code: '23505',
    });
    await expect(insert(market.marketId, 'default', '30d', 4990, b, 3)).rejects.toMatchObject({
      code: '23505',
    });
    await owner.query(
      `DELETE FROM ordering.offer_sales_ranks WHERE market_id = $1 AND rank = 4990`,
      [market.marketId],
    );
  });

  it('stores a coarse popularity tier per store, replaced on each run, Markets apart', async () => {
    const [busy, small, few] = [ids.next<'Seller'>(), ids.next<'Seller'>(), ids.next<'Seller'>()];
    const when = NOW.subtract({ hours: 5 * 24 });
    // One Offer per store: the database is shared, and other jobs read these orders too.
    const from = (target: MarketContext, sellerId: Id<'Seller'>, n: number) => {
      const only = [offer()];
      return Array.from({ length: n }, () =>
        order(target, only, 'confirmed', when, buyer(), sellerId),
      );
    };
    await owner.query(`INSERT INTO ordering.seller_popularity VALUES ($1, 'default', $2, 4, $3)`, [
      market.marketId,
      few,
      NOW.subtract({ hours: 1 }).toString(),
    ]);
    await place(
      market,
      ...from(market, busy, 25),
      ...from(market, small, 3),
      ...from(market, few, 2),
    );
    await place(other, ...from(other, few, 3));
    await run(market);
    await run(other);

    const tiers = async (target: MarketContext) => {
      const answer = await new SellerPopularityQuery(gate, {
        unitOfWork: db.unitOfWork,
        ranks: store,
      }).execute(anonymous(target), { sellerIds: [busy, small, few] });
      if (!answer.ok) throw new Error('read refused');
      return answer.value;
    };
    expect(await tiers(market)).toEqual(
      new Map([
        [busy, 2],
        [small, 1],
      ]),
    );
    expect(await tiers(other)).toEqual(new Map([[few, 1]]));

    const popularity = new SellerPopularityQuery(gate, { unitOfWork: db.unitOfWork, ranks: store });
    for (const sellerIds of [['x'], 'x', Array.from({ length: 1001 }, () => busy)]) {
      expect(
        await popularity.execute(anonymous(market), { sellerIds: sellerIds as never }),
      ).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    }
  });

  it('keeps no count in the popularity table, and lets the application only replace rows', async () => {
    const columns = await sql.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'ordering' AND table_name = 'seller_popularity' ORDER BY ordinal_position`,
    );
    expect(columns.rows.map((r) => r.column_name)).toEqual([
      'market_id',
      'tenant_id',
      'seller_id',
      'tier',
      'computed_at',
    ]);
    for (const tier of [0, 5]) {
      await expect(
        owner.query(
          `INSERT INTO ordering.seller_popularity VALUES ($1, 'default', $2, $3, now())`,
          [market.marketId, randomUUID(), tier],
        ),
      ).rejects.toMatchObject({ code: CHECK });
    }
    await expect(
      sql.query(`UPDATE ordering.seller_popularity SET tier = 4 WHERE market_id = $1`, [
        market.marketId,
      ]),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('gives the application role select, insert and delete only, and no buyer column', async () => {
    const columns = await sql.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'ordering' AND table_name = 'offer_sales_ranks' ORDER BY ordinal_position`,
    );
    expect(columns.rows.map((r) => r.column_name)).toEqual([
      'market_id',
      'tenant_id',
      'period',
      'rank',
      'offer_id',
      'buyers',
      'computed_at',
    ]);
    await expect(
      sql.query(`UPDATE ordering.offer_sales_ranks SET buyers = 9 WHERE market_id = $1`, [
        market.marketId,
      ]),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(sql.query(`TRUNCATE ordering.offer_sales_ranks`)).rejects.toMatchObject({
      code: '42501',
    });
  });
});
