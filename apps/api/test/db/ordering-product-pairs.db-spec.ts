import { randomUUID } from 'node:crypto';
import { money, ok, Temporal } from '@mondapac/shared-kernel';
import { testReference } from '../support/ordering-fakes';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { CustomerAccountsTiedToStaff } from '../../src/modules/identity/application/use-cases/customer-accounts-tied-to-staff.use-case';
import { PrismaAccountRepository } from '../../src/modules/identity/infrastructure/prisma-account.repository';
import { ProductsBoughtTogetherQuery } from '../../src/modules/ordering/application/use-cases/products-bought-together.use-case';
import { RebuildProductPairs } from '../../src/modules/ordering/application/use-cases/rebuild-product-pairs.use-case';
import type { OrderProducts } from '../../src/modules/ordering/application/ports/order-products';
import type { StaffTiesReader } from '../../src/modules/ordering/application/ports/offer-sales-ranks.store';
import type { OrderState } from '../../src/modules/ordering/domain/order';
import { PrismaOfferSalesRankStore } from '../../src/modules/ordering/infrastructure/prisma-offer-sales-ranks.store';
import { PrismaOrderRepository } from '../../src/modules/ordering/infrastructure/prisma-order.repository';
import { PrismaProductPairStore } from '../../src/modules/ordering/infrastructure/prisma-product-pairs.store';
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
import { productPairsOwnerTestDatabaseUrl, productPairsTestDatabaseUrl } from './test-database';

// "Bought together" per product (related products phase 1, ordering.product_pairs) on PostgreSQL,
// as the application role, in both Market fixtures: the nightly rebuild counts product pairs by
// distinct buyer accounts (3 or more) over 90 days, with all Offers of a product counted together
// (two sellers' buyers add up); pending and cancelled orders and cancelled seller orders do not
// count; a customer account sharing its address with the seller's team does not count for that
// seller's lines, one sharing it with an admin for nobody (identity's real read); a line whose
// Offer catalog does not know is skipped; Markets stay apart; the table is replaced in full; the
// read answers product ids in rank order; the CHECKs and the grants (select, insert, delete only)
// hold. The rebuild reads every paid order of a Market, so the file runs on its own copy of the
// run database (global-setup.ts).

const NOW = Temporal.Instant.from('2026-12-22T03:00:00Z');
const CHECK = '23514';
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

describe.each(TEST_MARKETS)('product pairs in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const currency = (target: MarketContext) => (target.marketId === 'AU' ? 'AUD' : 'JPY');
  const clock = new FixedClock(NOW);
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const system = (target: MarketContext) =>
    testCallContext(target, 'system', 'pairs-db-system-abc');
  const anonymous = (target: MarketContext) =>
    testCallContext(target, 'anonymous', 'pairs-db-anon-abcd');
  /** Catalog's answer, without catalog: each test registers its Offers' products here. */
  const productOfOffer = new Map<string, Id<'Product'>>();
  const products: OrderProducts = {
    productsOf: (_context, offerIds) => {
      if (offerIds.length > 200) return Promise.reject(new Error('batch too large'));
      const found = new Map<Id<'Offer'>, Id<'Product'>>();
      for (const id of offerIds) {
        const product = productOfOffer.get(id);
        if (product !== undefined) found.set(id, product);
      }
      return Promise.resolve(found);
    },
  };
  let db: Persistence;
  let orders: PrismaOrderRepository;
  let store: PrismaProductPairStore;
  let rebuild: RebuildProductPairs;
  let query: ProductsBoughtTogetherQuery;
  let ties: CustomerAccountsTiedToStaff;
  let sql: Client;
  let owner: Client;

  beforeAll(async () => {
    db = createPersistence({ databaseUrl: productPairsTestDatabaseUrl() });
    orders = new PrismaOrderRepository(db.service);
    store = new PrismaProductPairStore(db.service);
    ties = new CustomerAccountsTiedToStaff(gate, {
      unitOfWork: db.unitOfWork,
      accounts: new PrismaAccountRepository(db.service, {} as never), // reads no subject key
    });
    const staffTies: StaffTiesReader = {
      tiedAccounts: async (context: CallContext) => {
        const answer = await ties.execute(context, {});
        if (!answer.ok) throw new Error(answer.error.code);
        return answer.value;
      },
    };
    rebuild = new RebuildProductPairs(gate, {
      unitOfWork: db.unitOfWork,
      orders: new PrismaOfferSalesRankStore(db.service),
      pairs: store,
      staffTies,
      products,
      clock,
    });
    query = new ProductsBoughtTogetherQuery(gate, { unitOfWork: db.unitOfWork, pairs: store });
    sql = new Client({ connectionString: productPairsTestDatabaseUrl() });
    await sql.connect();
    owner = new Client({ connectionString: productPairsOwnerTestDatabaseUrl() });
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
  const product = () => ids.next<'Product'>();
  /** A new Offer of `productId`, known to catalog unless `known` is false. */
  const offerOf = (productId: Id<'Product'>, known = true) => {
    const id = ids.next<'Offer'>();
    if (known) productOfOffer.set(id, productId);
    return id;
  };
  const buyer = () => ids.next<'Account'>();
  /** One confirmed order of `offers` for each of `n` new buyers, `hoursAgo` before now. */
  const sold = (
    target: MarketContext,
    offers: readonly Id<'Offer'>[],
    n: number,
    hoursAgo = 1,
    sellerId?: Id<'Seller'>,
  ) =>
    Array.from({ length: n }, () =>
      order(target, offers, 'confirmed', NOW.subtract({ hours: hoursAgo }), buyer(), sellerId),
    );

  const run = async (target: MarketContext = market) => {
    const result = await rebuild.execute(system(target), {});
    if (!result.ok) throw new Error('rebuild refused');
    return result.value;
  };
  const partners = async (target: MarketContext, productId: Id<'Product'>, limit = 24) => {
    const answer = await query.execute(anonymous(target), { productId, limit });
    if (!answer.ok) throw new Error('read refused');
    return answer.value;
  };
  const buyersOf = async (target: MarketContext, a: string, b: string) =>
    (
      await sql.query<{ buyers: number }>(
        `SELECT buyers FROM ordering.product_pairs
          WHERE market_id = $1 AND product_id = $2 AND paired_product_id = $3`,
        [target.marketId, a, b],
      )
    ).rows[0]?.buyers ?? null;

  it('counts per product: two sellers of one product add up to 3 distinct buyers', async () => {
    const [p, q] = [product(), product()] as const;
    // Two buyers with seller 1's Offer of p and two with seller 2's: 4 buyers of (p, q), while
    // no Offer pair reaches 3.
    const [p1, p2, q1] = [offerOf(p), offerOf(p), offerOf(q)] as const;
    await place(market, ...sold(market, [p1, q1], 2), ...sold(market, [p2, q1], 2));

    await run();

    expect(await partners(market, p)).toEqual([q]);
    expect(await partners(market, q)).toEqual([p]);
    expect(await buyersOf(market, p, q)).toBe(4);
  });

  it('needs 3 distinct buyers, counts a buyer once, ranks by buyers, and never pairs a product with itself', async () => {
    const [p, q, r, s] = [product(), product(), product(), product()] as const;
    const [p1, p2, q1, r1, s1] = [offerOf(p), offerOf(p), offerOf(q), offerOf(r), offerOf(s)];
    const repeat = buyer();
    const when = NOW.subtract({ hours: 2 });
    await place(
      market,
      ...sold(market, [p1, q1], 4),
      ...sold(market, [p1, r1], 3),
      // one account, five orders of (p, s), plus one other buyer: no pair.
      ...Array.from({ length: 5 }, () => order(market, [p1, s1], 'confirmed', when, repeat)),
      ...sold(market, [p1, s1], 1),
      // two Offers of the same product on one order: no self pair.
      ...sold(market, [p1, p2], 5),
    );

    await run();

    expect(await partners(market, p)).toEqual([q, r]);
    expect(await partners(market, p, 1)).toEqual([q]);
    expect(await partners(market, s)).toEqual([]);
    expect(await buyersOf(market, p, p)).toBeNull();
  });

  it('counts only paid orders and parts that were not cancelled, inside the 90 days up to now', async () => {
    const [p, q, r] = [product(), product(), product()] as const;
    const [p1, q1, r1] = [offerOf(p), offerOf(q), offerOf(r)];
    const rejected = order(market, [p1, q1]);
    await place(
      market,
      ...sold(market, [p1, q1], 2),
      order(market, [p1, q1], 'pending'),
      order(market, [p1, q1], 'cancelled'),
      rejected,
      // the edges: exactly 90 days ago and now are in; a moment outside is not
      order(market, [p1, r1], 'confirmed', NOW.subtract({ hours: 90 * 24 })),
      order(market, [p1, r1], 'confirmed', NOW),
      order(market, [p1, r1], 'confirmed', NOW.add({ milliseconds: 1 })),
      order(market, [p1, r1], 'confirmed', NOW.subtract({ hours: 90 * 24, milliseconds: 1 })),
    );
    await owner.query(
      `UPDATE ordering.seller_orders SET cancelled_at = $3, cancel_kind = 'admin'
        WHERE market_id = $1 AND id = $2`,
      [market.marketId, rejected.sellerOrders[0]!.id, NOW.subtract({ minutes: 1 }).toString()],
    );

    await run();
    expect(await partners(market, p)).toEqual([]);

    await place(market, ...sold(market, [p1, r1], 1, 60 * 24));
    await run();
    expect(await partners(market, p)).toEqual([r]);
  });

  it('skips a line whose Offer catalog does not know', async () => {
    const [p, q] = [product(), product()] as const;
    const [p1, q1] = [offerOf(p), offerOf(q, false)];
    await place(market, ...sold(market, [p1, q1], 4));

    await run();

    expect(await partners(market, p)).toEqual([]);
  });

  it("does not count a buyer sharing an address with a seller's team for that seller's lines, or with staff at all", async () => {
    const shop = ids.next<'Seller'>();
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

    const [own, theirs, other1] = [product(), product(), product()] as const;
    const [own1, theirs1, other11] = [offerOf(own), offerOf(theirs), offerOf(other1)];
    const when = NOW.subtract({ hours: 1 });
    await place(
      market,
      // (own, other) at the shop: 2 outside buyers, plus the owner and staff, who do not count.
      ...sold(market, [own1, other11], 2, 1, shop),
      order(market, [own1, other11], 'confirmed', when, ownerAsBuyer, shop),
      order(market, [own1, other11], 'confirmed', when, staffAsBuyer, shop),
      // (theirs, other) elsewhere: the shop owner counts there, staff does not.
      ...sold(market, [theirs1, other11], 2),
      order(market, [theirs1, other11], 'confirmed', when, ownerAsBuyer),
      order(market, [theirs1, other11], 'confirmed', when, staffAsBuyer),
    );

    const result = await run();

    expect(result.excludedOrders).toBeGreaterThanOrEqual(3);
    expect(await partners(market, own)).toEqual([]);
    expect(await partners(market, theirs)).toEqual([other1]);
    expect(await buyersOf(market, theirs, other1)).toBe(3);
  });

  it('keeps each Market apart and replaces the whole table on each run', async () => {
    const [p, q, stale] = [product(), product(), product()] as const;
    const [p1, q1] = [offerOf(p), offerOf(q)];
    await owner.query(
      `INSERT INTO ordering.product_pairs VALUES ($1, 'default', $2, $3, 9, $4), ($1, 'default', $3, $2, 9, $4)`,
      [market.marketId, p, stale, NOW.subtract({ hours: 30 }).toString()],
    );
    await place(market, ...sold(market, [p1, q1], 2));
    await place(other, ...sold(other, [p1, q1], 3));

    await run(market);
    await run(other);

    expect(await partners(market, p)).toEqual([]);
    expect(await partners(other, p)).toEqual([q]);
    const stamps = await sql.query<{ computed_at: Date }>(
      'SELECT DISTINCT computed_at FROM ordering.product_pairs WHERE market_id = $1',
      [market.marketId],
    );
    expect(stamps.rows.map((r) => r.computed_at.toISOString())).toEqual([
      NOW.toString().replace('Z', '.000Z'),
    ]);

    const before = (
      await sql.query('SELECT * FROM ordering.product_pairs WHERE market_id = $1 ORDER BY 3, 4', [
        market.marketId,
      ])
    ).rows;
    await run(market);
    const after = (
      await sql.query('SELECT * FROM ordering.product_pairs WHERE market_id = $1 ORDER BY 3, 4', [
        market.marketId,
      ])
    ).rows;
    expect(after).toEqual(before);
  });

  it('refuses a bad product id or limit and answers an unknown product with nothing', async () => {
    expect(await partners(market, product())).toEqual([]);
    for (const bad of [
      { productId: 'not-a-uuid', limit: 10 },
      { productId: product(), limit: 0 },
      { productId: product(), limit: 25 },
      { productId: product(), limit: 2.5 },
    ]) {
      const refused = await query.execute(anonymous(market), bad as never);
      expect(refused).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    }
  });

  it('refuses a self pair, fewer than 3 buyers or a bad scope', async () => {
    const [a, b] = [product(), product()] as const;
    const insert = (marketId: string, tenantId: string, x: string, y: string, buyers: number) =>
      owner.query(`INSERT INTO ordering.product_pairs VALUES ($1, $2, $3, $4, $5, now())`, [
        marketId,
        tenantId,
        x,
        y,
        buyers,
      ]);
    await expect(insert(market.marketId, 'default', a, a, 3)).rejects.toMatchObject({
      code: CHECK,
    });
    await expect(insert(market.marketId, 'default', a, b, 2)).rejects.toMatchObject({
      code: CHECK,
    });
    await expect(insert('au', 'default', a, b, 3)).rejects.toMatchObject({ code: CHECK });
    await expect(insert(market.marketId, 'Default', a, b, 3)).rejects.toMatchObject({
      code: CHECK,
    });
  });

  it('gives the application role select, insert and delete only, and no buyer column', async () => {
    const columns = await sql.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'ordering' AND table_name = 'product_pairs' ORDER BY ordinal_position`,
    );
    expect(columns.rows.map((r) => r.column_name)).toEqual([
      'market_id',
      'tenant_id',
      'product_id',
      'paired_product_id',
      'buyers',
      'computed_at',
    ]);
    await expect(
      sql.query(`UPDATE ordering.product_pairs SET buyers = 9 WHERE market_id = $1`, [
        market.marketId,
      ]),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(sql.query(`TRUNCATE ordering.product_pairs`)).rejects.toMatchObject({
      code: '42501',
    });
  });
});
