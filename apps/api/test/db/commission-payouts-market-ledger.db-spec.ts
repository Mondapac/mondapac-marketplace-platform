import { randomUUID } from 'node:crypto';
import { money, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { LedgerEntry } from '../../src/modules/commission-payouts/domain/ledger';
import type { MarketLedgerFilter } from '../../src/modules/commission-payouts/domain/market-ledger-list';
import {
  LEDGER_SORT_KEYS,
  type LedgerListCursor,
} from '../../src/modules/commission-payouts/domain/seller-page-lists';
import { PrismaLedgerRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-ledger.repository';
import { PrismaMarketLedgerReader } from '../../src/modules/commission-payouts/infrastructure/prisma-market-ledger.reader';
import { MemoryMarketLedger } from '../support/commission-payouts-seller-page-fakes';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';

// The Market-wide Ledger page (accounting plan 2.3) on PostgreSQL, as the application role, for
// both Market fixtures. The rows lie in a year no other test uses, so the counts are exact.

const CURRENCY = { AU: 'AUD', ZZ: 'JPY' } as const;
const YEAR = { AU: '2031', ZZ: '2032' } as const;

describe.each(TEST_MARKETS)('the Market-wide ledger in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  // Each block has its own year too: the other block writes in both Markets.
  const DAY = Temporal.Instant.from(`${YEAR[code as 'AU' | 'ZZ']}-03-03T00:00:00Z`);
  const A = randomUUID() as Id<'Seller'>;
  const B = randomUUID() as Id<'Seller'>;
  let db: Persistence;
  let reader: PrismaMarketLedgerReader;
  let memory: MemoryMarketLedger;
  const rows: LedgerEntry[] = [];
  let elsewhere: LedgerEntry;

  const entry = (
    target: MarketContext,
    sellerId: Id<'Seller'>,
    amount: bigint,
    recordedAt: Temporal.Instant,
    kind: 'sale' | 'shipping' = 'sale',
  ): LedgerEntry => ({
    id: randomUUID() as Id<'LedgerEntry'>,
    sellerId,
    orderId: randomUUID() as Id<'Order'>,
    sellerOrderId: randomUUID() as Id<'SellerOrder'>,
    orderLineId: kind === 'shipping' ? null : (randomUUID() as Id<'OrderLine'>),
    kind,
    amount: money(amount, CURRENCY[target.marketId as 'AU' | 'ZZ']),
    rateBps: null,
    baseAmount: null,
    sourceId: null,
    occurredAt: recordedAt.subtract({ minutes: Number(amount) }),
    recordedAt,
  });

  beforeAll(async () => {
    db = createPersistence();
    reader = new PrismaMarketLedgerReader(db.service);
    const ledger = new PrismaLedgerRepository(db.service);
    // Seven rows of one instant (more than a page), then two later and one earlier.
    for (let i = 0; i < 7; i += 1) {
      rows.push(entry(market, i % 2 === 0 ? A : B, BigInt(100 + (i % 3)), DAY));
    }
    rows.push(entry(market, A, 50n, DAY.add({ hours: 1 }), 'shipping'));
    rows.push(entry(market, B, 900n, DAY.add({ hours: 2 })));
    rows.push(entry(market, B, 7n, DAY.subtract({ hours: 1 })));
    elsewhere = entry(other, A, 100n, DAY);
    for (const [target, some] of [
      [market, rows],
      [other, [elsewhere]],
    ] as const) {
      const written = await db.unitOfWork.run(target, async () =>
        ok(await ledger.append(target, [...some])),
      );
      expect(written).toEqual({ ok: true, value: some.length });
    }
    memory = new MemoryMarketLedger(() => rows);
  });
  afterAll(async () => {
    await db.close();
  });

  const read = async <T>(work: () => Promise<T>, target = market): Promise<T> => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()), {
      readOnly: true,
    });
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const filterOf = (fields: Partial<MarketLedgerFilter> = {}): MarketLedgerFilter => ({
    sellerIds: null,
    kinds: null,
    reference: null,
    from: DAY.subtract({ hours: 24 }),
    to: DAY.add({ hours: 24 }),
    minAmount: null,
    maxAmount: null,
    ...fields,
  });
  const idsOf = (entries: readonly LedgerEntry[]) => entries.map((row) => row.id);

  it('filters, sorts and counts like the in-memory reader, over every seller', async () => {
    const filters: Partial<MarketLedgerFilter>[] = [
      {},
      { sellerIds: [A] },
      { sellerIds: [A, B] },
      { sellerIds: [] },
      { kinds: ['shipping'] },
      { reference: rows[0]!.orderId },
      { reference: rows[7]!.sellerOrderId },
      { minAmount: 100n, maxAmount: 101n },
      { from: DAY, to: DAY.add({ hours: 1 }) },
    ];
    for (const fields of filters) {
      const filter = filterOf(fields);
      expect(await read(() => reader.count(market, filter))).toBe(
        await memory.count(market, filter),
      );
      for (const key of LEDGER_SORT_KEYS) {
        for (const direction of ['asc', 'desc'] as const) {
          const sort = { key, direction };
          const wanted = idsOf(await memory.page(market, filter, sort, 0, 100));
          expect(idsOf(await read(() => reader.page(market, filter, sort, 0, 100)))).toEqual(
            wanted,
          );
          expect(idsOf(await read(() => reader.page(market, filter, sort, 2, 3)))).toEqual(
            wanted.slice(2, 5),
          );
          expect(await read(() => reader.ids(market, filter, sort, 4))).toEqual(wanted.slice(0, 4));
        }
      }
    }
  });

  it('walks rows of one instant page by page, none twice and none left out', async () => {
    const filter = filterOf();
    const sort = { key: 'recorded', direction: 'desc' } as const;
    const seen: string[] = [];
    let after: LedgerListCursor | null = null;
    for (;;) {
      const page: readonly LedgerEntry[] = await read(() =>
        reader.page(market, filter, sort, 0, 3, after),
      );
      seen.push(...idsOf(page));
      const last = page[page.length - 1];
      if (last === undefined) break;
      after = { recordedAt: last.recordedAt, entryId: last.id };
    }
    expect(seen).toEqual(idsOf(await memory.page(market, filter, sort, 0, 100)));
    expect(new Set(seen).size).toBe(rows.length);
  });

  it('never shows a row of another Market', async () => {
    const asked = [rows[0]!.id, elsewhere.id];
    expect(idsOf(await read(() => reader.byIds(market, asked)))).toEqual([rows[0]!.id]);
    expect(idsOf(await read(() => reader.byIds(other, asked), other))).toEqual([elsewhere.id]);
    expect(await read(() => reader.byIds(market, []))).toEqual([]);
    expect(await read(() => reader.count(other, filterOf()), other)).toBe(1);
  });
});
