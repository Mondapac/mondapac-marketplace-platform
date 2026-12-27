import { money, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import {
  listPayoutOrders,
  type PayoutOrdersDependencies,
} from '../../src/modules/commission-payouts/application/payout-orders-flow';
import type { LedgerEntry, LedgerKind } from '../../src/modules/commission-payouts/domain/ledger';
import { openPayout } from '../../src/modules/commission-payouts/domain/payout';
import { PrismaLedgerRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-ledger.repository';
import { PrismaPayoutOrderReader } from '../../src/modules/commission-payouts/infrastructure/prisma-payout-order.reader';
import { PrismaPayoutRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-payout.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { ExceljsSheetWriter } from '../../src/platform/list-export';
import { FakeOrderLabels, FakeSellerNames } from '../support/commission-payouts-dispute-fakes';
import { ScriptedAccess } from '../support/commission-payouts-payout-fakes';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The orders of one payout (accounting PR 2.4) on PostgreSQL, for both Market fixtures: the ledger
// rows of the payout's seller orders, only the seller's and the Market's, however many there are,
// and the breakdown of a stored payout after a later refund.

const T0 = Temporal.Instant.from('2026-11-03T00:00:00Z');
const ids = new UuidV7IdGenerator(new FixedClock(T0));
const CURRENCY = { AU: 'AUD', ZZ: 'JPY' } as const;

async function collect<T>(chunks: AsyncIterable<T>): Promise<T[]> {
  const all: T[] = [];
  for await (const chunk of chunks) all.push(chunk);
  return all;
}

describe.each(TEST_MARKETS)('the orders of a payout in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const currency = CURRENCY[code];
  let db: Persistence;
  let sql: Client;
  let reader: PrismaPayoutOrderReader;
  let ledger: PrismaLedgerRepository;
  let payouts: PrismaPayoutRepository;

  beforeAll(async () => {
    db = createPersistence();
    reader = new PrismaPayoutOrderReader(db.service);
    ledger = new PrismaLedgerRepository(db.service);
    payouts = new PrismaPayoutRepository(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  const unit = async <T>(target: MarketContext, readOnly: boolean, work: () => Promise<T>) => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()), { readOnly });
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const rowOf = (
    sellerId: Id<'Seller'>,
    sellerOrderId: Id<'SellerOrder'>,
    kind: LedgerKind,
    amount: bigint,
    at: Temporal.Instant,
    of: string = currency,
  ): LedgerEntry => ({
    id: ids.next<'LedgerEntry'>(),
    sellerId,
    orderId: ids.next<'Order'>(),
    sellerOrderId,
    orderLineId: ids.next<'OrderLine'>(),
    kind,
    amount: money(amount, of),
    rateBps: kind.endsWith('commission') ? 1500 : null,
    baseAmount: kind.endsWith('commission') ? 10000n : null,
    sourceId: kind.startsWith('refund') ? ids.next<'Refund'>() : null,
    occurredAt: at,
    recordedAt: at,
  });
  const append = (target: MarketContext, rows: readonly LedgerEntry[]) =>
    unit(target, false, () => ledger.append(target, rows));

  it('reads the rows of the asked orders only, of the seller, the Market and the currency', async () => {
    const sellerId = ids.next<'Seller'>();
    const mine = ids.next<'SellerOrder'>();
    const unasked = ids.next<'SellerOrder'>();
    const theirs = ids.next<'SellerOrder'>();
    await append(market, [
      rowOf(sellerId, mine, 'sale', 10000n, T0),
      rowOf(sellerId, mine, 'commission', 1500n, T0),
      rowOf(sellerId, unasked, 'sale', 1n, T0),
      rowOf(ids.next<'Seller'>(), theirs, 'sale', 2n, T0),
    ]);
    const read = (target: MarketContext, of: string = currency) =>
      unit(target, true, async () =>
        (await collect(reader.entriesOf(target, sellerId, of, [mine, theirs]))).flat(),
      );
    const rows = await read(market);
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sellerOrderId: mine,
          kind: 'commission',
          amountMinor: 1500n,
          rateBps: 1500,
        }),
        expect.objectContaining({ sellerOrderId: mine, kind: 'sale', amountMinor: 10000n }),
      ]),
    );
    expect(rows[0]!.recordedAtMs).toBe(T0.epochMilliseconds);
    expect(await read(market, 'USD')).toEqual([]);
    expect(await read(other)).toEqual([]);
  });

  it('reads a payout of 11,000 orders in chunks, each order whole in one', async () => {
    const sellerId = ids.next<'Seller'>();
    const count = 11_000;
    const { rows: made } = await sql.query<{ seller_order_id: Id<'SellerOrder'> }>(
      `INSERT INTO commission_payouts.ledger_entries
         (id, market_id, tenant_id, seller_id, order_id, seller_order_id, order_line_id, kind,
          amount, currency, occurred_at, recorded_at)
       SELECT gen_random_uuid(), $1, $2, $3, gen_random_uuid(), gen_random_uuid(),
              gen_random_uuid(), 'sale', 1000, $4, $5, $5
         FROM generate_series(1, $6::int)
       RETURNING seller_order_id`,
      [market.marketId, market.tenantId, sellerId, currency, new Date(T0.epochMilliseconds), count],
    );
    const chunks = await unit(market, true, () =>
      collect(
        reader.entriesOf(
          market,
          sellerId,
          currency,
          made.map((row) => row.seller_order_id),
        ),
      ),
    );
    expect(chunks).toHaveLength(11);
    expect(new Set(chunks.flat().map((entry) => entry.sellerOrderId)).size).toBe(count);
  });

  it('gives a stored payout the breakdown of its own day, not of a refund that came later', async () => {
    const sellerId = ids.next<'Seller'>();
    const sellerOrderId = ids.next<'SellerOrder'>();
    const taken = T0.add({ hours: 48 });
    await append(market, [
      rowOf(sellerId, sellerOrderId, 'sale', 10000n, T0),
      rowOf(sellerId, sellerOrderId, 'commission', 1500n, T0),
      rowOf(sellerId, sellerOrderId, 'refund-sale', 2000n, T0.add({ hours: 1 })),
      rowOf(sellerId, sellerOrderId, 'refund-commission', 300n, T0.add({ hours: 1 })),
    ]);
    const items = [{ sellerOrderId, amount: 6800n }];
    const payout = openPayout({
      id: ids.next<'Payout'>(),
      sellerId,
      currency,
      items,
      netted: 0n,
      approvalMode: 'AUTO',
      firstPayout: false,
      minimum: 1n,
      slotAt: taken,
      now: taken,
    });
    await unit(market, false, () => payouts.insert(market, payout, items));
    await append(market, [
      rowOf(sellerId, sellerOrderId, 'refund-sale', 8000n, taken.add({ hours: 1 })),
      rowOf(sellerId, sellerOrderId, 'refund-commission', 1200n, taken.add({ hours: 1 })),
    ]);

    const deps: PayoutOrdersDependencies = {
      unitOfWork: db.unitOfWork,
      payouts,
      entries: reader,
      orderLabels: new FakeOrderLabels(),
      sellerNames: new FakeSellerNames(),
      access: new ScriptedAccess(),
      sheetWriter: new ExceljsSheetWriter(),
      clock: new FixedClock(taken),
    };
    const as = (target: MarketContext, seller: Id<'Seller'>): CallContext =>
      testCallContext(
        target,
        testAuthenticatedActor(target, {
          population: 'seller',
          accountId: ids.next<'Account'>(),
          sessionId: ids.next<'Session'>(),
          sellerId: seller,
        }),
      );
    const read = (context: CallContext) =>
      listPayoutOrders(deps, context, 'seller', { payoutId: payout.id });
    expect(await read(as(market, sellerId))).toMatchObject({
      ok: true,
      value: {
        totals: { sales: 10000n, commission: -1500n, refunds: -1700n, net: 6800n },
        transfer: 6800n,
      },
    });
    for (const context of [as(market, ids.next<'Seller'>()), as(other, sellerId)]) {
      expect(await read(context)).toEqual({
        ok: false,
        error: { code: 'commission-payouts.payout-not-found' },
      });
    }
  });
});
