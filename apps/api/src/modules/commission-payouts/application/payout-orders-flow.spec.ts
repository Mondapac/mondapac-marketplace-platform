import ExcelJS from 'exceljs';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  FakeOrderLabels,
  FakeSellerNames,
} from '../../../../test/support/commission-payouts-dispute-fakes';
import {
  MemoryPayouts,
  ScriptedAccess,
} from '../../../../test/support/commission-payouts-payout-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { ExceljsSheetWriter, type ExportFile } from '../../../platform/list-export';
import type { LedgerKind } from '../domain/ledger';
import type { BreakdownEntry } from '../domain/payout-breakdown';
import type { Payout } from '../domain/payout';
import {
  exportPayoutOrders,
  listPayoutOrders,
  payoutStatement,
  viewOwnPayout,
  type PayoutOrdersDependencies,
} from './payout-orders-flow';

// The orders of one payout for an admin and for its seller, on both Market fixtures: AU in AUD (two
// minor digits), ZZ in JPY (none). What one order gave is the domain's test; here: who may read it,
// the query, the paging and the two files.

const FIXTURES = {
  AU: { currency: 'AUD', zone: 'Australia/Brisbane', offset: '+10:00' },
  ZZ: { currency: 'JPY', zone: 'Asia/Tokyo', offset: '+09:00' },
} as const;
const T0 = Temporal.Instant.from('2026-11-02T00:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const MINE = id<'Seller'>(0x51);
const THEIRS = id<'Seller'>(0x52);
const PAYOUT = id<'Payout'>(0x1001);
const FIRST = id<'SellerOrder'>(0x2001);
const SECOND = id<'SellerOrder'>(0x2002);

const must = <T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T => {
  if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result.error)}`);
  return result.value;
};
async function linesOf(file: ExportFile): Promise<string[]> {
  let out = '';
  for await (const chunk of file.chunks) out += typeof chunk === 'string' ? chunk : '';
  return out.replace('\uFEFF', '').split('\r\n').slice(0, -1);
}

describe.each([['AU'], ['ZZ']] as const)('the orders of a payout in market %s', (code) => {
  const { currency, zone, offset } = FIXTURES[code];
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  const contextOf = (population: 'admin' | 'seller', sellerId = MINE, m = market): CallContext =>
    testCallContext(
      m,
      testAuthenticatedActor(m, {
        population,
        accountId: id<'Account'>(0xa1),
        sessionId: id<'Session'>(0x61),
        sellerId: population === 'seller' ? sellerId : null,
      }),
      'payout-orders',
    );
  const admin = contextOf('admin');
  const seller = contextOf('seller');
  /** `12345` as the files write it in this Market's currency. */
  const text = (minor: number) => (currency === 'JPY' ? String(minor) : (minor / 100).toFixed(2));
  /** A negative amount is a number in a CSV file, so it has no trailing zero. */
  const negative = (minor: number) => (currency === 'JPY' ? String(minor) : String(minor / 100));

  let payouts: MemoryPayouts;
  let entries: BreakdownEntry[];
  let labels: FakeOrderLabels;
  let access: ScriptedAccess;
  let deps: PayoutOrdersDependencies;

  const row = (
    sellerOrderId: Id<'SellerOrder'>,
    kind: LedgerKind,
    amountMinor: bigint,
    minutes: number,
  ): BreakdownEntry => ({
    sellerOrderId,
    orderId: id<'Order'>(sellerOrderId === FIRST ? 0x3001 : 0x3002),
    kind,
    amountMinor,
    rateBps: kind === 'commission' ? 1500 : null,
    occurredAtMs: T0.add({ minutes }).epochMilliseconds,
    recordedAtMs: T0.add({ minutes }).epochMilliseconds,
  });
  const store = (fields: Partial<Payout> = {}) => {
    const payout: Payout = {
      id: PAYOUT,
      sellerId: MINE,
      currency,
      gross: 33000n,
      netted: 2000n,
      transfer: 31000n,
      approvalMode: 'AUTO',
      approvalReason: null,
      minimum: 5000n,
      slotAt: T0.add({ hours: 24 }),
      state: 'paid',
      approval: null,
      transferExecutionId: null,
      outcomeCode: null,
      instructingAt: null,
      abandonedAt: null,
      createdAt: T0.add({ hours: 24 }),
      stateChangedAt: T0.add({ hours: 25 }),
      version: 1,
      split: null,
      aboveLimitReason: null,
      ...fields,
    };
    payouts.rows.set(`${code}:${payout.id}`, payout);
    payouts.itemRows.set(`${code}:${payout.id}`, [
      { sellerOrderId: FIRST, amount: 13000n },
      { sellerOrderId: SECOND, amount: 20000n },
    ]);
  };

  beforeEach(() => {
    payouts = new MemoryPayouts();
    // The sample of the approved design: 165 sold, 10 delivery, 15 % commission, 30 refunded.
    entries = [
      row(FIRST, 'sale', 16500n, 0),
      row(FIRST, 'shipping', 1000n, 0),
      row(FIRST, 'commission', 2250n, 0),
      row(FIRST, 'refund-sale', 2650n, 60),
      row(FIRST, 'refund-commission', 400n, 60),
      row(SECOND, 'sale', 23000n, 5),
      row(SECOND, 'commission', 3000n, 5),
    ];
    labels = new FakeOrderLabels();
    labels.sellerOrders.set(FIRST, { orderId: id<'Order'>(0x3001), reference: 'MP-7K3D-9QXA-1' });
    labels.sellerOrders.set(SECOND, { orderId: id<'Order'>(0x3002), reference: 'MP-8K3D-9QXA-2' });
    labels.orders.set(id<'Order'>(0x3001), 'MP-7K3D-9QXA');
    labels.orders.set(id<'Order'>(0x3009), 'MP-9K3D-9QXA');
    access = new ScriptedAccess();
    access.zonesBySeller.set(MINE, { zone, provisional: false });
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      payouts,
      entries: {
        // One chunk per order, as the reader promises: never half an order.
        async *entriesOf(_market, sellerId, asked, ids) {
          await Promise.resolve();
          if (sellerId !== MINE || asked !== currency) return;
          const known = new Set(entries.map((entry) => entry.sellerOrderId));
          for (const wanted of ids.filter((one) => known.has(one))) {
            yield entries.filter((entry) => entry.sellerOrderId === wanted);
          }
        },
      },
      orderLabels: labels,
      sellerNames: new FakeSellerNames(),
      access,
      sheetWriter: new ExceljsSheetWriter(),
      clock: new FixedClock(T0),
    };
    store();
  });

  const list = (input: Record<string, unknown> = {}, audience: 'admin' | 'seller' = 'admin') =>
    listPayoutOrders(deps, audience === 'admin' ? admin : seller, audience, {
      payoutId: PAYOUT,
      ...input,
    });
  const idsOf = async (input: Record<string, unknown>) =>
    must(await list(input)).items.map((order) => order.sellerOrderId);

  it.each(['admin', 'seller'] as const)('gives the %s each order and the total', async (who) => {
    const page = must(await list({}, who));
    expect(page).toMatchObject({
      currency,
      totals: {
        sales: 39500n,
        delivery: 1000n,
        commission: -5250n,
        refunds: -2250n,
        other: 0n,
        net: 33000n,
        withoutParts: 0,
      },
      netted: 2000n,
      transfer: 31000n,
      counts: { all: 2, refunded: 1, other: 0 },
      wholeCounts: { all: 2, refunded: 1, other: 0 },
      total: 2,
      page: 1,
      pageSize: 25,
      paging: 'pages',
      hasNext: false,
    });
    expect(page.totals.net - page.netted).toBe(page.transfer);
    expect(page.items).toMatchObject([
      { sellerOrderId: SECOND, reference: 'MP-8K3D-9QXA-2', net: 20000n },
      {
        sellerOrderId: FIRST,
        reference: 'MP-7K3D-9QXA-1',
        net: 13000n,
        sums: { sales: 16500n, delivery: 1000n, commission: -2250n, refunds: -2250n },
        rate: { minBps: 1500, maxBps: 1500 },
        actions: ['open-order'],
      },
    ]);
  });

  it('shows another seller, another Market or a voided payout as unknown', async () => {
    const missing = { ok: false, error: { code: 'commission-payouts.payout-not-found' } };
    const theirs = contextOf('seller', THEIRS);
    const elsewhere = contextOf('admin', MINE, other);
    const input = { payoutId: PAYOUT };
    expect(await listPayoutOrders(deps, theirs, 'seller', input)).toEqual(missing);
    expect(await exportPayoutOrders(deps, theirs, 'seller', input)).toEqual(missing);
    expect(await payoutStatement(deps, theirs, 'seller', input)).toEqual(missing);
    expect(await viewOwnPayout(deps, theirs, input)).toEqual(missing);
    expect(await listPayoutOrders(deps, elsewhere, 'admin', input)).toEqual(missing);
    store({ state: 'voided' });
    expect(await list({}, 'seller')).toEqual(missing);
    expect(await viewOwnPayout(deps, seller, input)).toEqual(missing);
    expect(must(await list()).total).toBe(2);
  });

  it('refuses a caller of the other panel', async () => {
    const denied = { ok: false, error: { code: 'access.denied' } };
    const input = { payoutId: PAYOUT };
    expect(await listPayoutOrders(deps, seller, 'admin', input)).toEqual(denied);
    expect(await exportPayoutOrders(deps, seller, 'admin', input)).toEqual(denied);
    expect(await payoutStatement(deps, seller, 'admin', input)).toEqual(denied);
    expect(await listPayoutOrders(deps, admin, 'seller', input)).toEqual(denied);
    expect(await viewOwnPayout(deps, admin, input)).toEqual(denied);
  });

  it('searches by reference or id, and never answers a failed lookup with every order', async () => {
    expect(await idsOf({ q: 'MP-7K3D-9QXA' })).toEqual([FIRST]);
    expect(await idsOf({ q: SECOND })).toEqual([SECOND]);
    expect(await idsOf({ q: id<'Order'>(0x3001) })).toEqual([FIRST]);
    // Of no order, and of an order that is not in this payout.
    expect(await idsOf({ q: 'MP-0000-0000' })).toEqual([]);
    expect(await idsOf({ q: 'MP-9K3D-9QXA' })).toEqual([]);
    labels.allowed = false;
    expect(await list({ q: 'MP-7K3D-9QXA' })).toMatchObject({
      error: { code: 'validation.failed', fields: [{ path: 'q', code: 'format' }] },
    });
    expect(must(await list()).items[0]).toMatchObject({
      reference: null,
      orderId: null,
      actions: [],
    });
    labels.down = true;
    expect(await list({ q: 'MP-7K3D-9QXA' })).toMatchObject({
      error: { code: 'commission-payouts.search-unavailable' },
    });
  });

  it('filters, sorts and pages, and the totals stay those of the payout', async () => {
    expect(await idsOf({ view: 'refunded' })).toEqual([FIRST]);
    expect(await idsOf({ maxAmount: '13000' })).toEqual([FIRST]);
    // The tabs count what the filters match, not the tab or the search.
    expect(must(await list({ minAmount: '13001', view: 'refunded', q: FIRST }))).toMatchObject({
      items: [],
      counts: { all: 1, refunded: 0, other: 0 },
      wholeCounts: { all: 2, refunded: 1, other: 0 },
    });
    expect(await idsOf({ sort: 'net', direction: 'asc' })).toEqual([FIRST, SECOND]);
    const second = must(await list({ page: 2, pageSize: 1 }));
    expect(second.items.map((order) => order.sellerOrderId)).toEqual([FIRST]);
    expect(second).toMatchObject({ total: 2, page: 2, totals: { net: 33000n } });

    // Previous and next: no total, and whether another page follows.
    const paging = { paging: 'prev-next', pageSize: 1 };
    const first = must(await list(paging));
    expect(first).toMatchObject({ total: null, page: 1, pageSize: 1, hasNext: true });
    const next = must(await list({ ...paging, page: 2 }));
    expect(next.items.map((order) => order.sellerOrderId)).toEqual([FIRST]);
    expect(next.hasNext).toBe(false);
  });

  it.each([
    [{ payoutId: 'nope' }, 'payoutId'],
    [{ view: 'mine' }, 'view'],
    [{ sellerId: MINE }, 'sellerId'],
    [{ sort: 'rate' }, 'sort'],
    [{ minAmount: '5', maxAmount: '4' }, 'maxAmount'],
    [{ paging: 'x' }, 'paging'],
    [{ pageSize: 101 }, 'pageSize'],
    [{ q: 'x'.repeat(65) }, 'q'],
  ])('refuses %j', async (input, path) => {
    expect(await list(input)).toMatchObject({
      error: { code: 'validation.failed', fields: [{ path }] },
    });
  });

  it('exports the chosen orders or the filtered ones, negative amounts as numbers', async () => {
    const input = { payoutId: PAYOUT, columns: 'paid,rate,other' };
    const chosen = must(await exportPayoutOrders(deps, admin, 'admin', { ...input, ids: FIRST }));
    expect(chosen.filename).toBe('payout-orders-2026-11-02.csv');
    expect(await linesOf(chosen)).toEqual([
      'Order,Sales,Delivery,Commission,Refunds,Net,Currency,Paid on,Commission rate,Other',
      `MP-7K3D-9QXA-1,${text(16500)},${text(1000)},${negative(-2250)},${negative(-2250)},` +
        `${text(13000)},${currency},${T0.toZonedDateTimeISO(zone).toString({ timeZoneName: 'never' })},15%,${text(0)}`,
    ]);
    const refunded = must(
      await exportPayoutOrders(deps, seller, 'seller', { payoutId: PAYOUT, view: 'refunded' }),
    );
    expect(await linesOf(refunded)).toHaveLength(2);
    expect(
      await exportPayoutOrders(deps, admin, 'admin', { ...input, ids: `${FIRST},${id(0x9)}` }),
    ).toEqual({ ok: false, error: { code: 'commission-payouts.payout-order-not-found' } });
  });

  it('writes a statement that adds up to the transfer', async () => {
    const file = must(await payoutStatement(deps, seller, 'seller', { payoutId: PAYOUT }));
    expect(file.filename).toBe('payout-statement-00001001-2026-11-03.csv');
    const lines = await linesOf(file);
    expect(lines[0]).toBe('Payout statement,Not a tax invoice');
    expect(lines).toContain('Status,Paid');
    expect(lines.find((line) => line.startsWith('Payout on'))).toContain(offset);
    expect(lines.slice(-3)).toEqual([
      `Total,,${text(39500)},${text(1000)},,${negative(-5250)},${negative(-2250)},${text(0)},${text(33000)}`,
      `Kept against what you owed,,,,,,,,${negative(-2000)}`,
      `Transfer,,,,,,,,${text(31000)}`,
    ]);
    // The oldest order first, as a statement reads.
    expect(lines[lines.length - 5]).toMatch(/^MP-7K3D-9QXA-1,/);
  });

  it('says so in the statement when an order has only its net', async () => {
    entries = entries.filter((entry) => entry.sellerOrderId !== SECOND);
    const file = must(await payoutStatement(deps, admin, 'admin', { payoutId: PAYOUT }));
    const lines = await linesOf(file);
    expect(lines[lines.length - 1]).toBe('Orders with only a net amount: 1');
    expect(lines.find((line) => line.startsWith('MP-8K3D-9QXA-2'))).toMatch(
      new RegExp(`,,,,,,${text(20000)}$`),
    );
  });

  it('writes an XLSX statement, and refuses a seller file with dates it cannot place', async () => {
    const input = { payoutId: PAYOUT, format: 'xlsx' };
    const file = must(await payoutStatement(deps, seller, 'seller', input));
    const bytes: Uint8Array[] = [];
    for await (const chunk of file.chunks) bytes.push(chunk as Uint8Array);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(Buffer.concat(bytes) as unknown as ArrayBuffer);
    expect(book.getWorksheet('Statement')?.getCell('A1').value).toBe('Payout statement');
    access.unavailable = true;
    expect(await payoutStatement(deps, seller, 'seller', input)).toEqual({
      ok: false,
      error: { code: 'commission-payouts.unavailable' },
    });
    // An admin still gets the file, in UTC like the other admin files.
    expect((await payoutStatement(deps, admin, 'admin', input)).ok).toBe(true);
  });

  it('counts the orders of an own payout, and tells only an admin how it is cut', async () => {
    store({
      split: { id: id(0x71), partNo: 2, partCount: 3, total: 90000n, limit: 40000n },
    });
    const own = must(await viewOwnPayout(deps, seller, { payoutId: PAYOUT }));
    expect(own).toMatchObject({ status: 'paid', orderCount: 2 });
    expect(own).not.toHaveProperty('part');
    const input = { payoutId: PAYOUT };
    const theirs = await linesOf(must(await payoutStatement(deps, seller, 'seller', input)));
    expect(theirs.some((line) => line.startsWith('Part,'))).toBe(false);
    const ours = await linesOf(must(await payoutStatement(deps, admin, 'admin', input)));
    expect(ours).toContain('Part,2 of 3');
    expect(ours).toContain(`Kept against what the seller owes,,,,,,,,${negative(-2000)}`);
  });

  it('reads no order of a payout for a caller who may not see it', async () => {
    const items = jest.spyOn(payouts, 'findWithItems');
    await listPayoutOrders(deps, contextOf('seller', THEIRS), 'seller', { payoutId: PAYOUT });
    expect(items).not.toHaveBeenCalled();
  });

  it('leaves the day of an order the ledger does not know empty, last and out of a date filter', async () => {
    entries = entries.filter((entry) => entry.sellerOrderId !== SECOND);
    for (const direction of ['asc', 'desc']) {
      expect(await idsOf({ sort: 'paid', direction })).toEqual([FIRST, SECOND]);
    }
    expect(must(await list()).items[1]).toMatchObject({ paidAt: null, sums: null });
    expect(await idsOf({ from: '2026-01-01T00:00:00Z' })).toEqual([FIRST]);
    const file = must(
      await exportPayoutOrders(deps, admin, 'admin', {
        payoutId: PAYOUT,
        ids: SECOND,
        columns: 'paid',
      }),
    );
    expect((await linesOf(file))[1]).toBe(`MP-8K3D-9QXA-2,,,,,${text(20000)},${currency},`);
  });

  it('keeps the order id out of the file of a reader who may not see orders', async () => {
    labels.allowed = false;
    const input = { payoutId: PAYOUT, ids: FIRST, columns: 'order-id' };
    const lines = await linesOf(must(await exportPayoutOrders(deps, admin, 'admin', input)));
    expect(lines[1]).toMatch(new RegExp(`^${FIRST},.*,$`));
  });

  it('never exports every order when the reference cannot be looked up', async () => {
    labels.down = true;
    expect(
      await exportPayoutOrders(deps, admin, 'admin', { payoutId: PAYOUT, q: 'MP-7K3D-9QXA' }),
    ).toEqual({ ok: false, error: { code: 'commission-payouts.search-unavailable' } });
  });

  it('refuses a list file of more than 10,000 orders; the statement holds them all', async () => {
    const count = 10_001;
    payouts.itemRows.set(
      `${code}:${PAYOUT}`,
      Array.from({ length: count }, (_, n) => ({
        sellerOrderId: id<'SellerOrder'>(0x10000 + n),
        amount: 1n,
      })),
    );
    const input = { payoutId: PAYOUT };
    expect(await exportPayoutOrders(deps, admin, 'admin', input)).toMatchObject({
      error: { code: 'batch.too-large' },
    });
    const lines = await linesOf(must(await payoutStatement(deps, admin, 'admin', input)));
    expect(lines.at(-1)).toBe(`Orders with only a net amount: ${count}`);
    expect(lines.length).toBeGreaterThan(count);
  });
});
