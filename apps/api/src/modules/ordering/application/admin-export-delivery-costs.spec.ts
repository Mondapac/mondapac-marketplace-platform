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
import type { AuditEntry } from '@mondapac/shared-kernel';
import type { AuthorisationCheck } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { ExceljsSheetWriter } from '../../../platform/list-export';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type {
  DeliveryCostCursor,
  DeliveryCostExtra,
  DeliveryCostFilter,
  DeliveryCostRecord,
} from '../domain/admin-delivery-cost-list';
import type { AdminDeliveryCostListReader } from './ports/admin-delivery-cost-list.reader';
import type { DeliveryCostAnswer, DeliveryCostReader } from './ports/delivery-cost.reader';
import { zonedText } from './sales-list-export';
import { AdminExportDeliveryCosts } from './use-cases/admin-export-delivery-costs.use-case';

// The Delivery costs export in memory, on both Market fixtures: the view key, the columns and their
// order, money split in two cells, the shipping side empty without it, the selected rows, and what
// the list refuses. The reader's SQL is in test/db/ordering-delivery-cost-list.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-04T23:30:00Z');
const VIEW = 'ordering.order.view';
const ZONES: Readonly<Record<string, string>> = { AU: 'Australia/Brisbane', ZZ: 'Asia/Tokyo' };

class Reader implements AdminDeliveryCostListReader {
  records: DeliveryCostRecord[] = [];
  filters: DeliveryCostFilter[] = [];
  page(
    _m: MarketContext,
    filter: DeliveryCostFilter,
    _s: unknown,
    offset: number,
    limit: number,
    after: DeliveryCostCursor | null = null,
  ) {
    this.filters.push(filter);
    const chosen =
      filter.ids === null
        ? this.records
        : this.records.filter((r) => filter.ids!.includes(r.sellerOrderId));
    const start =
      after === null
        ? offset
        : chosen.findIndex((r) => r.sellerOrderId === after.sellerOrderId) + 1;
    return Promise.resolve(chosen.slice(start, start + limit));
  }
  count(_m: MarketContext, filter: DeliveryCostFilter) {
    return Promise.resolve(
      filter.ids === null
        ? this.records.length
        : this.records.filter((r) => filter.ids!.includes(r.sellerOrderId)).length,
    );
  }
  countByTab() {
    return Promise.resolve({
      all: this.records.length,
      costOverCap: 0,
      inProgress: 0,
      delivered: 0,
      cancelled: 0,
    });
  }
}

const linesOf = async (chunks: AsyncIterable<string | Uint8Array>) => {
  let out = '';
  for await (const chunk of chunks) out += typeof chunk === 'string' ? chunk : '';
  return out
    .replace(/^\uFEFF/, '')
    .split('\r\n')
    .filter((line) => line !== '');
};

describe.each(['AU', 'ZZ'] as const)('admin delivery costs export in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  const zone = ZONES[code]!;
  const ids = new SequenceIdGenerator(new FixedClock(T0));
  const decimal = (minor: bigint) =>
    currency === 'JPY' ? `${minor}` : (Number(minor) / 100).toFixed(2);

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
    const reader = new Reader();
    const labels = new FakeLabels();
    const costs = new Map<Id<'SellerOrder'>, DeliveryCostExtra>();
    let available = true;
    const costReader: DeliveryCostReader = {
      costsOf: (): Promise<DeliveryCostAnswer> =>
        Promise.resolve({
          available,
          costs: available ? costs : new Map(),
        }),
    };
    const audited: AuditEntry[] = [];
    const exportCosts = new AdminExportDeliveryCosts(createUseCaseGate(markets, check), {
      unitOfWork: {
        run: <T, E>(_m: MarketContext, work: () => Promise<Result<T, E>>) => work(),
      } as unknown as UnitOfWork,
      deliveryCosts: reader,
      labels,
      costReader,
      clock: new FixedClock(T0),
      sheetWriter: new ExceljsSheetWriter(),
      audit: {
        record: (_context: CallContext, entry: AuditEntry) => {
          audited.push(entry);
          return Promise.resolve();
        },
      },
      zones: { zoneOf: (m: MarketContext) => ZONES[m.marketId]! },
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
    return {
      audited,
      exportCosts,
      reader,
      labels,
      costs,
      context,
      deny: () => (available = false),
    };
  }

  const money = (amount: bigint) => ({ amount, currency });
  const record = (overrides: Partial<DeliveryCostRecord> = {}): DeliveryCostRecord => ({
    sellerOrderId: ids.next<'SellerOrder'>(),
    reference: 'MP-0000-0000-1',
    orderId: ids.next<'Order'>(),
    sellerId: ids.next<'Seller'>(),
    accountId: ids.next<'Account'>(),
    paidAt: T0,
    deliveryMethod: 'same_day',
    fulfilment: 'to-ship',
    acceptedAt: T0,
    readyAt: null,
    cancelledAt: null,
    deliveredAt: null,
    fleet: 'uber_direct',
    fleetPrice: money(1000n),
    margin: money(300n),
    buyerPaid: money(1300n),
    total: money(5000n),
    refunded: money(0n),
    courierBooked: true,
    deliveryAttention: null,
    costOverCap: true,
    ...overrides,
  });

  it('needs ordering.order.view and reads nothing without it', async () => {
    expect(AdminExportDeliveryCosts.access.rule).toEqual({ kind: 'permissions', allOf: [VIEW] });
    const { audited, exportCosts, reader, context } = setup([]);
    const result = await exportCosts.execute(context, {});
    expect(!result.ok && result.error.code).toBe('access.denied');
    expect(audited).toEqual([]);
    expect(reader.filters).toEqual([]);
  });

  it('writes an audit row that names the list', async () => {
    const { audited, exportCosts, reader, context } = setup();
    reader.records = [record()];
    expect((await exportCosts.execute(context, {})).ok).toBe(true);
    expect(audited).toEqual([
      expect.objectContaining({
        action: 'ordering.sales-list.exported',
        after: {
          list: 'delivery-costs',
          format: 'csv',
          rowCount: 1,
          selection: 'filter',
          withCustomers: true,
        },
      }),
    ]);
  });

  it('writes every column, with money split in two cells and the times in the zone', async () => {
    const { exportCosts, reader, labels, costs, context } = setup();
    const row = record();
    reader.records = [row];
    labels.stores.set(row.sellerId, '=Store');
    labels.customers.set(row.accountId, { displayName: 'Sara', email: 'sara@example.test' });
    costs.set(row.sellerOrderId, {
      fallbackFleet: 'zoom2u',
      bookedPrice: money(1900n),
      absorbed: money(900n),
      capMinor: 500,
      overCap: true,
      feesPaid: money(100n),
      chargedPrice: null,
      chargedOther: null,
    });
    const result = await exportCosts.execute(context, {});
    if (!result.ok) throw new Error(result.error.code);
    expect(result.value.filename).toBe(
      `delivery-costs-${T0.toZonedDateTimeISO(zone).toPlainDate().toString()}.csv`,
    );
    const [header, line] = await linesOf(result.value.chunks);
    expect(header).toBe(
      'Order ID,Seller order ID,Stage,Store,Seller ID,Customer,Customer email,Paid,' +
        'Delivery method,Fleet quoted,Fleet price,Fleet price currency,Margin,Margin currency,' +
        'Buyer paid (incl. tax),Buyer paid (incl. tax) currency,Fallback fleet,' +
        'Fallback fleet price,Fallback fleet price currency,Absorbed by platform,' +
        'Absorbed by platform currency,Fleet fees paid,Fleet fees paid currency,' +
        'Net (buyer paid less courier cost),Net (buyer paid less courier cost) currency,Over cap',
    );
    expect(line).toBe(
      [
        row.orderId,
        row.sellerOrderId,
        'to-prepare',
        "'=Store",
        row.sellerId,
        'Sara',
        'sara@example.test',
        zonedText(T0, zone),
        'same_day',
        'uber_direct',
        decimal(1000n),
        currency,
        decimal(300n),
        currency,
        decimal(1300n),
        currency,
        'zoom2u',
        decimal(1900n),
        currency,
        decimal(900n),
        currency,
        decimal(100n),
        currency,
        // 1300 paid - 1900 for the booked fleet - 100 fees: negative, the platform lost money. A CSV
        // text cell that starts with a minus gets the export's leading quote (the formula guard).
        `'${decimal(-700n)}`,
        currency,
        'yes',
      ].join(','),
    );
  });

  it('leaves the shipping cells empty when carrier delivery is not available', async () => {
    const { exportCosts, reader, deny, context } = setup();
    reader.records = [record({ costOverCap: false })];
    deny();
    const result = await exportCosts.execute(context, { columns: 'fallback,absorbed,fees,net' });
    if (!result.ok) throw new Error(result.error.code);
    const [header = '', line = ''] = await linesOf(result.value.chunks);
    expect(header.startsWith('Order ID,Stage,Fallback fleet,')).toBe(true);
    expect(line.endsWith(',,,,,,,,,,')).toBe(false);
    // Order id, stage, then eleven empty cells: the shipping side, in none of the four columns.
    expect(
      line
        .split(',')
        .slice(2)
        .every((cell) => cell === ''),
    ).toBe(true);
  });

  it('leaves the net empty, never zero, while no courier is booked', async () => {
    const { exportCosts, reader, context } = setup();
    reader.records = [record({ courierBooked: false })];
    const result = await exportCosts.execute(context, { columns: 'net' });
    if (!result.ok) throw new Error(result.error.code);
    const [, line] = await linesOf(result.value.chunks);
    expect(line?.split(',').slice(2)).toEqual(['', '']);
  });

  it('writes the fixed columns first, then the chosen ones in the order given', async () => {
    const { exportCosts, reader, context } = setup();
    reader.records = [record()];
    const result = await exportCosts.execute(context, { columns: 'margin,fleet' });
    if (!result.ok) throw new Error(result.error.code);
    const [header] = await linesOf(result.value.chunks);
    expect(header).toBe('Order ID,Stage,Margin,Margin currency,Fleet quoted');
  });

  it('exports only the selected rows', async () => {
    const { exportCosts, reader, context } = setup();
    const [a, b, c] = [record(), record(), record()];
    reader.records = [a, b, c];
    const result = await exportCosts.execute(context, {
      ids: `${a.sellerOrderId},${c.sellerOrderId}`,
      columns: '',
    });
    if (!result.ok) throw new Error(result.error.code);
    const lines = await linesOf(result.value.chunks);
    expect(lines.slice(1).map((line) => line.split(',')[0])).toEqual([a.orderId, c.orderId]);
  });

  it('refuses an unknown key, a paging or sort key, and an unknown column, reading nothing', async () => {
    const { exportCosts, reader, context } = setup();
    for (const bad of [{ nope: '1' }, { page: '2' }, { sort: 'margin' }, { limit: '5' }]) {
      const result = await exportCosts.execute(context, bad);
      expect(!result.ok && result.error.code).toBe('validation.failed');
    }
    const column = await exportCosts.execute(context, { columns: 'carrier' });
    expect(!column.ok && column.error.code).toBe('validation.failed');
    expect(reader.filters).toEqual([]);
  });

  it("passes the list's own filter on", async () => {
    const { exportCosts, reader, context } = setup();
    reader.records = [record()];
    const result = await exportCosts.execute(context, { tab: 'cost-over-cap', fleet: 'zoom2u' });
    if (!result.ok) throw new Error(result.error.code);
    await linesOf(result.value.chunks);
    expect(reader.filters[0]).toMatchObject({ tab: 'cost-over-cap', fleet: 'zoom2u' });
    const refused = await exportCosts.execute(context, { tab: 'nope' });
    expect(!refused.ok && refused.error.code).toBe('validation.failed');
  });
});
