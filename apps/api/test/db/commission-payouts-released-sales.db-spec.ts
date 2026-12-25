import { money, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, Result } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { ReleasedSalesOf } from '../../src/modules/commission-payouts/application/use-cases/released-sales.use-case';
import type { LedgerEntry } from '../../src/modules/commission-payouts/domain/ledger';
import { PrismaEligibilityAnchorRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-eligibility-anchor.repository';
import { PrismaLedgerRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-ledger.repository';
import { PrismaPayoutHoldRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-payout-hold.repository';
import { PrismaReleasedSalesReader } from '../../src/modules/commission-payouts/infrastructure/prisma-released-sales.reader';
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

// What a shop sold in a time and keeps (marketing plan PR 3.5), on the real ledger, anchors, holds
// and dispute decisions, in both Market fixtures.

const NOW = Temporal.Instant.from('2026-12-20T00:00:00Z');
const FROM = Temporal.Instant.from('2026-11-01T00:00:00Z');
const BEFORE = Temporal.Instant.from('2026-12-15T00:00:00Z');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

describe.each(TEST_MARKETS)('released sales in market %s (database)', (code) => {
  const market = marketOf(code);
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  const ids = new UuidV7IdGenerator({ now: () => Temporal.Now.instant() });
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  let db: Persistence;
  let sql: Client;
  let useCase: ReleasedSalesOf;
  let shop: Id<'Seller'>;

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    useCase = new ReleasedSalesOf(gate, {
      unitOfWork: db.unitOfWork,
      releasedSales: new PrismaReleasedSalesReader(db.service),
      clock: new FixedClock(NOW),
    });
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });
  beforeEach(() => {
    shop = ids.next<'Seller'>();
  });

  const inUnit = async <T>(work: () => Promise<T>): Promise<T> => {
    const result: Result<T, never> = await db.unitOfWork.run(market, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const read = async (over: Partial<{ currency: string; sellerId: Id<'Seller'> }> = {}) => {
    const answered = await useCase.execute(testCallContext(market, 'system', 'released-0001'), {
      sellerId: shop,
      deliveredFrom: FROM,
      deliveredBefore: BEFORE,
      currency,
      ...over,
    });
    if (!answered.ok) throw new Error(answered.error.code);
    return answered.value;
  };
  /** One delivered seller order with its ledger rows. */
  const order = async (
    rows: Partial<Record<LedgerEntry['kind'], bigint>>,
    deliveredAt = Temporal.Instant.from('2026-12-01T00:00:00Z'),
    days = 7,
  ) => {
    const orderId = ids.next<'Order'>();
    const sellerOrderId = ids.next<'SellerOrder'>();
    await inUnit(async () => {
      await new PrismaEligibilityAnchorRepository(db.service).insertIfAbsent(market, {
        sellerOrderId,
        orderId,
        sellerId: shop,
        deliveredAt,
        source: 'carrier',
        holdDaysApplied: days,
        eligibleAt: deliveredAt.add({ hours: days * 24 }),
        recordedAt: deliveredAt,
      });
      await new PrismaLedgerRepository(db.service).append(
        market,
        Object.entries(rows).map(([kind, amount]): LedgerEntry => {
          const rated = kind === 'commission';
          const reversal = kind !== 'sale' && kind !== 'commission' && kind !== 'shipping';
          return {
            id: ids.next<'LedgerEntry'>(),
            sellerId: shop,
            orderId,
            sellerOrderId,
            orderLineId: kind.startsWith('dispute') || kind === 'shipping' ? null : ids.next(),
            kind: kind as LedgerEntry['kind'],
            amount: money(amount, currency),
            rateBps: rated ? 1000 : null,
            baseAmount: rated ? amount * 10n : null,
            sourceId: reversal ? ids.next<'Refund'>() : null,
            occurredAt: deliveredAt,
            recordedAt: deliveredAt,
          };
        }),
      );
    });
    return sellerOrderId;
  };

  it('sums goods less what was refunded, without delivery fees or commission', async () => {
    expect(await read()).toEqual({ soldMinor: 0n, waiting: false });
    await order({ sale: 5000n, commission: 500n, shipping: 900n });
    await order({ sale: 3000n, 'refund-sale': 1200n });
    await order({ sale: 700n, 'refund-sale': 700n });
    expect(await read()).toEqual({ soldMinor: 6800n, waiting: false });
    expect(await read({ currency: 'EUR' })).toMatchObject({ soldMinor: 0n });
    expect(await read({ sellerId: ids.next<'Seller'>() })).toMatchObject({ soldMinor: 0n });
  });

  it('takes off the goods of a refund Mondapac paid for, once per refund', async () => {
    const [kept, back] = [await order({ sale: 5000n }), await order({ sale: 3000n })];
    const borne = async (sellerOrderId: Id<'SellerOrder'>, goods: bigint) => {
      const refund = {
        refundId: ids.next<'Refund'>(),
        sellerId: shop,
        orderId: ids.next<'Order'>(),
        sellerOrderId,
        goods: money(goods, currency),
        settledAt: NOW,
        recordedAt: NOW,
      };
      const ledger = new PrismaLedgerRepository(db.service);
      await inUnit(() => ledger.recordPlatformBorne(market, refund));
      await inUnit(() => ledger.recordPlatformBorne(market, refund));
      return refund.refundId;
    };
    const refundId = await borne(kept, 1200n);
    await borne(back, 1000n);
    await borne(back, 2000n);
    expect(await read()).toEqual({ soldMinor: 3800n, waiting: false });
    for (const change of ['UPDATE', 'DELETE']) {
      const text =
        change === 'UPDATE'
          ? 'UPDATE commission_payouts.platform_borne_refunds SET goods_amount = 1 WHERE refund_id = $1'
          : 'DELETE FROM commission_payouts.platform_borne_refunds WHERE refund_id = $1';
      await expect(sql.query(text, [refundId])).rejects.toMatchObject({ code: '42501' });
    }
  });

  it('counts by the time of delivery: from the first moment, before the last', async () => {
    await order({ sale: 1n }, FROM);
    await order({ sale: 10n }, FROM.subtract({ milliseconds: 1 }));
    await order({ sale: 100n }, BEFORE.subtract({ hours: 24 * 5 }), 7);
    await order({ sale: 1000n }, BEFORE);
    expect(await read()).toEqual({ soldMinor: 101n, waiting: false });
  });

  it('says that something waits: inside the refund time, or held', async () => {
    await order({ sale: 40n });
    await order({ sale: 5n }, BEFORE.subtract({ hours: 1 }), 14);
    expect(await read()).toEqual({ soldMinor: 40n, waiting: true });

    const held = async (sellerOrderId: Id<'SellerOrder'> | null) => {
      const id = ids.next<'PayoutHold'>();
      await inUnit(() =>
        new PrismaPayoutHoldRepository(db.service).insertIfAbsent(market, {
          id,
          sellerId: shop,
          sellerOrderId,
          reason: 'admin-review',
          origin: 'admin',
          sourceRef: id,
          placedBy: ids.next<'Account'>(),
          placedAt: NOW,
          releasedAt: null,
          releasedBy: null,
          releaseReason: null,
        }),
      );
    };
    shop = ids.next<'Seller'>();
    await order({ sale: 7n });
    await held(await order({ sale: 9n }));
    expect(await read()).toEqual({ soldMinor: 7n, waiting: true });
    await held(null);
    expect(await read()).toEqual({ soldMinor: 0n, waiting: true });
  });

  it('leaves out what a chargeback took, and reads one Market only', async () => {
    await order({ sale: 100n });
    const lost = await order({ sale: 50n });
    const columns =
      'id, market_id, tenant_id, dispute_id, seller_order_id, seller_id, bearer, amount_minor, currency, reason_code, decided_by, decided_at';
    await sql.query(
      `INSERT INTO commission_payouts.dispute_decisions (${columns})
       VALUES ($1, $2, 'default', $3, $4, $5, 'seller', 50, $6, 'other', $7, now())`,
      [ids.next(), market.marketId, ids.next(), lost, shop, currency, ids.next()],
    );
    expect(await read()).toEqual({ soldMinor: 100n, waiting: false });
    const elsewhere = marketOf(otherMarketOf(code));
    const other = await useCase.execute(testCallContext(elsewhere, 'system', 'released-0002'), {
      sellerId: shop,
      deliveredFrom: FROM,
      deliveredBefore: BEFORE,
      currency,
    });
    expect(other).toEqual(ok({ soldMinor: 0n, waiting: false }));
  });
});
