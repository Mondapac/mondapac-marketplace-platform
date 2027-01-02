import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { Temporal } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeLabels } from '../../../../test/support/ordering-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import {
  deliveryNet,
  type DeliveryCostCursor,
  type DeliveryCostExtra,
  type DeliveryCostFilter,
  type DeliveryCostRecord,
  type DeliveryCostSort,
} from '../domain/admin-delivery-cost-list';
import type { AdminDeliveryCostListReader } from './ports/admin-delivery-cost-list.reader';
import type { DeliveryCostAnswer, DeliveryCostReader } from './ports/delivery-cost.reader';
import { AdminListDeliveryCosts } from './use-cases/admin-list-delivery-costs.use-case';

// The admin Delivery costs list in memory, on both Market fixtures: the view key, every query
// check, the search resolved by the owning modules (and failing closed), the advisory names and
// shipping costs that never fail the read, and the net of a row. The SQL is in
// test/db/ordering-delivery-cost-list.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-04T10:00:00Z');
const VIEW = 'ordering.order.view';

class RecordingReader implements AdminDeliveryCostListReader {
  records: DeliveryCostRecord[] = [];
  asked: {
    filter: DeliveryCostFilter;
    sort: DeliveryCostSort;
    offset: number;
    limit: number;
    after?: DeliveryCostCursor;
  }[] = [];
  page(
    _m: MarketContext,
    filter: DeliveryCostFilter,
    sort: DeliveryCostSort,
    offset: number,
    limit: number,
    after: DeliveryCostCursor | null = null,
  ) {
    this.asked.push({ filter, sort, offset, limit, ...(after === null ? {} : { after }) });
    return Promise.resolve(this.records.slice(offset, offset + limit));
  }
  counted = 0;
  count() {
    this.counted += 1;
    return Promise.resolve(this.records.length);
  }
  countByTab() {
    return Promise.resolve({ all: 9, costOverCap: 2, inProgress: 4, delivered: 3, cancelled: 2 });
  }
}

class FakeCosts implements DeliveryCostReader {
  readonly costs = new Map<Id<'SellerOrder'>, DeliveryCostExtra>();
  denied = false;
  fail = false;
  readonly calls: (readonly Id<'SellerOrder'>[])[] = [];
  costsOf(_c: CallContext, ids: readonly Id<'SellerOrder'>[]): Promise<DeliveryCostAnswer> {
    this.calls.push(ids);
    if (this.fail) return Promise.reject(new Error('delivery-costs'));
    if (this.denied) return Promise.resolve({ available: false, costs: new Map() });
    return Promise.resolve({ available: true, costs: this.costs });
  }
}

describe.each(['AU', 'ZZ'] as const)('admin delivery cost list in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  const ids = new SequenceIdGenerator(new FixedClock(T0));

  function setup(keys: readonly string[] = [VIEW]) {
    const check: AuthorisationCheck = {
      check: (_context, declaration) => {
        const needs = declaration.rule.kind === 'permissions' ? declaration.rule.allOf : [];
        return Promise.resolve(
          needs.every((key) => keys.includes(key))
            ? { allowed: true }
            : { allowed: false, denial: { code: 'access.denied' } },
        );
      },
    };
    const events: string[] = [];
    const unitOfWork = {
      run: async <T, E>(_m: MarketContext, work: () => Promise<Result<T, E>>) => {
        events.push('unit-open');
        try {
          return await work();
        } finally {
          events.push('unit-closed');
        }
      },
    } as unknown as UnitOfWork;
    const reader = new RecordingReader();
    const labels = new FakeLabels();
    const costReader = new FakeCosts();
    const list = new AdminListDeliveryCosts(createUseCaseGate(markets, check), {
      unitOfWork,
      deliveryCosts: reader,
      labels,
      costReader,
    });
    const context: CallContext = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
    );
    return { list, reader, labels, costReader, events, context };
  }

  const money = (amount: number) => ({ amount: BigInt(amount), currency });
  const record = (overrides: Partial<DeliveryCostRecord> = {}): DeliveryCostRecord => ({
    sellerOrderId: ids.next<'SellerOrder'>(),
    reference: 'MP-0000-0000-1',
    orderId: ids.next<'Order'>(),
    sellerId: ids.next<'Seller'>(),
    accountId: ids.next<'Account'>(),
    paidAt: T0,
    deliveryMethod: 'instant',
    fulfilment: 'to-ship',
    acceptedAt: T0,
    readyAt: null,
    cancelledAt: null,
    deliveredAt: null,
    fleet: 'uber_direct',
    fleetPrice: money(1000),
    margin: money(300),
    buyerPaid: money(1300),
    total: money(5000),
    refunded: money(0),
    courierBooked: true,
    deliveryAttention: null,
    costOverCap: false,
    ...overrides,
  });
  const extra = (overrides: Partial<DeliveryCostExtra> = {}): DeliveryCostExtra => ({
    fallbackFleet: 'zoom2u',
    bookedPrice: money(1400),
    absorbed: money(400),
    capMinor: 500,
    overCap: false,
    feesPaid: null,
    chargedPrice: null,
    chargedOther: null,
    ...overrides,
  });

  it('needs the order view key', async () => {
    const { list, context } = setup([]);
    const result = await list.execute(context, {});
    expect(result).toEqual({ ok: false, error: { code: 'access.denied' } });
  });

  it('answers a page with the tab counts and its total, and defaults to the all tab', async () => {
    const { list, reader, context } = setup();
    reader.records = [record(), record()];
    const result = await list.execute(context, {});
    if (!result.ok) throw new Error('refused');
    expect(result.value.rows).toHaveLength(2);
    expect(result.value.counts).toEqual({
      all: 9,
      costOverCap: 2,
      inProgress: 4,
      delivered: 3,
      cancelled: 2,
    });
    // A tab with no other filter takes its total from the counts: nothing is counted again.
    expect(result.value.total).toBe(9);
    expect(reader.counted).toBe(0);
    expect(reader.asked[0]).toMatchObject({
      filter: { tab: 'all' },
      sort: { key: 'paid', direction: 'desc' },
      offset: 0,
      limit: 25,
    });
  });

  it('counts again once the filter is narrower than a tab', async () => {
    const { list, reader, context } = setup();
    reader.records = [record()];
    const result = await list.execute(context, { tab: 'cost-over-cap', fleet: 'zoom2u' });
    if (!result.ok) throw new Error('refused');
    expect(result.value.total).toBe(1);
    expect(reader.counted).toBe(1);
    expect(reader.asked[0]?.filter).toMatchObject({ tab: 'cost-over-cap', fleet: 'zoom2u' });
  });

  it('refuses every unknown value and every impossible combination', async () => {
    const { list, context } = setup();
    const bad = async (input: Record<string, unknown>, path: string, field: string) => {
      const result = await list.execute(context, input);
      expect(result).toMatchObject({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: expect.arrayContaining([{ path, code: field }]) as unknown,
        },
      });
    };
    await bad({ tab: 'nope' }, 'tab', 'value');
    await bad({ sort: 'total' }, 'sort', 'value');
    await bad({ sort: 'buyer-paid' }, 'sort', 'value');
    await bad({ deliveryMethod: 'pickup' }, 'deliveryMethod', 'value');
    await bad({ fleet: 'Not A Fleet' }, 'fleet', 'format');
    await bad({ sellerId: 'x' }, 'sellerId', 'format');
    await bad({ q: '???' }, 'q', 'format');
    await bad({ search: 'a' }, 'search', 'length');
    await bad({ paidFrom: 'yesterday' }, 'paidFrom', 'format');
    await bad(
      { paidFrom: '2026-12-02T00:00:00Z', paidTo: '2026-12-01T00:00:00Z' },
      'paidTo',
      'range',
    );
    await bad({ page: 0 }, 'page', 'range');
    await bad({ page: 10_001, pageSize: 100 }, 'page', 'too-deep');
    await bad({ cursor: 'x' }, 'cursor', 'format');
    await bad({ limit: 5, sort: 'margin' }, 'sort', 'with-cursor');
  });

  it('pages Previous/Next with a cursor and no total', async () => {
    const { list, reader, context } = setup();
    reader.records = [record(), record(), record()];
    const first = await list.execute(context, { limit: 2 });
    if (!first.ok) throw new Error('refused');
    expect(first.value.rows).toHaveLength(2);
    expect(first.value.total).toBeNull();
    expect(first.value.page).toBeNull();
    expect(first.value.nextCursor).toMatch(/^\d+\.[0-9a-f-]{36}$/);
    const next = await list.execute(context, { limit: 2, cursor: first.value.nextCursor });
    if (!next.ok) throw new Error('refused');
    expect(reader.asked[1]?.after?.sellerOrderId).toBe(first.value.rows[1]?.sellerOrderId);
  });

  it('resolves the search by the owning modules before the read unit, and fails closed', async () => {
    const { list, labels, reader, events, context } = setup();
    const accountId = ids.next<'Account'>();
    labels.customers.set(accountId, { displayName: 'Dana Smith', email: 'd@example.test' });
    reader.records = [record()];
    const result = await list.execute(context, { search: 'dana' });
    if (!result.ok) throw new Error('refused');
    expect(reader.asked[0]?.filter.parties?.accountIds).toEqual([accountId]);
    expect(result.value.searchScope).toBe('customers-and-stores');
    expect(events[0]).toBe('unit-open');
    labels.fail.add('customers');
    const failed = await list.execute(context, { search: 'dana' });
    expect(failed).toEqual({ ok: false, error: { code: 'ordering.search-unavailable' } });
  });

  it('adds names and shipping costs after the read unit, and works out the net', async () => {
    const { list, reader, labels, costReader, events, context } = setup();
    const row = record();
    reader.records = [row];
    labels.stores.set(row.sellerId, 'Store One');
    costReader.costs.set(row.sellerOrderId, extra({ feesPaid: money(100) }));
    const result = await list.execute(context, {});
    if (!result.ok) throw new Error('refused');
    const [first] = result.value.rows;
    expect(first?.storeName).toBe('Store One');
    expect(first?.extra?.absorbed).toEqual(money(400));
    // 1300 paid - 1400 for the booked fleet - 100 fees: the platform lost money on this delivery.
    expect(first?.net).toEqual(money(-200));
    expect(first?.netStatus).toBe('known');
    expect(first?.stage).toBe('to-prepare');
    expect(first?.actions).toEqual(['view-order']);
    expect(result.value.costsAvailable).toBe(true);
    expect(events).toEqual(['unit-open', 'unit-closed']);
    expect(costReader.calls).toEqual([[row.sellerOrderId]]);
  });

  it('shows the empty extra for a delivery shipping holds nothing beyond the quote for', async () => {
    const { list, reader, context } = setup();
    const row = record();
    reader.records = [row];
    const result = await list.execute(context, {});
    if (!result.ok) throw new Error('refused');
    expect(result.value.rows[0]?.extra).toEqual({
      fallbackFleet: null,
      bookedPrice: null,
      absorbed: null,
      capMinor: null,
      overCap: false,
      feesPaid: null,
      chargedPrice: null,
      chargedOther: null,
    });
    expect(result.value.rows[0]?.net).toEqual(row.margin);
  });

  it('says why a row has no net, and never a zero', async () => {
    const { list, reader, context } = setup();
    reader.records = [
      record({ courierBooked: false }),
      record({ courierBooked: false, cancelledAt: T0, buyerPaid: money(0) }),
    ];
    const result = await list.execute(context, {});
    if (!result.ok) throw new Error('refused');
    expect(result.value.rows.map((row) => [row.net, row.netStatus])).toEqual([
      [null, 'waiting'],
      [null, 'not-counted'],
    ]);
  });

  it('never fails the list when shipping is refused or down', async () => {
    const { list, reader, costReader, context } = setup();
    reader.records = [record()];
    costReader.denied = true;
    const denied = await list.execute(context, {});
    if (!denied.ok) throw new Error('refused');
    expect(denied.value.costsAvailable).toBe(false);
    // Without shipping's key the cost figures are hidden too, not only the shipping side.
    expect(denied.value.rows[0]).toMatchObject({
      extra: null,
      net: null,
      netStatus: null,
      fleetPrice: null,
      margin: null,
    });
    costReader.denied = false;
    costReader.fail = true;
    const down = await list.execute(context, {});
    if (!down.ok) throw new Error('refused');
    expect(down.value.costsAvailable).toBe(false);
    expect(down.value.rows).toHaveLength(1);
  });

  it('shows the fleet price and margin with the key, and ranks by them only then', async () => {
    const { list, reader, costReader, context } = setup();
    reader.records = [record()];
    const allowed = await list.execute(context, { sort: 'margin', direction: 'asc' });
    if (!allowed.ok) throw new Error('refused');
    expect(allowed.value.rows[0]?.margin).not.toBeNull();
    expect(allowed.value.rows[0]?.fleetPrice).not.toBeNull();
    expect(reader.asked[reader.asked.length - 1]?.sort).toEqual({
      key: 'margin',
      direction: 'asc',
    });
    costReader.denied = true;
    const denied = await list.execute(context, { sort: 'fleet-price', direction: 'asc' });
    if (!denied.ok) throw new Error('refused');
    // The ranking would show the hidden figures: it falls back to the newest payment first.
    expect(reader.asked[reader.asked.length - 1]?.sort).toEqual({ key: 'paid', direction: 'desc' });
    costReader.fail = true;
    costReader.denied = false;
    await list.execute(context, { sort: 'margin' });
    expect(reader.asked[reader.asked.length - 1]?.sort).toEqual({ key: 'paid', direction: 'desc' });
  });

  it('leaves names blank when a lookup fails, and asks nothing for an empty page', async () => {
    const { list, reader, labels, costReader, context } = setup();
    reader.records = [record()];
    labels.fail.add('stores');
    labels.fail.add('customers');
    const result = await list.execute(context, {});
    if (!result.ok) throw new Error('refused');
    expect(result.value.rows[0]).toMatchObject({ storeName: null, customer: null });
    reader.records = [];
    costReader.calls.length = 0;
    const empty = await list.execute(context, {});
    if (!empty.ok) throw new Error('refused');
    expect(empty.value.rows).toEqual([]);
    expect(costReader.calls).toEqual([]);
  });
});

describe('deliveryNet', () => {
  const m = (amount: number, currency = 'AUD') => ({ amount: BigInt(amount), currency });
  const none: DeliveryCostExtra = {
    fallbackFleet: null,
    bookedPrice: null,
    absorbed: null,
    capMinor: null,
    overCap: false,
    feesPaid: null,
    chargedPrice: null,
    chargedOther: null,
  };
  type Facts = Parameters<typeof deliveryNet>[0];
  /** A delivered part: the buyer paid 1300, the fleet quoted 1000. */
  const part = (over: Partial<Facts> = {}): Facts => ({
    buyerPaid: m(1300),
    fleetPrice: m(1000),
    fulfilment: 'delivered',
    cancelledAt: null,
    total: m(5000),
    refunded: m(0),
    courierBooked: true,
    deliveryAttention: null,
    ...over,
  });
  const known = (amount: number) => ({ status: 'known', amount: m(amount) });
  const no = (status: string) => ({ status, amount: null });
  const fallback = (price: number | null, absorbed: number | null): DeliveryCostExtra => ({
    ...none,
    fallbackFleet: 'zoom2u',
    bookedPrice: price === null ? null : m(price),
    absorbed: absorbed === null ? null : m(absorbed),
  });

  it('is what the buyer paid less the quote and the fees', () => {
    expect(deliveryNet(part(), none)).toEqual(known(300));
    expect(deliveryNet(part(), { ...none, feesPaid: m(50) })).toEqual(known(250));
  });

  it('is a loss of the whole courier cost when delivery was free or was given back', () => {
    expect(deliveryNet(part({ buyerPaid: m(0) }), none)).toEqual(known(-1000));
    expect(deliveryNet(part({ buyerPaid: m(800) }), none)).toEqual(known(-200));
  });

  it("uses the booked fleet's own price, dearer or cheaper than the quote", () => {
    expect(deliveryNet(part(), fallback(1400, 400))).toEqual(known(-100));
    // The stored difference stops at zero; the saving is still counted.
    expect(deliveryNet(part(), fallback(700, 0))).toEqual(known(600));
  });

  it('is unknown when the price of the booked fleet could not be read', () => {
    expect(deliveryNet(part(), { ...fallback(null, null), feesPaid: m(50) })).toEqual(
      no('unknown'),
    );
  });

  it('waits while no courier is booked', () => {
    const open = part({ fulfilment: 'to-ship', courierBooked: false });
    expect(deliveryNet(open, none)).toEqual(no('waiting'));
    expect(deliveryNet({ ...open, deliveryAttention: 'no-carrier' }, none)).toEqual(no('waiting'));
    expect(deliveryNet({ ...open, courierBooked: true }, none)).toEqual(known(300));
  });

  it('knows a courier was booked from the parcel or the fallback when the note was missed', () => {
    const missed = part({ courierBooked: false });
    expect(deliveryNet(missed, none)).toEqual(known(300));
    expect(deliveryNet({ ...missed, fulfilment: 'shipped' }, none)).toEqual(known(300));
    expect(deliveryNet({ ...missed, fulfilment: 'to-ship' }, fallback(1200, 200))).toEqual(
      known(100),
    );
  });

  it.each([
    ['cancelled', { cancelledAt: T0 }],
    ['refunded in full', { refunded: m(5000) }],
  ])('does not count a part %s before a courier was booked', (_name, closed) => {
    const row = part({ fulfilment: 'to-ship', courierBooked: false, buyerPaid: m(0), ...closed });
    expect(deliveryNet(row, none)).toEqual(no('not-counted'));
  });

  it('costs only the fees when the part was cancelled after a courier was booked', () => {
    const row = part({ fulfilment: 'to-ship', cancelledAt: T0, buyerPaid: m(0) });
    expect(deliveryNet(row, none)).toEqual(known(0));
    expect(deliveryNet(row, { ...none, feesPaid: m(450) })).toEqual(known(-450));
    expect(deliveryNet(row, { ...fallback(1400, 400), feesPaid: m(450) })).toEqual(known(-450));
  });

  it('keeps the whole cost when the money went back after the parcel left', () => {
    const row = part({ fulfilment: 'shipped', refunded: m(5000), buyerPaid: m(0) });
    expect(deliveryNet(row, none)).toEqual(known(-1000));
  });

  it('waits for another courier when the fleet cancelled, and costs the fees once closed', () => {
    const gone = part({ fulfilment: 'to-ship', deliveryAttention: 'carrier-cancelled' });
    expect(deliveryNet(gone, none)).toEqual(no('waiting'));
    expect(deliveryNet({ ...gone, deliveryAttention: 'no-carrier' }, none)).toEqual(no('waiting'));
    const closed = { ...gone, refunded: m(5000), buyerPaid: m(0) };
    expect(deliveryNet(closed, { ...none, feesPaid: m(200) })).toEqual(known(-200));
  });

  it.each(['carrier-unknown', 'cancel-unknown'] as const)(
    'is unknown when the fleet never answered (%s)',
    (deliveryAttention) => {
      const row = part({ fulfilment: 'to-ship', cancelledAt: T0, deliveryAttention });
      expect(deliveryNet(row, none)).toEqual(no('unknown'));
      expect(deliveryNet(part({ deliveryAttention }), none)).toEqual(known(300));
    },
  );

  it('is not available without shipping, and never mixes currencies', () => {
    expect(deliveryNet(part(), null)).toBeNull();
    expect(deliveryNet(part(), { ...none, feesPaid: m(100, 'JPY') })).toEqual(no('unknown'));
  });
});
