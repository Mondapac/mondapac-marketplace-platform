import { err, parseId, Temporal } from '@mondapac/shared-kernel';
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
  FakeStoreSearch,
  ScriptedProbe,
} from '../../../../test/support/commission-payouts-list-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { ExceljsSheetWriter, type ExportFile } from '../../../platform/list-export';
import type {
  ActiveHold,
  BlockedReason,
  BlockedSeller,
  OpenMoney,
  SellerMoney,
} from '../domain/held-money';
import {
  exportHeldMoney,
  HELD_READ_LIMIT,
  listHeldMoney,
  type HeldMoneyDependencies,
  type HeldMoneyPage,
} from './held-money-flow';
import { BLOCKED_REASONS } from '../domain/held-money';
import { BLOCK_REASONS } from '../domain/payout';
import type { PayoutAccountState } from './ports/payout-account-states';

// The admin Held money list (accounting PR 2.2) and its export, on both Market fixtures: AU in AUD
// (two minor digits), ZZ in JPY (none). What a row is, that each order is counted once, the views,
// the search and the export.

const NOW = Temporal.Instant.from('2026-12-20T00:00:00Z');
const daysAgo = (days: number) => NOW.subtract({ hours: 24 * days });
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const seller = (n: number) => id<'Seller'>(0x50 + n);
const order = (n: number) => id<'SellerOrder'>(0x300 + n);
const must = <T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T => {
  if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result.error)}`);
  return result.value;
};
async function linesOf(file: ExportFile): Promise<string[]> {
  let out = '';
  for await (const chunk of file.chunks) out += typeof chunk === 'string' ? chunk : '';
  return out
    .replace(/^\uFEFF/, '')
    .trim()
    .split('\r\n');
}

describe.each([['AU'], ['ZZ']] as const)('the Held money list in market %s', (code) => {
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  const market = testMarketContext(code, 'default');
  const contextOf = (population: 'admin' | 'seller'): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: id<'Account'>(0xad),
        sessionId: id<'Session'>(0x61),
        sellerId: population === 'seller' ? seller(1) : null,
      }),
    );
  const admin = contextOf('admin');

  let holds: ActiveHold[];
  let blocked: BlockedSeller[];
  let money: Map<Id<'Seller'>, SellerMoney>;
  let inOrder: Map<string, string[]>;
  let accounts: Map<string, PayoutAccountState> | 'unavailable';
  let names: FakeSellerNames;
  let stores: FakeStoreSearch;
  let labels: FakeOrderLabels;
  let release: ScriptedProbe;
  let audited: { after: unknown }[];
  let deps: HeldMoneyDependencies;

  beforeEach(() => {
    holds = [];
    blocked = [];
    money = new Map();
    inOrder = new Map();
    accounts = new Map();
    names = new FakeSellerNames();
    stores = new FakeStoreSearch(names.names);
    labels = new FakeOrderLabels();
    release = new ScriptedProbe(true);
    audited = [];
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      reader: {
        activeHolds: (_m, limit) =>
          Promise.resolve(
            [...holds]
              .sort((a, b) => Temporal.Instant.compare(a.placedAt, b.placedAt))
              .slice(0, limit),
          ),
        blockedSellers: (_m, limit) => Promise.resolve(blocked.slice(0, limit)),
        sellerMoney: (_m, ids, asked) => {
          expect(asked).toBe(currency);
          return Promise.resolve(
            new Map(ids.map((one) => [one, money.get(one) ?? { open: [], balance: 0n }])),
          );
        },
        orderMoney: (_m, ids) =>
          Promise.resolve(
            new Map(
              [...money.values()]
                .flatMap((own) => own.open)
                .filter((one) => ids.includes(one.sellerOrderId))
                .map((one) => [one.sellerOrderId, one.net]),
            ),
          ),
        sellerOrdersOf: (_m, orderId) => Promise.resolve(new Set(inOrder.get(orderId) ?? [])),
      },
      policy: { settings: () => ({ currency }) as never, firstValues: () => null },
      terms: {
        read: () => Promise.resolve({ at: () => ({ minimumMinor: 5000n }) } as never),
      } as never,
      sellerNames: names,
      storeSearch: stores,
      orderLabels: labels,
      accountStates: { statesOf: () => Promise.resolve(accounts) },
      releaseProbe: release,
      sheetWriter: new ExceljsSheetWriter(),
      audit: {
        record: (_context, entry) => {
          audited.push(entry);
          return Promise.resolve();
        },
      },
      clock: new FixedClock(NOW),
    };
  });

  const hold = (n: number, fields: Partial<ActiveHold> = {}): ActiveHold => {
    const one: ActiveHold = {
      id: id<'PayoutHold'>(0x900 + n),
      sellerId: seller(1),
      sellerOrderId: null,
      reason: 'admin-review',
      origin: 'admin',
      sourceRef: 'x',
      placedAt: daysAgo(n),
      ...fields,
    };
    holds.push(one);
    return one;
  };
  const owns = (sellerId: Id<'Seller'>, open: [number, bigint, number | null][], balance = 0n) =>
    money.set(sellerId, {
      open: open.map(([n, net, days]): OpenMoney => ({
        sellerOrderId: order(n),
        net,
        eligibleAt: days === null ? null : daysAgo(days),
      })),
      balance,
    });
  const block = (sellerId: Id<'Seller'>, reason: BlockedReason) =>
    blocked.push({ sellerId, reason });
  const list = async (input: Record<string, unknown> = {}) =>
    must(await listHeldMoney(deps, admin, input));
  const amounts = (page: HeldMoneyPage) =>
    page.items.map((row) => [row.key, row.amount.amountMinor, row.alsoStopped]);

  it('counts each order in one row, so the rows add up to the money that is stopped', async () => {
    // One seller: an order with two holds, a hold over the seller, and two free orders.
    owns(seller(1), [
      [1, 1000n, 3],
      [2, 200n, 3],
      [3, 30n, null],
    ]);
    const first = hold(9, { sellerOrderId: order(1), reason: 'dispute', origin: 'system' });
    const second = hold(5, { sellerOrderId: order(1), reason: 'refund-pending' });
    const whole = hold(4);
    // The run calls this seller paused because of the hold: no row of its own.
    block(seller(1), 'payouts-paused');
    // Another seller is held on one order and blocked with the rest.
    owns(seller(2), [
      [4, 7000n, 2],
      [5, 400n, 6],
      [6, 50n, null],
    ]);
    const other = hold(1, { sellerId: seller(2), sellerOrderId: order(4) });
    block(seller(2), 'account-not-ready');

    const page = await list();
    expect(amounts(page)).toEqual([
      [`hold:${first.id}`, 1000n, true],
      // Blocked since the oldest order that was due, not the undelivered one.
      [`seller:${seller(2)}`, 400n, false],
      [`hold:${second.id}`, 0n, true],
      [`hold:${whole.id}`, 230n, false],
      [`hold:${other.id}`, 7000n, false],
    ]);
    expect(page.items[1]!.since.equals(daysAgo(6))).toBe(true);
    expect(page.totalAmount).toEqual({ amountMinor: 8630n, currency });
    expect(page.counts).toEqual({ all: 5, held: 4, blocked: 1, 'over-14-days': 0 });
  });

  it('takes what the seller owes from the money of a hold over the whole seller', async () => {
    const owing = hold(2, { sellerId: seller(1), reason: 'seller-suspended', origin: 'system' });
    const more = hold(1, { sellerId: seller(2), reason: 'seller-suspended', origin: 'system' });
    owns(seller(1), [[1, 900n, 1]], 300n);
    owns(seller(2), [[2, 900n, 1]], 1000n);
    const page = await list();
    expect(amounts(page)).toEqual([
      [`hold:${owing.id}`, 600n, false],
      [`hold:${more.id}`, 0n, false],
    ]);
    expect(page.totalAmount.amountMinor).toBe(600n);
  });

  it('knows every reason a run can block a seller for', () => {
    // A reason that is not listed would hide the seller's money from the page. Payouts that wait
    // for approval are on the Payouts page, and `payouts-not-open` is only told to the seller: a run
    // writes it to nobody, so the money stays in the list under its own reason, or due.
    expect([...BLOCKED_REASONS, 'awaiting-approval', 'payouts-not-open'].sort()).toEqual(
      [...BLOCK_REASONS].sort(),
    );
  });

  it('leaves out a blocked seller who has nothing due, or owes as much', async () => {
    block(seller(1), 'account-not-ready');
    block(seller(2), 'zone-missing');
    block(seller(3), 'cooling-off');
    owns(seller(1), [[1, 900n, null]]);
    owns(seller(2), [[2, 900n, 1]], 900n);
    owns(seller(3), [[3, 900n, 1]], 100n);
    const page = await list();
    expect(amounts(page)).toEqual([[`seller:${seller(3)}`, 800n, false]]);
  });

  it('says what the admin can do: release, the minimum, the dispute and the account', async () => {
    owns(seller(1), [[1, 100n, 1]]);
    owns(seller(2), [[2, 100n, 1]]);
    owns(seller(3), [[3, 100n, 1]]);
    hold(3, { sellerOrderId: order(1), reason: 'dispute', origin: 'system', sourceRef: id(0xd1) });
    hold(2, { sellerId: seller(3), reason: 'admin-review' });
    block(seller(1), 'below-minimum');
    block(seller(2), 'account-not-ready');
    names.names.set(seller(2), 'Corner');
    labels.sellerOrders.set(order(1), { orderId: id<'Order'>(1), reference: 'MP-7K3D-9QXA-2' });
    accounts = new Map([[seller(2), { state: 'remindable', coolingOffUntil: null }]]);

    const rows = new Map((await list()).items.map((row) => [row.reason, row]));
    expect(rows.get('dispute')).toMatchObject({
      actions: [],
      disputeId: id(0xd1),
      order: { reference: 'MP-7K3D-9QXA-2' },
    });
    expect(rows.get('admin-review')).toMatchObject({ actions: ['release'], disputeId: null });
    // Its only order is held: nothing of it is below the minimum.
    expect(rows.has('below-minimum')).toBe(false);
    expect(rows.get('account-not-ready')).toMatchObject({
      storeName: 'Corner',
      account: { state: 'remindable' },
      actions: [],
    });

    release.held = false;
    accounts = 'unavailable';
    names.unavailable = true;
    labels.allowed = false;
    owns(seller(1), [[9, 100n, 1]]);
    const without = new Map((await list()).items.map((row) => [row.reason, row]));
    expect(without.get('admin-review')!.actions).toEqual([]);
    expect(without.get('account-not-ready')).toMatchObject({ storeName: null, account: null });
    expect(without.get('dispute')!.order).toBeNull();
    expect(without.get('below-minimum')!.minimum).toEqual({ amountMinor: 5000n, currency });
  });

  it('filters, sorts and pages, with the counts of every view under the same filters', async () => {
    for (const [n, days, net] of [
      [1, 20, 500n],
      [2, 14, 300n],
      [3, 1, 900n],
    ] as const) {
      owns(seller(n), [[n, net, days]]);
      hold(n, { sellerId: seller(n), placedAt: daysAgo(days) });
    }
    const whose = (page: HeldMoneyPage) => page.items.map((row) => row.sellerId);
    // Exactly 14 days is not over 14 days yet.
    expect(whose(await list({ view: 'over-14-days' }))).toEqual([seller(1)]);
    expect(whose(await list({ view: 'blocked' }))).toEqual([]);
    expect(whose(await list({ sort: 'amount' }))).toEqual([seller(3), seller(1), seller(2)]);
    const some = await list({ minAmount: '500', view: 'over-14-days' });
    expect(some.counts).toEqual({ all: 2, held: 2, blocked: 0, 'over-14-days': 1 });
    expect(some.totalAmount.amountMinor).toBe(500n);
    expect(whose(await list({ maxAmount: '300' }))).toEqual([seller(2)]);
    expect(whose(await list({ from: daysAgo(14).toString(), to: daysAgo(1).toString() }))).toEqual([
      seller(2),
    ]);
    expect(whose(await list({ sellerId: seller(2) }))).toEqual([seller(2)]);
    expect(whose(await list({ reason: 'dispute' }))).toEqual([]);
    expect(whose(await list({ scope: 'order' }))).toEqual([]);

    const second = await list({ page: 2, pageSize: 2 });
    expect([whose(second), second.total, second.hasNext]).toEqual([[seller(3)], 3, false]);
    expect(second.totalAmount.amountMinor).toBe(1700n);
    const loose = await list({ pageSize: 2, paging: 'prev-next' });
    expect([whose(loose), loose.total, loose.hasNext]).toEqual([
      [seller(1), seller(2)],
      null,
      true,
    ]);
  });

  it('searches a seller id, an order reference and a store name, and refuses when it cannot', async () => {
    owns(seller(1), [[1, 500n, 2]]);
    owns(seller(2), [[2, 300n, 2]]);
    const held = hold(1, { sellerOrderId: order(1) });
    hold(2, { sellerId: seller(2) });
    names.names.set(seller(2), 'Corner Store');
    labels.orders.set(id(0x77), 'MP-7K3D-9QXA');
    inOrder.set(id(0x77), [order(1)]);
    const keys = async (q: string) => (await list({ q })).items.map((row) => row.sellerId);

    expect(await keys(seller(2).toUpperCase())).toEqual([seller(2)]);
    expect((await list({ q: 'MP-7K3D-9QXA' })).items.map((row) => row.key)).toEqual([
      `hold:${held.id}`,
    ]);
    labels.allowed = false;
    expect(await keys('corner')).toEqual([seller(2)]);
    stores.capped = true;
    expect((await list({ q: 'corner' })).searchCapped).toBe(true);
    stores.failing = true;
    expect(await listHeldMoney(deps, admin, { q: 'corner' })).toEqual(
      err({ code: 'commission-payouts.search-unavailable' }),
    );
  });

  it('refuses what it does not know, and anyone but a platform admin', async () => {
    expect(await listHeldMoney(deps, contextOf('seller'), {})).toEqual(
      err({ code: 'access.denied' }),
    );
    expect(await exportHeldMoney(deps, contextOf('seller'), {})).toEqual(
      err({ code: 'access.denied' }),
    );
    for (const [input, path] of [
      [{ view: 'x' }, 'view'],
      [{ q: 'a' }, 'q'],
      [{ sellerId: 'x' }, 'sellerId'],
      [{ minAmount: '1.5' }, 'minAmount'],
      [{ minAmount: '9', maxAmount: '1' }, 'maxAmount'],
      [{ from: '2026-12-20' }, 'from'],
      [{ surprise: '1' }, 'surprise'],
      [{ pageSize: 101 }, 'pageSize'],
    ] as const) {
      expect(await listHeldMoney(deps, admin, input)).toMatchObject({
        error: { code: 'validation.failed', fields: [{ path }] },
      });
    }
  });

  it('exports the filter or the chosen rows, audited with counts only', async () => {
    names.names.set(seller(1), '=Corner');
    owns(seller(1), [[1, 12345n, 2]]);
    owns(seller(2), [[2, 300n, 2]]);
    labels.sellerOrders.set(order(1), { orderId: id<'Order'>(1), reference: 'MP-7K3D-9QXA-2' });
    const held = hold(3, { sellerOrderId: order(1), reason: 'dispute', origin: 'system' });
    block(seller(2), 'cooling-off');
    const amount = code === 'AU' ? '123.45' : '12345';

    const lines = await linesOf(
      must(
        await exportHeldMoney(deps, admin, {
          format: 'csv',
          columns: 'order,scope,placed-by,seller-id',
        }),
      ),
    );
    expect(lines[0]).toBe(
      'Seller,Why,Amount,Currency,Since (UTC),Also stopped,Order,Covers,Placed by,Seller ID',
    );
    // A store name that a sheet would run as a formula is made inert.
    expect(lines[1]).toBe(
      `'=Corner,Payment disputed,${amount},${currency},2026-12-17T00:00:00Z,No,MP-7K3D-9QXA-2,One order,System,${seller(1)}`,
    );
    expect(lines).toHaveLength(3);
    const one = await linesOf(
      must(await exportHeldMoney(deps, admin, { ids: `hold:${held.id}`, q: 'ignored' })),
    );
    expect(one).toHaveLength(2);
    expect(await exportHeldMoney(deps, admin, { ids: `hold:${id(0x999)}` })).toEqual(
      err({ code: 'commission-payouts.held-money-row-not-found' }),
    );
    expect(audited.map((entry) => entry.after)).toEqual([
      { format: 'csv', rowCount: 2, selection: 'filter' },
      { format: 'csv', rowCount: 1, selection: 'rows' },
    ]);
  });

  it('says when it could not read everything, and never exports half as everything', async () => {
    blocked = Array.from({ length: HELD_READ_LIMIT + 1 }, (_, n) => ({
      sellerId: seller(n + 1),
      reason: 'zone-missing' as const,
    }));
    owns(seller(1), [[1, 100n, 1]]);
    expect(await list()).toMatchObject({ capped: true, total: 1 });
    expect(await exportHeldMoney(deps, admin, {})).toEqual(
      err({ code: 'batch.too-large', max: HELD_READ_LIMIT }),
    );
  });
});
