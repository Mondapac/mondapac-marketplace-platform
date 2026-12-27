import { Logger } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { money, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  FakeOrderLabels,
  FakeSellerNames,
  MarketLedger,
} from '../../../../test/support/commission-payouts-dispute-fakes';
import { FakeStoreSearch } from '../../../../test/support/commission-payouts-list-fakes';
import { MemoryMarketLedger } from '../../../../test/support/commission-payouts-seller-page-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { ExceljsSheetWriter, type ExportFile } from '../../../platform/list-export';
import { LEDGER_KINDS, type LedgerEntry, type LedgerKind } from '../domain/ledger';
import {
  exportMarketLedger,
  listMarketLedger,
  type MarketLedgerDependencies,
} from './market-ledger-flow';

// The Market-wide Ledger page and its export, on both Market fixtures: AU in AUD (two minor
// digits), ZZ in JPY (none). What a request may ask depends on whether the list is bounded.

const FIXTURES = {
  AU: { currency: 'AUD', printed: '12.34' },
  ZZ: { currency: 'JPY', printed: '1234' },
} as const;
const T0 = Temporal.Instant.from('2026-11-02T00:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const SELLER_A = id<'Seller'>(0x51);
const SELLER_B = id<'Seller'>(0x52);
const REFERENCE = 'MP-7K3D-9QXA';
/** Thirty-one days that hold T0. */
const RANGE = { from: '2026-10-15T00:00:00Z', to: '2026-11-15T00:00:00Z' };

const must = <T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T => {
  if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result.error)}`);
  return result.value;
};
async function linesOf(file: ExportFile): Promise<string[]> {
  let out = '';
  for await (const chunk of file.chunks) out += typeof chunk === 'string' ? chunk : '';
  return out.split('\r\n').filter(Boolean);
}

describe.each([['AU'], ['ZZ']] as const)('the Market-wide ledger in market %s', (code) => {
  const { currency, printed } = FIXTURES[code];
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  const contextOf = (population: 'admin' | 'seller'): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: id<'Account'>(0xad),
        sessionId: id<'Session'>(0x61),
        sellerId: population === 'seller' ? SELLER_A : null,
      }),
      `cp-${population}-ledger`,
    );
  const admin = contextOf('admin');

  let ledger: MarketLedger;
  let reader: MemoryMarketLedger;
  let names: FakeSellerNames;
  let labels: FakeOrderLabels;
  let search: FakeStoreSearch;
  let unit: FakeUnitOfWork;
  let deps: MarketLedgerDependencies;
  let n: number;

  beforeEach(() => {
    ledger = new MarketLedger();
    reader = new MemoryMarketLedger((m) => ledger.all(m));
    names = new FakeSellerNames();
    names.names.set(SELLER_A, 'Halal Corner');
    names.names.set(SELLER_B, 'Spice Lane');
    labels = new FakeOrderLabels();
    unit = new FakeUnitOfWork();
    // Ordering is read before or after the module's own unit, never inside it.
    labels.onRead = () => expect(unit.open).toBe(0);
    search = new FakeStoreSearch(names.names);
    deps = {
      unitOfWork: unit,
      ledger: reader,
      orderLabels: labels,
      sellerNames: names,
      storeSearch: search,
      sheetWriter: new ExceljsSheetWriter(),
      clock: new FixedClock(T0),
    };
    n = 0;
  });

  const add = (
    fields: Partial<LedgerEntry> & { readonly minor?: bigint } = {},
    target: MarketContext = market,
  ): LedgerEntry => {
    n += 1;
    const { minor = 1000n, ...rest } = fields;
    const entry: LedgerEntry = {
      id: id<'LedgerEntry'>(0x9000 + n),
      sellerId: SELLER_A,
      orderId: id<'Order'>(0x6000 + n),
      sellerOrderId: id<'SellerOrder'>(0x8000 + n),
      orderLineId: null,
      kind: 'sale',
      amount: money(minor, currency),
      rateBps: null,
      baseAmount: null,
      sourceId: null,
      occurredAt: T0,
      recordedAt: T0.add({ minutes: n }),
      ...rest,
    };
    ledger.rows.set(target.marketId, [...ledger.all(target), entry]);
    return entry;
  };
  const list = (input: Record<string, unknown> = {}) => listMarketLedger(deps, admin, input);
  const idsOf = async (input: Record<string, unknown>) =>
    must(await list(input)).entries.map((entry) => entry.entryId);
  const exported = (input: Record<string, unknown>) => exportMarketLedger(deps, admin, input);
  const refusedFields = async (input: Record<string, unknown>) => {
    const result = await list(input);
    if (result.ok || result.error.code !== 'validation.failed') throw new Error('not refused');
    return result.error.fields;
  };

  it('lists every seller of the Market newest first, with names, references and direction', async () => {
    const sale = add();
    const commission = add({ sellerId: SELLER_B, kind: 'commission', rateBps: 1500 });
    add({}, other);
    labels.orders.set(sale.orderId, REFERENCE);
    labels.sellerOrders.set(sale.sellerOrderId, {
      reference: `${REFERENCE}-1`,
    } as never);
    const page = must(await list());
    expect(page).toMatchObject({ total: null, page: null, pageSize: 50, nextCursor: null });
    expect(page.entries).toMatchObject([
      {
        entryId: commission.id,
        storeName: 'Spice Lane',
        orderReference: null,
        direction: 'debit',
        rateBps: 1500,
      },
      {
        entryId: sale.id,
        storeName: 'Halal Corner',
        orderReference: REFERENCE,
        sellerOrderReference: `${REFERENCE}-1`,
        direction: 'credit',
        amount: 1000n,
        currency,
      },
    ]);
    expect(reader.reads).toEqual(['page']);
  });

  it('walks an unbounded list by its cursor, over rows of one instant, without a count', async () => {
    const rows = Array.from({ length: 5 }, () => add({ recordedAt: T0 }));
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: { entries: readonly { entryId: string }[]; nextCursor: string | null } = must(
        await list(cursor === null ? { limit: 2 } : { limit: 2, cursor }),
      );
      seen.push(...page.entries.map((entry) => entry.entryId));
      cursor = page.nextCursor;
    } while (cursor !== null);
    expect(seen).toEqual(rows.map((row) => row.id).reverse());
    expect(reader.reads).not.toContain('count');
  });

  it('gives a bounded list page numbers, a total, every sort and every filter', async () => {
    const small = add({ minor: 5n });
    const big = add({ minor: 900n, sellerId: SELLER_B, kind: 'commission' });
    const page = must(await list({ ...RANGE, page: 1, pageSize: 1, sort: 'amount' }));
    expect(page).toMatchObject({ total: 2, page: 1, pageSize: 1, nextCursor: null });
    expect(page.entries[0]!.entryId).toBe(big.id);
    expect(await idsOf({ ...RANGE, kind: 'sale' })).toEqual([small.id]);
    expect(await idsOf({ ...RANGE, side: 'debit' })).toEqual([big.id]);
    expect(await idsOf({ ...RANGE, maxAmount: '5' })).toEqual([small.id]);
    expect(await idsOf({ ...RANGE, search: 'spice' })).toEqual([big.id]);
    expect(await idsOf({ sellerId: SELLER_A, page: 1, pageSize: 25 })).toEqual([small.id]);
    expect(await idsOf({ sellerId: SELLER_A, search: 'spice' })).toEqual([]);
    expect(await idsOf({ q: small.sellerOrderId, sort: 'occurred' })).toEqual([small.id]);
  });

  it('refuses what an unbounded list cannot answer fast, and reads nothing for it', async () => {
    add();
    const wide = { from: '2026-09-01T00:00:00Z', to: RANGE.to };
    const code = 'needs-bound';
    for (const range of [{}, wide, { from: RANGE.from }, { to: RANGE.to }]) {
      expect(await refusedFields({ ...range, kind: 'sale' })).toEqual([{ path: 'kind', code }]);
      expect(await refusedFields({ ...range, search: 'spice' })).toEqual([
        { path: 'search', code },
      ]);
      expect(await refusedFields({ ...range, minAmount: '1' })).toEqual([
        { path: 'minAmount', code },
      ]);
      expect(await refusedFields({ ...range, page: 1, sort: 'amount' })).toEqual([
        { path: 'page', code },
        { path: 'sort', code },
      ]);
    }
    expect(reader.reads).toEqual([]);
    expect(search.terms).toEqual([]);
    expect(await idsOf({ ...wide, side: 'credit' })).toHaveLength(1);
  });

  it('counts 31 days as bounded also over a change of the clock, and 32 days not', async () => {
    const { from } = RANGE;
    const page = { page: 1, pageSize: 25 };
    expect((await list({ from, to: '2026-11-15T01:00:00Z', ...page })).ok).toBe(true);
    expect((await list({ from, to: '2026-11-16T00:00:00Z', ...page })).ok).toBe(false);
  });

  it('shows a kind this version does not know, without guessing its direction', async () => {
    const later = add({ kind: 'platform-gift' as LedgerKind });
    expect(must(await list()).entries).toMatchObject([
      { entryId: later.id, kind: 'platform-gift', direction: null },
    ]);
    expect(await idsOf({ ...RANGE, page: 1, pageSize: 25 })).toEqual([later.id]);
    const [, row] = await linesOf(must(await exported({ ...RANGE })));
    expect(row).toContain('Unknown kind: platform-gift,Not known,');
  });

  it('finds the rows of an order by its reference, and nothing for an unknown one', async () => {
    const wanted = add();
    add();
    labels.orders.set(wanted.orderId, REFERENCE);
    expect(await idsOf({ q: ` ${REFERENCE} ` })).toEqual([wanted.id]);
    expect(await idsOf({ q: 'MP-7K3D-9QXB' })).toEqual([]);
    expect(must(await list({ q: 'MP-7K3D-9QXB', page: 1, pageSize: 25 })).total).toBe(0);
    labels.allowed = false;
    expect(await refusedFields({ q: REFERENCE })).toEqual([{ path: 'q', code: 'not-allowed' }]);
    // A row is still listed for an admin who may not see orders; only the references are gone.
    expect(must(await list()).entries[0]!.orderReference).toBeNull();
  });

  it('fails closed when a lookup fails or a store search is too broad', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    add();
    labels.down = true;
    const unavailable = { ok: false, error: { code: 'commission-payouts.search-unavailable' } };
    expect(await list({ q: REFERENCE })).toEqual(unavailable);
    search.failing = true;
    expect(await list({ ...RANGE, search: 'spice' })).toEqual(unavailable);
    expect(await exported({ ...RANGE, search: 'spice' })).toEqual(unavailable);
    search.failing = false;
    search.capped = true;
    expect(await refusedFields({ ...RANGE, search: 'spice' })).toEqual([
      { path: 'search', code: 'too-broad' },
    ]);
    expect(reader.reads).toEqual([]);
    // The typed text never reaches the log.
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/spice|MP-7K3D/);
    warn.mockRestore();
  });

  it('lists the rows when the store names cannot be read', async () => {
    add();
    names.unavailable = true;
    expect(must(await list()).entries).toMatchObject([{ sellerId: SELLER_A, storeName: null }]);
  });

  it.each([
    [{ color: 'red' }, 'color', 'unknown'],
    [{ kind: 'tip', sellerId: SELLER_A }, 'kind', 'value'],
    [{ side: 'both' }, 'side', 'value'],
    [{ q: 'MP-1' }, 'q', 'format'],
    [{ sellerId: 'x' }, 'sellerId', 'format'],
    [{ ...RANGE, search: 'a' }, 'search', 'length'],
    [{ ...RANGE, search: 'a'.repeat(81) }, 'search', 'length'],
    [{ ...RANGE, minAmount: '9', maxAmount: '1' }, 'maxAmount', 'range'],
    [{ cursor: 'nonsense' }, 'cursor', 'format'],
  ])('refuses a malformed query (%#)', async (input, path, reason) => {
    expect(await refusedFields(input)).toContainEqual({ path, code: reason });
    expect(reader.reads).toEqual([]);
  });

  it('answers admins only', async () => {
    const denied = { ok: false, error: { code: 'access.denied' } };
    expect(await listMarketLedger(deps, contextOf('seller'), {})).toEqual(denied);
    expect(await exportMarketLedger(deps, contextOf('seller'), {})).toEqual(denied);
  });

  describe('the export', () => {
    it('writes the rows of the filter in the sort, with names and optional columns', async () => {
      const sale = add({ minor: 1234n, baseAmount: 1234n, rateBps: 1500 });
      add({ kind: 'shipping' });
      labels.orders.set(sale.orderId, REFERENCE);
      const file = must(await exported({ ...RANGE, kind: 'sale', columns: 'rate,base' }));
      expect(file.filename).toBe('ledger-2026-11-02.csv');
      const lines = await linesOf(file);
      expect(lines).toHaveLength(2);
      expect(lines[0]).toContain('Recorded (UTC),Kind,Direction,Amount,Currency,Seller,Seller ID');
      expect(lines[1]).toContain(
        `Sale,Credit,${printed},${currency},Halal Corner,${SELLER_A},${REFERENCE},${sale.orderId}`,
      );
      expect(reader.reads).not.toContain('count');
    });

    it('writes chosen rows of any seller, and refuses an id of another Market', async () => {
      const a = add();
      const b = add({ sellerId: SELLER_B });
      const elsewhere = add({}, other);
      const file = must(await exported({ ids: `${b.id},${a.id}` }));
      expect((await linesOf(file)).slice(1).map((line) => line.split(',')[5])).toEqual([
        'Spice Lane',
        'Halal Corner',
      ]);
      expect(await exported({ ids: `${a.id},${elsewhere.id}` })).toEqual({
        ok: false,
        error: { code: 'commission-payouts.ledger-entry-not-found' },
      });
    });

    it('keeps the rules of the list and the cap, without a count', async () => {
      expect(await exported({ kind: 'sale' })).toMatchObject({
        ok: false,
        error: { fields: [{ path: 'kind', code: 'needs-bound' }] },
      });
      expect(await exported({ sort: 'amount' })).toMatchObject({
        ok: false,
        error: { fields: [{ path: 'sort', code: 'needs-bound' }] },
      });
      const one = add();
      expect((await exported({ sort: 'recorded', direction: 'desc' })).ok).toBe(true);
      ledger.rows.set(
        market.marketId,
        Array.from({ length: 10_001 }, (_, i) => ({ ...one, id: id<'LedgerEntry'>(0x20000 + i) })),
      );
      reader.reads.length = 0;
      expect(await exported({})).toMatchObject({ ok: false, error: { code: 'batch.too-large' } });
      expect(reader.reads).toEqual(['ids']);
    });

    it('names more than a hundred stores in one chunk', async () => {
      for (let i = 0; i < 150; i += 1) {
        const sellerId = id<'Seller'>(0x3000 + i);
        names.names.set(sellerId, `Store ${String(i)}`);
        add({ sellerId });
      }
      const calls: number[] = [];
      const storeNames = names.storeNames.bind(names);
      names.storeNames = (context, ids) => {
        calls.push(ids.length);
        return storeNames(context, ids);
      };
      const lines = await linesOf(must(await exported({})));
      expect(lines.slice(1).every((line) => /,Store \d+,/.test(line))).toBe(true);
      expect(calls).toEqual([100, 50]);
    });

    it('writes an XLSX sheet of string cells', async () => {
      add({ minor: 1234n });
      const file = must(await exported({ format: 'xlsx' }));
      const parts: Buffer[] = [];
      for await (const chunk of file.chunks) parts.push(Buffer.from(chunk as Uint8Array));
      const book = new ExcelJS.Workbook();
      await book.xlsx.load(Buffer.concat(parts) as never);
      expect(book.getWorksheet('Ledger')!.getCell('D2').value).toBe(printed);
    });
  });
});
